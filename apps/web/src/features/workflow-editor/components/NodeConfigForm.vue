<script setup lang="ts">
import { computed, nextTick, shallowRef, watch } from 'vue';
import {
  createDefaultNodeConfig,
  getNodeConfigFields,
  validateNodeConfig,
} from '@agentflow/node-contracts';
import type { JsonValue } from '@agentflow/shared-types';
import { getVariableCandidates, validateVariableText } from '@agentflow/workflow-core';
import type {
  LocatedVariableReference,
  VariableAnalysis,
  VariableCandidate,
  VariableIssue,
  VariableTextValidationResult,
} from '@agentflow/workflow-core';
import type { EditorNode } from '../canvas/types';
import VariablePicker from './VariablePicker.vue';

export interface DatasetOption {
  id: string;
  name: string;
  documentCount: number;
}

const props = defineProps<{
  workflowId?: string | undefined;
  node: EditorNode;
  canEdit: boolean;
  modelProfileOptions?: readonly string[];
  datasetOptions?: readonly DatasetOption[];
  variableAnalysis?: VariableAnalysis | null;
}>();
const emit = defineEmits<{ applyConfig: [nodeId: string, config: JsonValue] }>();

interface DraftCacheEntry {
  baseline: string;
  initial: JsonValue;
  value: JsonValue;
}

const draftCache = new Map<string, DraftCacheEntry>();
const draft = shallowRef<JsonValue>(initialConfig());
const baseline = shallowRef('');
const baselineValue = shallowRef<JsonValue>(initialConfig());
const fields = computed(() => getNodeConfigFields(props.node.data.contractNode.type) ?? []);
const fingerprint = computed(() => JSON.stringify(props.node.data.config));
const draftCacheKey = computed(() => `${props.workflowId ?? 'unscoped'}:${props.node.id}`);
const validation = computed(() =>
  validateNodeConfig(props.node.data.contractNode.type, draft.value),
);
const configIssueCount = computed(() =>
  validation.value.success ? 0 : validation.value.issues.length,
);
const defaults = computed(() => createDefaultNodeConfig(props.node.data.contractNode.type));
const isDefault = computed(
  () =>
    defaults.value === undefined || JSON.stringify(draft.value) === JSON.stringify(defaults.value),
);
const errorsByField = computed(() => {
  const errors: Record<string, string[]> = {};
  if (validation.value.success) return errors;
  for (const issue of validation.value.issues) {
    (errors[issue.path] ??= []).push(issue.message);
  }
  return errors;
});
const formErrors = computed(() => errorsByField.value._form ?? []);
const variableValidationByField = computed<Record<string, VariableTextValidationResult>>(() => {
  if (!props.variableAnalysis || !isRecord(draft.value)) return {};
  const result: Record<string, VariableTextValidationResult> = {};
  for (const field of fields.value) {
    if (!field.variableMode) continue;
    const value = draft.value[field.key];
    if (value === undefined) continue;
    const expected = ['url', 'queryParams', 'headers'].includes(field.key)
      ? undefined
      : { kind: 'string' as const };
    const validations = fieldVariableTexts(field.key, value).map(({ text, path }) =>
      validateVariableText(props.variableAnalysis!, text, props.node.id, expected, path),
    );
    result[field.key] = {
      references: validations.flatMap(({ references }) => references),
      issues: validations.flatMap(({ issues }) => issues),
      valid: validations.every(({ valid }) => valid),
    };
  }
  return result;
});
const variableIssuesByField = computed<Record<string, readonly VariableIssue[]>>(() =>
  Object.fromEntries(
    Object.entries(variableValidationByField.value).map(([key, validation]) => [
      key,
      validation.issues,
    ]),
  ),
);
const variableReferencesByField = computed<Record<string, readonly LocatedVariableReference[]>>(
  () =>
    Object.fromEntries(
      Object.entries(variableValidationByField.value).map(([key, validation]) => [
        key,
        validation.references,
      ]),
    ),
);
const variableIssueCount = computed(() =>
  Object.values(variableIssuesByField.value).reduce((count, issues) => count + issues.length, 0),
);
const candidatesCache = new WeakMap<VariableAnalysis, Map<string, readonly VariableCandidate[]>>();

