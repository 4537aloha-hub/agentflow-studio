<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AGENT_NODE_TYPE,
  createDefaultNodeConfig,
  getNodeConfigFields,
  HTTP_REQUEST_NODE_TYPE,
  LLM_NODE_TYPE,
  validateNodeConfig,
} from '@agentflow/node-contracts';
import type { JsonValue } from '@agentflow/shared-types';
import { getVariableCandidates, validateVariableText } from '@agentflow/workflow-core';
import type {
  VariableAnalysis,
  VariableCandidate,
  VariableIssue,
  VariableTextValidationResult,
} from '@agentflow/workflow-core';
import type { EditorNode } from '../canvas/types';
import VariablePicker from './VariablePicker.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import TactileSwitch from '@/components/ui/TactileSwitch.vue';

export type ModelProfileOption = string | { value: string; label: string };

export interface DatasetOption {
  id: string;
  name: string;
  documentCount: number;
}

const props = defineProps<{
  workflowId?: string | undefined;
  node: EditorNode;
  canEdit: boolean;
  modelProfileOptions?: readonly ModelProfileOption[];
  datasetOptions?: readonly DatasetOption[];
  variableAnalysis?: VariableAnalysis | null;
  hideFooter?: boolean | undefined;
  hideNameField?: boolean | undefined;
  hideSummaryField?: boolean | undefined;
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
let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}

const AGENT_ADVANCED_KEYS = new Set([
  'temperature',
  'maxTokens',
  'maxSteps',
  'maxToolCalls',
  'timeoutMs',
  'tokenBudget',
]);
const HTTP_ADVANCED_KEYS = new Set([
  'timeoutMs',
  'maxResponseBytes',
  'responseBodyPath',
  'failOnNon2xx',
  'maxAttempts',
]);

const visibleFields = computed(() => {
  const nodeType = props.node.data.contractNode.type;
  const bodyType = isRecord(draft.value) ? draft.value.bodyType : 'none';
  return fields.value.filter((field) => {
    if (props.hideNameField && field.key === 'name') return false;
    if (props.hideSummaryField && field.key === 'summary') return false;
    if (
      props.hideFooter &&
      nodeType === HTTP_REQUEST_NODE_TYPE &&
      (!bodyType || bodyType === 'none') &&
      (field.key === 'body' || field.key === 'contentType')
    ) {
      return false;
    }
    return true;
  });
});

function isAdvancedField(key: string): boolean {
  if (!props.hideFooter) return false;
  const nodeType = props.node.data.contractNode.type;
  if (nodeType === AGENT_NODE_TYPE) return AGENT_ADVANCED_KEYS.has(key);
  if (nodeType === HTTP_REQUEST_NODE_TYPE) return HTTP_ADVANCED_KEYS.has(key);
  return false;
}

const primaryFields = computed(() =>
  visibleFields.value.filter((field) => !isAdvancedField(field.key)),
);
const advancedFields = computed(() =>
  visibleFields.value.filter((field) => isAdvancedField(field.key)),
);
const advancedOpen = ref(false);
const advancedSummary = computed(() => {
  const cfg = isRecord(draft.value) ? draft.value : {};
  const nodeType = props.node.data.contractNode.type;
  if (nodeType === AGENT_NODE_TYPE) {
    const temp = cfg.temperature ?? 0.7;
    const maxTokens = cfg.maxTokens ?? 1024;
    const maxSteps = cfg.maxSteps ?? 5;
    return `${temp} · ${maxTokens} · ${maxSteps}步`;
  }
  if (nodeType === HTTP_REQUEST_NODE_TYPE) {
    const timeoutSec = Math.round(Number(cfg.timeoutMs ?? 10_000) / 1000);
    const maxKb = Math.round(Number(cfg.maxResponseBytes ?? 65_536) / 1024);
    return `${timeoutSec}s · ${maxKb}KB`;
  }
  return '';
});

