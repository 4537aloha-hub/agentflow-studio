<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue';
import type { JsonSchema } from '@agentflow/shared-types';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import TactileSwitch from '@/components/ui/TactileSwitch.vue';
import AppIcon from '@/components/ui/AppIcon.vue';

type InputKind = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null' | 'unknown';

interface InputRow {
  id: number;
  name: string;
  kind: InputKind;
  required: boolean;
  schema: JsonSchema;
  schemaText: string;
  schemaError: string;
}

const props = defineProps<{
  workflowInputs: JsonSchema;
  canEdit: boolean;
  hideApply?: boolean | undefined;
}>();

const emit = defineEmits<{ updateWorkflowInputs: [schema: JsonSchema] }>();

const rows = ref<InputRow[]>([]);
const original = ref('');
let nextRowId = 1;
const allowedTypes = ['string', 'number', 'boolean', 'object', 'array', 'null', 'unknown'] as const;
const reservedNames = new Set(['__proto__', 'prototype', 'constructor']);
const isObjectSchema = computed(
  () => props.workflowInputs.type === 'object' || props.workflowInputs.properties !== undefined,
);

function schemaKind(schema: JsonSchema): InputKind {
  if (schema.type === 'integer') return 'number';
  if (schema.type && allowedTypes.includes(schema.type as InputKind))
    return schema.type as InputKind;
  if (schema.properties) return 'object';
  if (schema.items) return 'array';
  return 'unknown';
}

function formatSchema(schema: JsonSchema) {
  return JSON.stringify(schema, null, 2);
}

function cloneSchema(schema: JsonSchema): JsonSchema {
  return JSON.parse(JSON.stringify(toRaw(schema))) as JsonSchema;
}

function loadRows(schema: JsonSchema) {
  nextRowId = 1;
  rows.value = Object.entries(schema.properties ?? {}).map(([name, fieldSchema]) => ({
    id: nextRowId++,
    name,
    kind: schemaKind(fieldSchema),
    required: (schema.required ?? []).includes(name),
    schema: cloneSchema(fieldSchema),
    schemaText: formatSchema(fieldSchema),
    schemaError: '',
  }));
  original.value = JSON.stringify(schema);
}

watch(
  () => JSON.stringify(props.workflowInputs),
  () => loadRows(props.workflowInputs),
  { immediate: true },
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJsonSchema(value: unknown, depth = 0): value is JsonSchema {
  if (depth > 12 || !isRecord(value)) return false;
  if (
    value.type !== undefined &&
    !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(
      String(value.type),
    )
  )
    return false;
  if (value.additionalProperties !== undefined && typeof value.additionalProperties !== 'boolean')
    return false;
  if (
    value.required !== undefined &&
    (!Array.isArray(value.required) || !value.required.every((item) => typeof item === 'string'))
  )
    return false;
  if (value.properties !== undefined) {
    if (!isRecord(value.properties)) return false;
    const properties = value.properties;
    for (const [name, schema] of Object.entries(properties)) {
      if (
        !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ||
        reservedNames.has(name) ||
        !isJsonSchema(schema, depth + 1)
      )
        return false;
    }
    if (
      Array.isArray(value.required) &&
      (new Set(value.required).size !== value.required.length ||
        value.required.some((name) => !Object.hasOwn(properties, name)))
    )
      return false;
  }
  return value.items === undefined || isJsonSchema(value.items, depth + 1);
}

function defaultSchema(kind: InputKind): JsonSchema {
  switch (kind) {
    case 'object':
      return { type: 'object', properties: {}, required: [], additionalProperties: false };
    case 'array':
      return { type: 'array', items: {} };
    case 'unknown':
      return {};
    default:
      return { type: kind };
  }
}

function changeKind(row: InputRow, value: string) {
  if (!allowedTypes.includes(value as InputKind)) return;
  row.kind = value as InputKind;
  row.schema = defaultSchema(row.kind);
  row.schemaText = formatSchema(row.schema);
  row.schemaError = '';
}

function updateSchemaText(row: InputRow, value: string) {
  row.schemaText = value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isJsonSchema(parsed)) {
      row.schemaError = 'Schema 格式无效，或包含不支持的字段/危险属性名。';
      return;
    }
    const parsedKind = schemaKind(parsed);
    if (parsedKind !== row.kind) {
      row.schemaError = `Schema 根类型必须与所选的 ${row.kind} 类型一致。`;
      return;
    }
    row.schema = parsed;
    row.schemaError = '';
  } catch {
    row.schemaError = '请输入有效的 JSON Schema。';
  }
}

function nameIssue(row: InputRow): string {
  const name = row.name.trim();
  if (!name) return '请输入输入字段名。';
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name))
    return '字段名使用字母、数字、下划线或 $，且不能以数字开头。';
  if (reservedNames.has(name)) return `字段名“${name}”不允许使用。`;
  if (rows.value.some((candidate) => candidate.id !== row.id && candidate.name.trim() === name))
    return `字段名“${name}”重复。`;
  return '';
}

const hasErrors = computed(
  () =>
    !isObjectSchema.value || rows.value.some((row) => Boolean(nameIssue(row) || row.schemaError)),
);

function currentSchema(): JsonSchema {
  const properties = Object.fromEntries(
    rows.value.map((row) => [row.name.trim(), cloneSchema(row.schema)]),
  );
  const required = rows.value.filter((row) => row.required).map((row) => row.name.trim());
  return { ...cloneSchema(props.workflowInputs), type: 'object', properties, required };
}

const hasChanges = computed(() => {
  if (hasErrors.value) return true;
  return JSON.stringify(currentSchema()) !== original.value;
});