function candidatesFor(targetNodeId: string, fieldKey: string): readonly VariableCandidate[] {
  const analysis = props.variableAnalysis;
  if (!analysis) return [];
  let byNode = candidatesCache.get(analysis);
  if (!byNode) {
    byNode = new Map<string, readonly VariableCandidate[]>();
    candidatesCache.set(analysis, byNode);
  }
  const cacheKey = `${targetNodeId}:${fieldKey}`;
  const cached = byNode.get(cacheKey);
  if (cached) return cached;
  const expected = ['url', 'queryParams', 'headers'].includes(fieldKey)
    ? undefined
    : { kind: 'string' as const };
  const candidates = getVariableCandidates(analysis, targetNodeId, expected);
  byNode.set(cacheKey, candidates);
  return candidates;
}

function candidateFor(fieldKey: string, reference: LocatedVariableReference) {
  return variableCandidatesByField.value[fieldKey]?.find(
    (candidate) => candidate.formatted === reference.raw && candidate.status === 'available',
  );
}

const variableCandidatesByField = computed<Record<string, readonly VariableCandidate[]>>(() => {
  if (!props.variableAnalysis) return {};
  return Object.fromEntries(
    fields.value
      .filter((field) => field.variableMode)
      .map((field) => [field.key, candidatesFor(props.node.id, field.key)]),
  );
});
const unregisteredFieldErrors = computed(() =>
  Object.entries(errorsByField.value).filter(
    ([key]) => key !== '_form' && !fields.value.some((field) => field.key === key),
  ),
);
const hasChanges = computed(
  () => JSON.stringify(draft.value) !== JSON.stringify(baselineValue.value),
);
const canApply = computed(
  () =>
    props.canEdit && hasChanges.value && validation.value.success && variableIssueCount.value === 0,
);
const fieldElements = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
const selectionByField = new Map<string, { start: number; end: number }>();
const activeVariableTarget = shallowRef<{ fieldKey: string; slot?: string } | null>(null);

watch(
  () => [draftCacheKey.value, fingerprint.value] as const,
  ([cacheKey, nextBaseline]) => {
    const cached = draftCache.get(cacheKey);
    if (cached?.baseline === nextBaseline) {
      baseline.value = nextBaseline;
      baselineValue.value = structuredClone(cached.initial);
      draft.value = structuredClone(cached.value);
      return;
    }

    const nextDraft = initialConfig();
    baseline.value = nextBaseline;
    baselineValue.value = structuredClone(nextDraft);
    draft.value = nextDraft;
    draftCache.set(cacheKey, {
      baseline: nextBaseline,
      initial: structuredClone(nextDraft),
      value: structuredClone(nextDraft),
    });
  },
  { immediate: true },
);

function isRecord(value: JsonValue): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function initialConfig(): JsonValue {
  const type = props.node.data.contractNode.type;
  const defaults = createDefaultNodeConfig(type) ?? null;
  const current = props.node.data.config;
  if (isRecord(defaults) && isRecord(current)) {
    return { ...structuredClone(defaults), ...structuredClone(current) };
  }
  return structuredClone(current);
}

function fieldId(key: string): string {
  const safeNodeId = props.node.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `node-config-${safeNodeId}-${key}`;
}

function describedBy(field: { key: string; helpText?: string }): string | undefined {
  const ids = [
    field.helpText ? `${fieldId(field.key)}-help` : '',
    errorsByField.value[field.key]?.length ? `${fieldId(field.key)}-error` : '',
    variableIssuesByField.value[field.key]?.length ? `${fieldId(field.key)}-variable-error` : '',
  ].filter(Boolean);
  return ids.length ? ids.join(' ') : undefined;
}