const PAIRED_FIELD_KEYS = new Map<string, string>([
  ['temperature', 'maxTokens'],
  ['topK', 'minScore'],
  ['timeoutMs', 'maxResponseBytes'],
]);

function buildLayoutItems(list: (typeof fields.value)[number][]) {
  const items: Array<{
    key: string;
    paired: boolean;
    sectionTitle?: string | undefined;
    fields: (typeof list)[number][];
  }> = [];
  const isLlm = props.node.data.contractNode.type === LLM_NODE_TYPE;
  let modelSectionMarked = false;
  for (let i = 0; i < list.length; i += 1) {
    const current = list[i]!;
    const next = list[i + 1];
    let sectionTitle: string | undefined;
    if (isLlm) {
      if (
        !modelSectionMarked &&
        (current.key === 'modelProfileId' ||
          current.key === 'temperature' ||
          current.key === 'maxTokens')
      ) {
        sectionTitle = '模型与参数';
        modelSectionMarked = true;
      } else if (current.key === 'prompt' || current.key === 'userPrompt') {
        sectionTitle = 'User Prompt';
      } else if (current.key === 'systemPrompt') {
        sectionTitle = 'System Prompt';
      }
    }
    if (next && PAIRED_FIELD_KEYS.get(current.key) === next.key) {
      items.push({
        key: `${current.key}-${next.key}`,
        paired: true,
        sectionTitle,
        fields: [current, next],
      });
      i += 1;
    } else {
      items.push({ key: current.key, paired: false, sectionTitle, fields: [current] });
    }
  }
  return items;
}

interface PromptPreviewToken {
  kind: 'text' | 'var';
  text: string;
  raw?: string;
  sourceNode?: string;
  keyLabel?: string;
}

const VARIABLE_TOKEN_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

function resolveVariableTokens(fieldKey: string, rawText: string): PromptPreviewToken[] {
  if (!rawText || !rawText.includes('{{')) return [];
  const candidates = variableCandidatesByField.value[fieldKey] ?? [];
  const candidateByRaw = new Map<string, VariableCandidate>();
  const nodeNameById = new Map<string, string>();
  for (const c of candidates) {
    if (c.formatted) candidateByRaw.set(c.formatted.replace(/\s+/g, ''), c);
    if (c.sourceNodeId && c.sourceNodeName) {
      nodeNameById.set(c.sourceNodeId, c.sourceNodeName);
    }
  }

  const tokens: PromptPreviewToken[] = [];
  let lastIndex = 0;
  for (const match of rawText.matchAll(VARIABLE_TOKEN_RE)) {
    const start = match.index ?? 0;
    const fullRaw = match[0];
    const inner = match[1]?.trim() ?? '';
    if (start > lastIndex) {
      tokens.push({ kind: 'text', text: rawText.slice(lastIndex, start) });
    }
    const normalizedKey = `{{${inner.replace(/\s+/g, '')}}}`;
    const matched = candidateByRaw.get(normalizedKey);
    let sourceNode = matched?.sourceNodeName ?? '';
    let keyLabel = matched?.pathLabel ? matched.pathLabel.replace(/^output\./, '') : '';
    const parts = inner.split('.').filter(Boolean);
    if (!sourceNode && parts[0]) {
      sourceNode = nodeNameById.get(parts[0]) ?? (parts[0] === 'start' ? 'Start' : '上游节点');
    }
    if (!keyLabel) {
      if (parts.length >= 2) {
        const filtered = parts.slice(1).filter((seg) => seg !== 'output');
        keyLabel = filtered.join('.') || parts[parts.length - 1] || inner;
      } else {
        keyLabel = inner;
      }
    }
    tokens.push({
      kind: 'var',
      text: `${sourceNode} / ${keyLabel}`,
      raw: fullRaw,
      sourceNode,
      keyLabel,
    });
    lastIndex = start + fullRaw.length;
  }
  if (lastIndex < rawText.length) {
    tokens.push({ kind: 'text', text: rawText.slice(lastIndex) });
  }
  return tokens;
}

