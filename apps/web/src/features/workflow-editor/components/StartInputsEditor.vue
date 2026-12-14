<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue';
import type { JsonSchema } from '@agentflow/shared-types';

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
</script>

<template>
  <section class="editor-start-inputs" aria-label="工作流入口参数">
    <div class="editor-config-form__heading">
      <div>
        <h3>工作流输入</h3>
        <p>Start 输出来自工作流输入契约，可在下游节点中引用。</p>
      </div>
      <span v-if="hasChanges" class="editor-config-form__dirty">未应用</span>
    </div>

    <p v-if="!isObjectSchema" class="editor-variable__message" role="status">
      当前输入契约不是对象类型。本编辑器不会重写它；请先通过兼容的工作流定义将入口设为 object。
    </p>

    <template v-else>
      <div v-if="rows.length === 0" class="editor-start-inputs__empty">尚未声明入口字段。</div>
      <div v-for="row in rows" :key="row.id" class="editor-start-inputs__row">
        <label class="editor-field">
          <span>字段名</span>
          <input
            v-model="row.name"
            class="editor-input"
            :disabled="!canEdit"
            :aria-invalid="nameIssue(row) ? 'true' : 'false'"
          />
          <small v-if="nameIssue(row)" class="editor-config-form__error" role="alert">{{
            nameIssue(row)
          }}</small>
        </label>
        <label class="editor-field">
          <span>数据类型</span>
          <select
            class="editor-input"
            :value="row.kind"
            :disabled="!canEdit"
            @change="changeKind(row, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="kind in allowedTypes" :key="kind" :value="kind">{{ kind }}</option>
          </select>
        </label>
        <label class="editor-start-inputs__required">
          <input v-model="row.required" type="checkbox" :disabled="!canEdit" />
          必填
        </label>
        <button
          class="editor-button editor-button--secondary"
          type="button"
          :disabled="!canEdit"
          :aria-label="`删除入口字段 ${row.name || '未命名'}`"
          @click="removeInput(row.id)"
        >
          删除
        </button>
        <label
          v-if="row.kind === 'object' || row.kind === 'array' || row.kind === 'unknown'"
          class="editor-field editor-start-inputs__schema"
        >
          <span>嵌套结构 Schema（JSON）</span>
          <textarea
            class="editor-input editor-input--multiline"
            :value="row.schemaText"
            :disabled="!canEdit"
            rows="5"
            spellcheck="false"
            @input="updateSchemaText(row, ($event.target as HTMLTextAreaElement).value)"
          />
          <small class="editor-field__help"
            >可声明嵌套 properties、required 和 array items；未知结构使用 {}。</small
          >
          <small v-if="row.schemaError" class="editor-config-form__error" role="alert">{{
            row.schemaError
          }}</small>
        </label>
      </div>

      <div class="editor-config-form__actions">
        <button
          class="editor-button editor-button--secondary"
          type="button"
          :disabled="!canEdit"
          @click="addInput"
        >
          添加输入
        </button>
        <button
          class="editor-button"
          type="button"
          :disabled="!canEdit || hasErrors || !hasChanges"
          @click="apply"
        >
          应用输入契约
        </button>
      </div>
      <p class="editor-field__help">
        本阶段只更新当前画布的本地工作流定义，不会保存到服务器或产生运行数据。
      </p>
    </template>
  </section>
</template>