function setFieldElement(key: string, element: unknown) {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    fieldElements.set(key, element);
  } else {
    fieldElements.delete(key);
  }
}

function rememberSelection(key: string, element: HTMLInputElement | HTMLTextAreaElement) {
  if (element instanceof HTMLInputElement && element.type !== 'text') return;
  if (typeof element.selectionStart !== 'number' || typeof element.selectionEnd !== 'number')
    return;
  selectionByField.set(key, { start: element.selectionStart, end: element.selectionEnd });
}

function fieldValue(key: string, kind: string): string | number {
  const value = isRecord(draft.value) ? draft.value[key] : undefined;
  if (kind === 'string-list') return Array.isArray(value) ? value.join('\n') : '';
  if (typeof value === 'string' || typeof value === 'number') return value;
  return '';
}

function booleanFieldValue(key: string): boolean {
  return isRecord(draft.value) && draft.value[key] === true;
}

function multiSelectFieldValue(key: string): string[] {
  const value = isRecord(draft.value) ? draft.value[key] : undefined;
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function updateMultiSelect(key: string, value: string, checked: boolean) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  const selected = new Set(multiSelectFieldValue(key));
  if (checked) selected.add(value);
  else selected.delete(value);
  cacheDraft({ ...draft.value, [key]: [...selected] });
}

function keyValueEntries(key: string): Array<{ key: string; value: string }> {
  const value = isRecord(draft.value) ? draft.value[key] : undefined;
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.key === 'string' && typeof entry.value === 'string'
      ? [{ key: entry.key, value: entry.value }]
      : [],
  );
}

function updateKeyValue(fieldKey: string, index: number, property: 'key' | 'value', next: string) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  const entries = keyValueEntries(fieldKey).map((entry) => ({ ...entry }));
  if (!entries[index]) return;
  entries[index]![property] = next;
  cacheDraft({ ...draft.value, [fieldKey]: entries });
}

function addKeyValue(fieldKey: string) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  cacheDraft({
    ...draft.value,
    [fieldKey]: [...keyValueEntries(fieldKey), { key: '', value: '' }],
  });
}

function removeKeyValue(fieldKey: string, index: number) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  cacheDraft({
    ...draft.value,
    [fieldKey]: keyValueEntries(fieldKey).filter((_, i) => i !== index),
  });
}

function fieldVariableTexts(
  fieldKey: string,
  value: JsonValue,
): Array<{ text: string; path: string }> {
  const field = fields.value.find((candidate) => candidate.key === fieldKey);
  if (!field) return [];
  if (field.kind === 'key-value-list' && Array.isArray(value)) {
    return value.flatMap((item, index) =>
      isRecord(item) && typeof item.value === 'string'
        ? [{ text: item.value, path: `${fieldKey}[${index}].value` }]
        : [],
    );
  }
  if (field.kind === 'json-template' && typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      const output: Array<{ text: string; path: string }> = [];
      const visit = (item: unknown, path: string) => {
        if (typeof item === 'string') output.push({ text: item, path });
        else if (Array.isArray(item))
          item.forEach((child, index) => visit(child, `${path}[${index}]`));
        else if (item && typeof item === 'object')
          Object.entries(item).forEach(([key, child]) => visit(child, `${path}.${key}`));
      };
      visit(parsed, fieldKey);
      return output;
    } catch {
      return [];
    }
  }
  return typeof value === 'string' ? [{ text: value, path: fieldKey }] : [];
}

function cacheDraft(value: JsonValue) {
  draft.value = value;
  const current = draftCache.get(draftCacheKey.value);
  draftCache.set(draftCacheKey.value, {
    baseline: baseline.value,
    initial: structuredClone(current?.initial ?? baselineValue.value),
    value: structuredClone(value),
  });
}