function hasVariableTokens(fieldKey: string, kind: string): boolean {
  const val = fieldValue(fieldKey, kind);
  return typeof val === 'string' && val.includes('{{');
}

const primaryLayoutItems = computed(() => buildLayoutItems(primaryFields.value));
const advancedLayoutItems = computed(() => buildLayoutItems(advancedFields.value));

function fieldDisplayLabel(field: { key: string; label: string }): string {
  if (props.hideFooter && field.key === 'modelProfileId') return '使用模型';
  return field.label;
}

function fieldDisplayPlaceholder(field: { key: string; placeholder?: string }): string {
  if (props.hideFooter) {
    if (field.key === 'body') return '输入请求体内容';
    if (field.key === 'query') return '输入检索问题';
  }
  return field.placeholder ?? '';
}

function goToKnowledge() {
  if (router) {
    void router.push({ name: 'knowledge' });
  }
}

const hasAttemptedSubmit = ref(false);
const showValidationErrors = computed(() => !props.hideFooter || hasAttemptedSubmit.value);
const temperaturePresets = [
  { label: '精准 0.2', value: '0.2' },
  { label: '均衡 0.7', value: '0.7' },
  { label: '创意 1.0', value: '1' },
] as const;
const currentName = computed(() =>
  isRecord(draft.value) && typeof draft.value.name === 'string' ? draft.value.name : '',
);
const currentSummary = computed(() =>
  isRecord(draft.value) && typeof draft.value.summary === 'string' ? draft.value.summary : '',
);
function setNodeName(name: string) {
  if (!props.canEdit) return;
  const current = isRecord(draft.value) ? draft.value : {};
  cacheDraft({ ...current, name });
}
function setNodeSummary(summary: string) {
  if (!props.canEdit) return;
  const current = isRecord(draft.value) ? draft.value : {};
  cacheDraft({ ...current, summary });
}

function modelSelectOptions(currentValue: string): TactileSelectOption[] {
  const options: TactileSelectOption[] = [{ value: 'default', label: '默认运行时模型 (default)' }];
  const seen = new Set<string>(['', 'default']);
  for (const entry of props.modelProfileOptions ?? []) {
    const value = typeof entry === 'string' ? entry : entry.value;
    const label = typeof entry === 'string' ? entry : entry.label;
    if (!value) continue;
    if (value === 'default') {
      options[0] = { value: 'default', label };
      continue;
    }
    if (!seen.has(value)) {
      seen.add(value);
      options.push({ value, label });
    }
  }
  if (currentValue && !seen.has(currentValue)) {
    options.push({ value: currentValue, label: currentValue });
  }
  return options;
}

function datasetSelectOptions(currentValue: string): TactileSelectOption[] {
  const datasets = props.datasetOptions ?? [];
  const options: TactileSelectOption[] = [
    {
      value: '',
      label: datasets.length ? '选择当前工作空间的知识库…' : '暂无可用知识库',
    },
    ...datasets.map((option) => ({
      value: option.id,
      label: `${option.name}（${option.documentCount} 份文档）`,
    })),
  ];
  if (currentValue && !datasets.some((item) => item.id === currentValue)) {
    options.push({ value: currentValue, label: currentValue });
  }
  return options;
}

function friendlyVariableIssueText(issue: VariableIssue): string {
  const path = issue.reference?.path ?? [];
  const lastProp = [...path].reverse().find((seg) => seg.kind === 'property');
  if (issue.code === 'unknown_node') {
    return '引用的上游节点已不存在';
  }
  if (lastProp && lastProp.kind === 'property') {
    return `未找到 ${lastProp.name} 字段`;
  }
  if (issue.reference?.raw) {
    return '变量引用无效或上游尚未连接';
  }
  return '变量格式有误';
}