function addInput() {
  if (!props.canEdit || !isObjectSchema.value) return;
  const schema = defaultSchema('string');
  rows.value = [
    ...rows.value,
    {
      id: nextRowId++,
      name: '',
      kind: 'string',
      required: false,
      schema,
      schemaText: formatSchema(schema),
      schemaError: '',
    },
  ];
}

function removeInput(id: number) {
  if (!props.canEdit) return;
  rows.value = rows.value.filter((row) => row.id !== id);
}

function apply() {
  if (!props.canEdit || hasErrors.value || !hasChanges.value) return;
  const schema = currentSchema();
  original.value = JSON.stringify(schema);
  emit('updateWorkflowInputs', schema);
}

defineExpose({
  apply,
  hasChanges,
  hasErrors,
});
</script>

<template>
  <section class="editor-start-inputs" aria-label="输入变量">
    <div class="start-inputs-heading">
      <h3>输入变量</h3>
      <span v-if="hasChanges && !hideApply" class="editor-config-form__dirty">未保存</span>
    </div>

    <p v-if="!isObjectSchema" class="editor-variable__message" role="status">
      当前输入契约不是对象类型。本编辑器不会重写它；请先通过兼容的工作流定义将入口设为 object。
    </p>

    <template v-else>
      <div v-if="rows.length === 0" class="start-inputs-empty">尚未声明输入变量</div>

      <div class="start-inputs-list">
        <div v-for="row in rows" :key="row.id" class="start-input-card">
          <div class="start-input-card__top">
            <input
              v-model="row.name"
              class="start-input-card__name mono"
              placeholder="变量名，如 question"
              aria-label="变量名"
              :disabled="!canEdit"
              :aria-invalid="nameIssue(row) ? 'true' : 'false'"
            />
            <button
              class="start-input-card__remove"
              type="button"
              :disabled="!canEdit"
              :title="`删除输入变量 ${row.name || '未命名'}`"
              :aria-label="`删除入口字段 ${row.name || '未命名'}`"
              @click="removeInput(row.id)"
            >
              <AppIcon name="trash" :size="14" />
            </button>
          </div>

          <small v-if="nameIssue(row)" class="editor-config-form__error" role="alert">{{
            nameIssue(row)
          }}</small>

          <div class="start-input-card__bottom">
            <div class="start-input-card__type">
              <TactileSelect
                :model-value="row.kind"
                :options="allowedTypes.map((kind) => ({ value: kind, label: kind }))"
                :disabled="!canEdit"
                size="sm"
                aria-label="数据类型"
                @update:model-value="changeKind(row, $event)"
              />
            </div>
            <TactileSwitch
              v-model="row.required"
              :disabled="!canEdit"
              label="必填"
              aria-label="是否必填"
            />
          </div>

          <label
            v-if="row.kind === 'object' || row.kind === 'array' || row.kind === 'unknown'"
            class="editor-field editor-start-inputs__schema"
          >
            <span>结构 Schema（JSON）</span>
            <textarea
              class="editor-input editor-input--multiline mono"
              :value="row.schemaText"
              :disabled="!canEdit"
              rows="4"
              spellcheck="false"
              @input="updateSchemaText(row, ($event.target as HTMLTextAreaElement).value)"
            />
            <small v-if="row.schemaError" class="editor-config-form__error" role="alert">{{
              row.schemaError
            }}</small>
          </label>
        </div>
      </div>

      <button class="start-inputs-add-btn" type="button" :disabled="!canEdit" @click="addInput">
        <AppIcon name="plus" :size="14" />
        <span>添加输入变量</span>
      </button>

      <div v-if="!hideApply" class="editor-config-form__actions">
        <button
          class="editor-button"
          type="button"
          :disabled="!canEdit || hasErrors || !hasChanges"
          @click="apply"
        >
          应用输入契约
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss">
.editor-start-inputs {
  display: grid;
  gap: 10px;
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}

.editor-start-inputs__schema textarea {
  resize: none;
}

.start-inputs-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;

  h3 {
    margin: 0;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--af-color-text);
  }
}

.start-inputs-empty {
  padding: 12px;
  border-radius: 14px;
  background: #fafaf9;
  border: 1px dashed #e4e4e7;
  color: var(--af-color-text-subtle);
  font-size: 12px;
  text-align: center;
}

.start-inputs-list {
  display: grid;
  gap: 10px;
}

.start-input-card {
  display: grid;
  gap: 10px;
  padding: 12px;
  border-radius: 16px;
  background: rgba(250, 250, 249, 0.9);
  border: 1px solid rgba(228, 228, 231, 0.85);
}

.start-input-card__top {
  display: flex;
  align-items: center;
  gap: 8px;
}

.start-input-card__name {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  background: #ffffff;
  color: #18181b;
  font-size: 12px;
  outline: none;
  transition:
    border-color 140ms ease,
    box-shadow 140ms ease;

  &:focus {
    border-color: #18181b;
    box-shadow: 0 0 0 1px #18181b;
  }

  &:disabled {
    background: #f4f4f5;
    color: #71717a;
  }
}

.start-input-card__remove {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #71717a;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    background: #ffe4e6;
    color: #e11d48;
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.start-input-card__bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.start-input-card__type {
  flex: 1;
  min-width: 0;
}

.start-inputs-add-btn {
  width: 100%;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1.5px dashed #d4d4d8;
  border-radius: 14px;
  background: #fafaf9;
  color: #52525b;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 140ms ease,
    background-color 140ms ease,
    color 140ms ease,
    transform 120ms var(--af-ease-spring);

  &:hover:not(:disabled) {
    border-color: #18181b;
    background: #f4f4f5;
    color: #18181b;
  }

  &:active:not(:disabled) {
    transform: translateY(1px);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}
</style>