function updateField(
  key: string,
  kind: string,
  rawValue: string,
  element?: HTMLInputElement | HTMLTextAreaElement,
) {
  if (!props.canEdit) return;
  let value: JsonValue = rawValue;
  if (kind === 'number') {
    const numericValue = rawValue === '' ? Number.NaN : Number(rawValue);
    value = Number.isFinite(numericValue) ? numericValue : '';
  } else if (kind === 'string-list') {
    value = rawValue
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  const current = isRecord(draft.value) ? draft.value : {};
  cacheDraft({ ...current, [key]: value });
  if (element) rememberSelection(key, element);
}

function updateBoolean(key: string, checked: boolean) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  cacheDraft({ ...draft.value, [key]: checked });
}

function insertVariable(key: string, reference: string) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  const target = activeVariableTarget.value;
  if (target?.fieldKey === key && target.slot) {
    const match = /^(.*):(\d+):value$/.exec(target.slot);
    if (match) {
      const index = Number(match[2]);
      const current = keyValueEntries(key)[index]?.value ?? '';
      const selection = selectionByField.get(target.slot) ?? {
        start: current.length,
        end: current.length,
      };
      const start = Math.min(selection.start, current.length);
      const end = Math.min(Math.max(selection.end, start), current.length);
      updateKeyValue(
        key,
        index,
        'value',
        `${current.slice(0, start)}${reference}${current.slice(end)}`,
      );
      const position = start + reference.length;
      selectionByField.set(target.slot, { start: position, end: position });
      void nextTick(() => {
        const input = fieldElements.get(target.slot!);
        input?.focus();
        input?.setSelectionRange(position, position);
      });
      return;
    }
  }
  const currentValue = draft.value[key];
  if (typeof currentValue !== 'string') return;
  const element = fieldElements.get(key);
  const selection =
    selectionByField.get(key) ??
    (element && typeof element.selectionStart === 'number'
      ? { start: element.selectionStart, end: element.selectionEnd ?? element.selectionStart }
      : { start: currentValue.length, end: currentValue.length });
  const start = Math.min(selection.start, currentValue.length);
  const end = Math.min(Math.max(selection.end, start), currentValue.length);
  const nextValue = `${currentValue.slice(0, start)}${reference}${currentValue.slice(end)}`;
  updateField(key, 'text', nextValue);
  const nextPosition = start + reference.length;
  selectionByField.set(key, { start: nextPosition, end: nextPosition });
  void nextTick(() => {
    const input = fieldElements.get(key);
    input?.focus();
    input?.setSelectionRange(nextPosition, nextPosition);
  });
}

function resetDefaults() {
  if (!props.canEdit) return;
  if (defaults.value !== undefined) cacheDraft(structuredClone(defaults.value));
}

function applyConfig() {
  if (!canApply.value || !validation.value.success || variableIssueCount.value > 0) return;
  const config = structuredClone(validation.value.data);
  const nextBaseline = JSON.stringify(config);
  baseline.value = nextBaseline;
  baselineValue.value = structuredClone(config);
  draft.value = structuredClone(config);
  draftCache.set(draftCacheKey.value, {
    baseline: nextBaseline,
    initial: structuredClone(config),
    value: structuredClone(config),
  });
  emit('applyConfig', props.node.id, config);
}
</script>