function firstAvailableCandidate(fieldKey: string): VariableCandidate | undefined {
  return (variableCandidatesByField.value[fieldKey] ?? []).find(
    (candidate) => candidate.status === 'available' && Boolean(candidate.formatted),
  );
}

function replaceInvalidVariable(fieldKey: string, issue: VariableIssue) {
  if (!props.canEdit || !isRecord(draft.value)) return;
  const candidate = firstAvailableCandidate(fieldKey);
  if (!candidate?.formatted || !issue.reference?.raw) return;
  const current = draft.value[fieldKey];
  if (typeof current === 'string') {
    const next = current.includes(issue.reference.raw)
      ? current.replace(issue.reference.raw, candidate.formatted)
      : candidate.formatted;
    cacheDraft({ ...draft.value, [fieldKey]: next });
  } else if (Array.isArray(current)) {
    const next = current.map((entry) => {
      if (
        isRecord(entry) &&
        typeof entry.value === 'string' &&
        entry.value.includes(issue.reference!.raw)
      ) {
        return {
          ...entry,
          value: entry.value.replace(issue.reference!.raw, candidate.formatted!),
        };
      }
      return entry;
    });
    cacheDraft({ ...draft.value, [fieldKey]: next });
  }
}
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
    hasAttemptedSubmit.value = false;
    advancedOpen.value = false;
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
  const merged =
    isRecord(defaults) && isRecord(current)
      ? { ...structuredClone(defaults), ...structuredClone(current) }
      : structuredClone(current);
  if (
    (type === LLM_NODE_TYPE || type === AGENT_NODE_TYPE) &&
    isRecord(merged) &&
    merged.modelProfileId === ''
  ) {
    merged.modelProfileId = 'default';
  }
  return merged;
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
  hasAttemptedSubmit.value = false;
  if (defaults.value !== undefined) {
    const next = structuredClone(defaults.value);
    const type = props.node.data.contractNode.type;
    if (
      (type === LLM_NODE_TYPE || type === AGENT_NODE_TYPE) &&
      isRecord(next) &&
      next.modelProfileId === ''
    ) {
      next.modelProfileId = 'default';
    }
    cacheDraft(next);
  }
}

function triggerValidation() {
  hasAttemptedSubmit.value = true;
}