<template>
  <section class="editor-config-form" aria-label="节点配置">
    <div class="editor-config-form__heading">
      <div>
        <h3>配置</h3>
        <p>字段按节点 Schema 校验；应用后更新当前画布草稿。</p>
      </div>
      <span v-if="hasChanges" class="editor-config-form__dirty">未应用</span>
    </div>

    <form v-if="fields.length" class="editor-config-form__fields" @submit.prevent="applyConfig">
      <div v-for="field in fields" :key="field.key" class="editor-config-form__field-group">
        <div class="editor-field">
          <label :for="fieldId(field.key)">
            {{ field.label }}
            <span v-if="field.required" class="editor-config-form__required" aria-hidden="true"
              >*</span
            >
          </label>

          <select
            v-if="field.kind === 'select'"
            :id="fieldId(field.key)"
            class="editor-input"
            :value="fieldValue(field.key, field.kind)"
            :disabled="!canEdit"
            :required="field.required"
            :aria-invalid="
              errorsByField[field.key]?.length || variableIssuesByField[field.key]?.length
                ? 'true'
                : 'false'
            "
            :aria-describedby="describedBy(field)"
            @change="updateField(field.key, field.kind, ($event.target as HTMLSelectElement).value)"
          >
            <option value="" disabled>请选择</option>
            <option v-for="option in field.options ?? []" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>

          <fieldset v-else-if="field.kind === 'multi-select'" class="editor-multi-select">
            <label v-for="option in field.options ?? []" :key="option.value">
              <input
                type="checkbox"
                :checked="multiSelectFieldValue(field.key).includes(option.value)"
                :disabled="!canEdit"
                @change="
                  updateMultiSelect(
                    field.key,
                    option.value,
                    ($event.target as HTMLInputElement).checked,
                  )
                "
              />
              <span>{{ option.label }}</span>
            </label>
          </fieldset>

          <div v-else-if="field.kind === 'key-value-list'" class="editor-key-value-list">
            <div
              v-for="(entry, index) in keyValueEntries(field.key)"
              :key="`${field.key}-${index}`"
              class="editor-key-value-list__row"
            >
              <input
                class="editor-input"
                type="text"
                :aria-label="`${field.label}第 ${index + 1} 项的键`"
                placeholder="键"
                :value="entry.key"
                :disabled="!canEdit"
                @input="
                  updateKeyValue(field.key, index, 'key', ($event.target as HTMLInputElement).value)
                "
              />
              <input
                :id="`${fieldId(field.key)}-${index}-value`"
                :ref="(element) => setFieldElement(`${field.key}:${index}:value`, element)"
                class="editor-input"
                type="text"
                :aria-label="`${field.label}第 ${index + 1} 项的值`"
                placeholder="值，可插入变量"
                :value="entry.value"
                :disabled="!canEdit"
                @focus="
                  activeVariableTarget = {
                    fieldKey: field.key,
                    slot: `${field.key}:${index}:value`,
                  }
                "
                @input="
                  updateKeyValue(
                    field.key,
                    index,
                    'value',
                    ($event.target as HTMLInputElement).value,
                  )
                "
                @select="
                  rememberSelection(
                    `${field.key}:${index}:value`,
                    $event.target as HTMLInputElement,
                  )
                "
                @keyup="
                  rememberSelection(
                    `${field.key}:${index}:value`,
                    $event.target as HTMLInputElement,
                  )
                "
                @mouseup="
                  rememberSelection(
                    `${field.key}:${index}:value`,
                    $event.target as HTMLInputElement,
                  )
                "
              />
              <button
                class="editor-button editor-button--secondary editor-key-value-list__remove"
                type="button"
                :disabled="!canEdit"
                :aria-label="`删除${field.label}第 ${index + 1} 项`"
                @click="removeKeyValue(field.key, index)"
              >
                删除
              </button>
            </div>
            <button
              class="editor-button editor-button--secondary"
              type="button"
              :disabled="!canEdit || keyValueEntries(field.key).length >= 50"
              @click="addKeyValue(field.key)"
            >
              添加一项
            </button>
          </div>

          <label v-else-if="field.kind === 'boolean'" class="editor-checkbox">
            <input
              type="checkbox"
              :checked="booleanFieldValue(field.key)"
              :disabled="!canEdit"
              @change="updateBoolean(field.key, ($event.target as HTMLInputElement).checked)"
            />
            <span>{{ field.helpText }}</span>
          </label>

          <textarea
            v-else-if="
              field.kind === 'textarea' ||
              field.kind === 'string-list' ||
              field.kind === 'json-template'
            "
            :id="fieldId(field.key)"
            :ref="(element) => setFieldElement(field.key, element)"
            class="editor-input editor-input--multiline"
            :value="fieldValue(field.key, field.kind)"
            :disabled="!canEdit"
            :required="field.required"
            :maxlength="field.maxLength"
            :rows="field.rows ?? 3"
            :placeholder="field.placeholder"
            :aria-invalid="
              errorsByField[field.key]?.length || variableIssuesByField[field.key]?.length
                ? 'true'
                : 'false'
            "
            :aria-describedby="describedBy(field)"
            @input="
              updateField(
                field.key,
                field.kind,
                ($event.target as HTMLTextAreaElement).value,
                $event.target as HTMLTextAreaElement,
              )
            "
            @select="rememberSelection(field.key, $event.target as HTMLTextAreaElement)"
            @keyup="rememberSelection(field.key, $event.target as HTMLTextAreaElement)"
            @mouseup="rememberSelection(field.key, $event.target as HTMLTextAreaElement)"
          />

          <div
            v-else-if="field.key === 'knowledgeBaseId' && datasetOptions?.length"
            class="editor-dataset-picker"
          >
            <select
              :id="`${fieldId(field.key)}-select`"
              class="editor-input"
              :value="
                datasetOptions.some((item) => item.id === fieldValue(field.key, field.kind))
                  ? fieldValue(field.key, field.kind)
                  : ''
              "
              :disabled="!canEdit"
              @change="
                updateField(field.key, field.kind, ($event.target as HTMLSelectElement).value)
              "
            >
              <option value="">选择当前工作空间的知识库…</option>
              <option v-for="option in datasetOptions" :key="option.id" :value="option.id">
                {{ option.name }}（{{ option.documentCount }} 份文档）
              </option>
            </select>
            <input
              :id="fieldId(field.key)"
              :ref="(element) => setFieldElement(field.key, element)"
              class="editor-input"
              type="text"
              :value="fieldValue(field.key, field.kind)"
              :disabled="!canEdit"
              :required="field.required"
              :maxlength="field.maxLength"
              :placeholder="field.placeholder"
              :aria-invalid="
                errorsByField[field.key]?.length || variableIssuesByField[field.key]?.length
                  ? 'true'
                  : 'false'
              "
              :aria-describedby="describedBy(field)"
              @input="
                updateField(
                  field.key,
                  field.kind,
                  ($event.target as HTMLInputElement).value,
                  $event.target as HTMLInputElement,
                )
              "
            />
          </div>

          <input
            v-else
            :id="fieldId(field.key)"
            :ref="(element) => setFieldElement(field.key, element)"
            class="editor-input"
            :type="field.kind === 'number' ? 'number' : 'text'"
            :value="fieldValue(field.key, field.kind)"
            :disabled="!canEdit"
            :required="field.required"
            :min="field.min"
            :max="field.max"
            :step="field.step"
            :maxlength="field.maxLength"
            :placeholder="field.placeholder"
            :list="
              field.key === 'modelProfileId' && modelProfileOptions?.length
                ? `${fieldId(field.key)}-options`
                : undefined
            "
            :aria-invalid="
              errorsByField[field.key]?.length || variableIssuesByField[field.key]?.length
                ? 'true'
                : 'false'
            "
            :aria-describedby="describedBy(field)"
            @input="
              updateField(
                field.key,
                field.kind,
                ($event.target as HTMLInputElement).value,
                $event.target as HTMLInputElement,
              )
            "
            @select="rememberSelection(field.key, $event.target as HTMLInputElement)"
            @keyup="rememberSelection(field.key, $event.target as HTMLInputElement)"
            @mouseup="rememberSelection(field.key, $event.target as HTMLInputElement)"
          />

          <datalist
            v-if="field.key === 'modelProfileId' && modelProfileOptions?.length"
            :id="`${fieldId(field.key)}-options`"
          >
            <option v-for="option in modelProfileOptions" :key="option" :value="option" />
          </datalist>

          <small
            v-if="field.helpText"
            :id="`${fieldId(field.key)}-help`"
            class="editor-field__help"
          >
            {{ field.helpText }}
          </small>
          <small v-if="field.variableMode" class="editor-field__help">
            变量格式：&#123;&#123;节点ID.输出端口.字段路径&#125;&#125;；数组元素使用 [0]。HTTP
            Query/Header/JSON 模板字段按运行时值类型解析；普通文本字段只接受 string。
          </small>
          <small
            v-for="(message, index) in errorsByField[field.key] ?? []"
            :id="index === 0 ? `${fieldId(field.key)}-error` : undefined"
            :key="`${field.key}-${index}`"
            class="editor-config-form__error"
            role="alert"
          >
            {{ message }}
          </small>
        </div>
        <VariablePicker
          v-if="field.variableMode && variableAnalysis"
          :candidates="variableCandidatesByField[field.key] ?? []"
          :disabled="!canEdit"
          @select="insertVariable(field.key, $event)"
        />
        <div
          v-if="
            (variableReferencesByField[field.key]?.length ?? 0) > 0 &&
            !(variableIssuesByField[field.key]?.length ?? 0)
          "
          class="editor-variable-preview"
          role="status"
        >
          <p
            v-for="reference in variableReferencesByField[field.key]"
            :key="`${reference.start}-${reference.end}`"
          >
            有效引用 <code>{{ reference.raw }}</code>
            <span v-if="candidateFor(field.key, reference)">
              · {{ candidateFor(field.key, reference)?.sourceNodeName }} /
              {{ candidateFor(field.key, reference)?.pathLabel }} ·
              {{ candidateFor(field.key, reference)?.valueType.kind
              }}{{ candidateFor(field.key, reference)?.valueType.optional ? ' · 可选' : '' }}
            </span>
          </p>
        </div>
        <small
          v-for="(issue, index) in variableIssuesByField[field.key] ?? []"
          :id="index === 0 ? `${fieldId(field.key)}-variable-error` : undefined"
          :key="`${field.key}-variable-${issue.reference?.start ?? index}-${issue.code}`"
          class="editor-config-form__error"
          role="alert"
        >
          {{ issue.message }}
          <code v-if="issue.reference"
            >{{ issue.reference.raw }} · 字符 {{ issue.reference.start }}–{{
              issue.reference.end
            }}</code
          >
        </small>
      </div>

      <p
        v-for="(message, index) in formErrors"
        :key="`form-error-${index}`"
        class="editor-config-form__error"
        role="alert"
      >
        {{ message }}
      </p>
      <p
        v-for="[key, messages] in unregisteredFieldErrors"
        :key="`unknown-field-${key}`"
        class="editor-config-form__error"
        role="alert"
      >
        未知字段“{{ key }}”：{{ messages.join('；') }}
      </p>

      <p
        v-if="!validation.success || variableIssueCount > 0"
        class="editor-config-form__summary"
        role="status"
      >
        有 {{ configIssueCount + variableIssueCount }} 项配置或变量问题需要修正，当前配置不能应用。
      </p>
      <p v-else-if="hasChanges" class="editor-config-form__summary" role="status">
        配置有效；应用后会更新画布上的节点草稿。
      </p>

      <div class="editor-config-form__actions">
        <button
          class="editor-button editor-button--secondary"
          type="button"
          :disabled="!canEdit || isDefault"
          @click="resetDefaults"
        >
          恢复默认值
        </button>
        <button class="editor-button" type="submit" :disabled="!canApply">应用配置</button>
      </div>
    </form>

    <p v-else class="editor-panel__note">此节点类型没有可用的配置 Schema；原始配置保持只读。</p>
  </section>
</template>

<style scoped>
.editor-multi-select {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--af-color-border);
  border-radius: 6px;
}
.editor-multi-select label {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