function applyConfig() {
  hasAttemptedSubmit.value = true;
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

defineExpose({
  applyConfig,
  triggerValidation,
  resetDefaults,
  hasChanges,
  canApply,
  isDefault,
  currentName,
  setNodeName,
  currentSummary,
  setNodeSummary,
  configIssueCount,
  variableIssueCount,
});
</script>

<template>
  <section
    v-if="visibleFields.length > 0 || !hideFooter"
    class="editor-config-form"
    :class="{ 'editor-config-form--embedded': hideFooter }"
    aria-label="节点配置"
  >
    <div v-if="!hideFooter" class="editor-config-form__heading">
      <div>
        <h3>基础配置</h3>
      </div>
      <span v-if="hasChanges" class="editor-config-form__dirty">未应用</span>
    </div>

    <form v-if="fields.length" class="editor-config-form__fields" @submit.prevent="applyConfig">
      <div
        v-for="item in primaryLayoutItems"
        :key="item.key"
        class="editor-layout-block"
        :class="{ 'editor-layout-block--section': Boolean(item.sectionTitle) }"
      >
        <div v-if="item.sectionTitle" class="editor-section-divider">
          <span>{{ item.sectionTitle }}</span>
        </div>
        <div v-if="item.key === 'temperature-maxTokens'" class="editor-temp-header">
          <span class="editor-temp-header__label">Temperature</span>
          <div class="editor-temp-presets" role="group" aria-label="Temperature 快捷预设">
            <button
              v-for="preset in temperaturePresets"
              :key="preset.value"
              type="button"
              class="editor-temp-pill"
              :class="{
                'editor-temp-pill--active':
                  String(fieldValue('temperature', 'number')) === preset.value,
              }"
              :disabled="!canEdit"
              @click="updateField('temperature', 'number', preset.value)"
            >
              {{ preset.label }}
            </button>
          </div>
        </div>

        <div :class="item.paired ? 'editor-field-pair' : 'editor-field-single'">
          <div
            v-for="field in item.fields"
            :key="field.key"
            class="editor-config-form__field-group"
          >
            <div class="editor-field">
              <label :for="fieldId(field.key)">
                {{ fieldDisplayLabel(field) }}
                <span v-if="field.required" class="editor-config-form__required" aria-hidden="true"
                  >*</span
                >
              </label>

              <VariablePicker
                v-if="field.variableMode && variableAnalysis"
                :candidates="variableCandidatesByField[field.key] ?? []"
                :disabled="!canEdit"
                @select="insertVariable(field.key, $event)"
              />

              <TactileSelect
                v-if="field.kind === 'select'"
                :id="fieldId(field.key)"
                :model-value="String(fieldValue(field.key, field.kind))"
                :options="
                  (field.options ?? []).map((option): TactileSelectOption => ({
                    value: String(option.value),
                    label: option.label,
                  }))
                "
                :disabled="!canEdit"
                placeholder="请选择"
                size="sm"
                :aria-label="fieldDisplayLabel(field)"
                @update:model-value="updateField(field.key, field.kind, $event)"
              />

              <div v-else-if="field.kind === 'multi-select'" class="editor-tool-cards">
                <div
                  v-for="option in field.options ?? []"
                  :key="option.value"
                  class="editor-tool-card"
                  :class="{
                    'editor-tool-card--active': multiSelectFieldValue(field.key).includes(
                      option.value,
                    ),
                  }"
                  @click="
                    canEdit &&
                    updateMultiSelect(
                      field.key,
                      option.value,
                      !multiSelectFieldValue(field.key).includes(option.value),
                    )
                  "
                >
                  <div class="editor-tool-card__left">
                    <GeometricBadge
                      :icon="option.value === 'calculator' ? 'calculator' : 'globe'"
                      :tone="option.value === 'calculator' ? 'blue' : 'amber'"
                      size="sm"
                    />
                    <span class="editor-tool-card__label">{{ option.label }}</span>
                    <span v-if="option.value === 'http_get'" class="editor-tool-approval-pill">
                      需审批
                    </span>
                  </div>
                  <div @click.stop>
                    <TactileSwitch
                      :model-value="multiSelectFieldValue(field.key).includes(option.value)"
                      :disabled="!canEdit"
                      :aria-label="option.label"
                      @update:model-value="updateMultiSelect(field.key, option.value, $event)"
                    />
                  </div>
                </div>
              </div>

              <div v-else-if="field.kind === 'key-value-list'" class="editor-kv-wrap">
                <div v-if="keyValueEntries(field.key).length" class="editor-key-value-list">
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
                        updateKeyValue(
                          field.key,
                          index,
                          'key',
                          ($event.target as HTMLInputElement).value,
                        )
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
                </div>
                <button
                  class="editor-kv-add-btn"
                  type="button"
                  :disabled="!canEdit || keyValueEntries(field.key).length >= 50"
                  @click="addKeyValue(field.key)"
                >
                  + 添加一项
                </button>
              </div>

              <div v-else-if="field.kind === 'boolean'" class="editor-boolean-switch">
                <TactileSwitch
                  :model-value="booleanFieldValue(field.key)"
                  :disabled="!canEdit"
                  :label="field.label"
                  :aria-label="field.label"
                  @update:model-value="updateBoolean(field.key, $event)"
                />
              </div>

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
                :placeholder="fieldDisplayPlaceholder(field)"
                :aria-invalid="
                  showValidationErrors &&
                  (errorsByField[field.key]?.length || variableIssuesByField[field.key]?.length)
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

              <TactileSelect
                v-else-if="field.key === 'modelProfileId'"
                :id="fieldId(field.key)"
                :model-value="String(fieldValue(field.key, field.kind)) || 'default'"
                :options="modelSelectOptions(String(fieldValue(field.key, field.kind)))"
                :disabled="!canEdit"
                size="sm"
                :aria-label="fieldDisplayLabel(field)"
                @update:model-value="updateField(field.key, field.kind, $event)"
              />

              <div v-else-if="field.key === 'knowledgeBaseId'" class="editor-kb-select-wrap">
                <TactileSelect
                  :id="`${fieldId(field.key)}-select`"
                  :model-value="String(fieldValue(field.key, field.kind))"
                  :options="datasetSelectOptions(String(fieldValue(field.key, field.kind)))"
                  :disabled="!canEdit"
                  size="sm"
                  aria-label="选择知识库"
                  @update:model-value="updateField(field.key, field.kind, $event)"
                />
                <button
                  v-if="!datasetOptions?.length && router"
                  type="button"
                  class="editor-kb-create-link"
                  @click="goToKnowledge"
                >
                  前往创建知识库 →
                </button>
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
                :placeholder="fieldDisplayPlaceholder(field)"
                :aria-invalid="
                  showValidationErrors &&
                  (errorsByField[field.key]?.length || variableIssuesByField[field.key]?.length)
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

              <div
                v-if="field.variableMode && hasVariableTokens(field.key, field.kind)"
                class="editor-var-chip-preview"
                aria-label="变量引用可读预览"
              >
                <template
                  v-for="(token, idx) in resolveVariableTokens(
                    field.key,
                    String(fieldValue(field.key, field.kind)),
                  )"
                  :key="`${field.key}-tok-${idx}`"
                >
                  <span
                    v-if="token.kind === 'var'"
                    class="washi-var-chip washi-tape"
                    :title="`来源节点：${token.sourceNode} · 变量 ID：${token.raw}`"
                  >
                    {{ token.text }}
                  </span>
                  <span v-else class="editor-var-chip-preview__text">{{ token.text }}</span>
                </template>
              </div>

              <small
                v-if="!hideFooter && field.helpText && field.kind !== 'boolean'"
                :id="`${fieldId(field.key)}-help`"
                class="editor-field__help"
              >
                {{ field.helpText }}
              </small>
              <template v-if="showValidationErrors">
                <small
                  v-for="(message, index) in errorsByField[field.key] ?? []"
                  :id="index === 0 ? `${fieldId(field.key)}-error` : undefined"
                  :key="`${field.key}-${index}`"
                  class="editor-config-form__error"
                  role="alert"
                >
                  {{ message }}
                </small>
              </template>
            </div>
            <div
              v-for="(issue, index) in variableIssuesByField[field.key] ?? []"
              :id="index === 0 ? `${fieldId(field.key)}-variable-error` : undefined"
              :key="`${field.key}-variable-${issue.reference?.start ?? index}-${issue.code}`"
              class="editor-variable-fix-banner"
              role="alert"
            >
              <span class="editor-variable-fix-banner__text">{{
                friendlyVariableIssueText(issue)
              }}</span>
              <button
                v-if="canEdit && firstAvailableCandidate(field.key) && issue.reference?.raw"
                type="button"
                class="editor-variable-fix-banner__btn"
                @click="replaceInvalidVariable(field.key, issue)"
              >
                替换为可用字段 →
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 高级参数默认折叠手风琴（Agent / HTTP Request） -->
      <div v-if="advancedFields.length" class="editor-advanced-accordion">
        <button
          type="button"
          class="editor-advanced-accordion__trigger"
          :aria-expanded="advancedOpen"
          @click="advancedOpen = !advancedOpen"
        >
          <span class="editor-advanced-accordion__title">
            高级参数
            <AppIcon
              name="chevron-down"
              :size="13"
              class="editor-advanced-accordion__caret"
              :class="{ 'editor-advanced-accordion__caret--open': advancedOpen }"
            />
          </span>
          <span v-if="!advancedOpen && advancedSummary" class="editor-advanced-accordion__summary">
            {{ advancedSummary }}
          </span>
        </button>

        <div v-if="advancedOpen" class="editor-advanced-accordion__body">
          <div v-for="item in advancedLayoutItems" :key="item.key" class="editor-layout-block">
            <div v-if="item.key === 'temperature-maxTokens'" class="editor-temp-header">
              <span class="editor-temp-header__label">Temperature</span>
              <div class="editor-temp-presets" role="group" aria-label="Temperature 快捷预设">
                <button
                  v-for="preset in temperaturePresets"
                  :key="preset.value"
                  type="button"
                  class="editor-temp-pill"
                  :class="{
                    'editor-temp-pill--active':
                      String(fieldValue('temperature', 'number')) === preset.value,
                  }"
                  :disabled="!canEdit"
                  @click="updateField('temperature', 'number', preset.value)"
                >
                  {{ preset.label }}
                </button>
              </div>
            </div>

            <div :class="item.paired ? 'editor-field-pair' : 'editor-field-single'">
              <div
                v-for="field in item.fields"
                :key="field.key"
                class="editor-config-form__field-group"
              >
                <div class="editor-field">
                  <label :for="fieldId(field.key)">
                    {{ fieldDisplayLabel(field) }}
                  </label>

                  <div v-if="field.kind === 'boolean'" class="editor-boolean-switch">
                    <TactileSwitch
                      :model-value="booleanFieldValue(field.key)"
                      :disabled="!canEdit"
                      :label="field.label"
                      :aria-label="field.label"
                      @update:model-value="updateBoolean(field.key, $event)"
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
                    :min="field.min"
                    :max="field.max"
                    :step="field.step"
                    :maxlength="field.maxLength"
                    :placeholder="fieldDisplayPlaceholder(field)"
                    @input="
                      updateField(
                        field.key,
                        field.kind,
                        ($event.target as HTMLInputElement).value,
                        $event.target as HTMLInputElement,
                      )
                    "
                  />

                  <template v-if="showValidationErrors">
                    <small
                      v-for="(message, index) in errorsByField[field.key] ?? []"
                      :id="index === 0 ? `${fieldId(field.key)}-error` : undefined"
                      :key="`${field.key}-${index}`"
                      class="editor-config-form__error"
                      role="alert"
                    >
                      {{ message }}
                    </small>
                  </template>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <template v-if="showValidationErrors">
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
          有
          {{ configIssueCount + variableIssueCount }} 项配置或变量问题需要修正，当前配置暂不可保存。
        </p>
      </template>

      <div v-if="!hideFooter" class="editor-config-form__actions">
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
.editor-config-form--embedded {
  border-top: 0;
  border-bottom: 0;
  padding: 0;
}
.editor-field-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-items: start;
}
.editor-layout-block {
  display: grid;
  gap: 8px;
}
.editor-layout-block--section {
  padding-top: 10px;
  border-top: 1px dashed rgba(35, 33, 30, 0.12);
}
.editor-layout-block--section:first-child {
  padding-top: 0;
  border-top: 0;
}
.editor-section-divider {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 2px;
}
.editor-section-divider span {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--paper-ink-muted, #6c665d);
  text-transform: uppercase;
}
.editor-var-chip-preview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 5px;
  margin-top: 6px;
  padding: 8px 10px;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 12px;
  line-height: 1.55;
}
.editor-var-chip-preview__text {
  white-space: pre-wrap;
  word-break: break-word;
}
.washi-var-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  background: #eaeef7;
  color: #36477a;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
  cursor: help;
}
.editor-temp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.editor-temp-header__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--af-color-text-muted);
  white-space: nowrap;
}
.editor-temp-presets {
  display: flex;
  flex-wrap: nowrap;
  gap: 4px;
  overflow-x: auto;
}
.editor-temp-pill {
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid #e4e4e7;
  background: #fafaf9;
  color: #52525b;
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    border-color 140ms ease,
    background-color 140ms ease,
    color 140ms ease;
}
.editor-temp-pill:hover:not(:disabled) {
  border-color: #c7d2fe;
  background: #eef2ff;
  color: #4338ca;
}
.editor-temp-pill--active {
  border-color: #818cf8;
  background: #eef2ff;
  color: #4338ca;
}
.editor-tool-approval-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: #fef3c7;
  border: 1px solid #fde68a;
  color: #b45309;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}
.editor-kb-select-wrap {
  display: grid;
  gap: 6px;
}
.editor-kb-create-link {
  justify-self: start;
  padding: 0;
  border: 0;
  background: transparent;
  color: #18181b;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.editor-kb-create-link:hover {
  text-decoration: underline;
}
.editor-advanced-accordion {
  border-radius: 16px;
  border: 1px solid #e7e5e4;
  background: rgba(250, 250, 249, 0.72);
  overflow: hidden;
}
.editor-advanced-accordion__trigger {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border: 0;
  background: transparent;
  color: #52525b;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}
.editor-advanced-accordion__title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.editor-advanced-accordion__caret {
  transition: transform 180ms var(--af-ease-spring);
}
.editor-advanced-accordion__caret--open {
  transform: rotate(180deg);
}
.editor-advanced-accordion__summary {
  color: #a1a1aa;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.editor-advanced-accordion__body {
  display: grid;
  gap: 12px;
  padding: 10px 12px 12px;
  border-top: 1px solid #e7e5e4;
  background: #ffffff;
}
.editor-kv-wrap {
  display: grid;
  gap: 8px;
}
.editor-kv-add-btn {
  width: 100%;
  height: 34px;
  border-radius: 12px;
  border: 1.5px dashed #d4d4d8;
  background: #fafaf9;
  color: #52525b;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 140ms ease,
    background-color 140ms ease,
    color 140ms ease;
}
.editor-kv-add-btn:hover:not(:disabled) {
  border-color: #18181b;
  background: #f4f4f5;
  color: #18181b;
}
.editor-kv-add-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.editor-tool-cards {
  display: grid;
  gap: 8px;
}
.editor-tool-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  border: 1.5px solid #e4e4e7;
  background: #fafaf9;
  cursor: pointer;
  transition:
    border-color 140ms ease,
    background-color 140ms ease,
    box-shadow 140ms ease;
}
.editor-tool-card:hover {
  border-color: #d4d4d8;
}
.editor-tool-card--active {
  border-color: #818cf8;
  background: #eef2ff;
  box-shadow: 0 4px 12px -4px rgba(99, 102, 241, 0.16);
}
.editor-tool-card__left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.editor-tool-card__label {
  font-size: 12.5px;
  font-weight: 600;
  color: #18181b;
}
.editor-boolean-switch {
  padding: 6px 2px;
}
.editor-variable-fix-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  background: #fffbeb;
  border: 1px solid #fde68a;
}
.editor-variable-fix-banner__text {
  font-size: 12px;
  font-weight: 600;
  color: #b45309;
  line-height: 1.4;
}
.editor-variable-fix-banner__btn {
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid #fcd34d;
  background: #ffffff;
  color: #92400e;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms ease;
}
.editor-variable-fix-banner__btn:hover {
  background: #fef3c7;
}
.editor-config-form :deep(.editor-input),
.editor-config-form :deep(.editor-input--multiline) {
  border-radius: 16px;
  background: rgba(250, 250, 249, 0.9);
  border: 2px solid rgba(228, 228, 231, 0.8);
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    box-shadow 140ms ease;
}
.editor-config-form :deep(.editor-input--multiline) {
  resize: none;
}
.editor-config-form :deep(.editor-input:focus),
.editor-config-form :deep(.editor-input--multiline:focus) {
  background: #ffffff;
  border-color: #818cf8;
  box-shadow: 0 0 0 3px rgba(129, 140, 248, 0.14);
}
</style>
