import type { JsonSchema, JsonValue } from '@agentflow/shared-types';

export const WORKFLOW_SCHEMA_VERSION = '1.0' as const;
export const LEGACY_MIGRATABLE_SCHEMA_VERSIONS = ['0.9'] as const;

export type WorkflowSchemaMigrationResult =
  | {
      ok: true;
      definition: WorkflowDefinition;
      migratedFrom: (typeof LEGACY_MIGRATABLE_SCHEMA_VERSIONS)[number] | null;
      notices: string[];
    }
  | {
      ok: false;
      code: 'SCHEMA_VERSION_UNSUPPORTED' | 'SCHEMA_STRUCTURE_INVALID';
      detectedVersion: string | null;
      supportedVersion: typeof WORKFLOW_SCHEMA_VERSION;
      message: string;
    };

export interface WorkflowNodeInstance {
  id: string;
  type: string;
  definitionVersion: number;
  config: JsonValue;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
}

export interface WorkflowDefinition {
  schemaVersion: typeof WORKFLOW_SCHEMA_VERSION;
  workflowId: string;
  inputs: JsonSchema;
  outputs: JsonSchema;
  nodes: WorkflowNodeInstance[];
  edges: WorkflowEdge[];
  settings: {
    timeoutMs: number;
    maxSteps: number;
  };
}

export interface WorkflowDraftLayout {
  layoutVersion: 1;
  positions: Record<string, { x: number; y: number }>;
  viewport: { x: number; y: number; zoom: number };
}

export interface WorkflowDraftDocument {
  workflowId: string;
  revision: number;
  schemaVersion: typeof WORKFLOW_SCHEMA_VERSION;
  definition: WorkflowDefinition;
  layout: WorkflowDraftLayout;
  updatedAt: string;
}

export function createEmptyWorkflowDefinition(workflowId: string): WorkflowDefinition {
  const emptyObjectSchema: JsonSchema = {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  };
  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    workflowId,
    inputs: structuredClone(emptyObjectSchema),
    outputs: structuredClone(emptyObjectSchema),
    nodes: [],
    edges: [],
    settings: { timeoutMs: 30_000, maxSteps: 100 },
  };
}

export function createEmptyWorkflowLayout(): WorkflowDraftLayout {
  return { layoutVersion: 1, positions: {}, viewport: { x: 0, y: 0, zoom: 1 } };
}

export function validateWorkflowDefinition(
  value: unknown,
  expectedWorkflowId?: string,
): value is WorkflowDefinition {
  if (!isRecord(value)) return false;
  if (
    value.schemaVersion !== WORKFLOW_SCHEMA_VERSION ||
    typeof value.workflowId !== 'string' ||
    !value.workflowId ||
    (expectedWorkflowId !== undefined && value.workflowId !== expectedWorkflowId) ||
    !isJsonSchema(value.inputs) ||
    !isJsonSchema(value.outputs) ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges) ||
    !isRecord(value.settings)
  )
    return false;
  const nodeIds = new Set<string>();
  for (const node of value.nodes) {
    if (
      !isRecord(node) ||
      typeof node.id !== 'string' ||
      !node.id ||
      nodeIds.has(node.id) ||
      typeof node.type !== 'string' ||
      !node.type ||
      !Number.isSafeInteger(node.definitionVersion) ||
      (node.definitionVersion as number) < 1 ||
      !isJsonValue(node.config)
    )
      return false;
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of value.edges) {
    if (
      !isRecord(edge) ||
      typeof edge.id !== 'string' ||
      !edge.id ||
      edgeIds.has(edge.id) ||
      typeof edge.source !== 'string' ||
      typeof edge.sourcePort !== 'string' ||
      typeof edge.target !== 'string' ||
      typeof edge.targetPort !== 'string'
    )
      return false;
    edgeIds.add(edge.id);
  }
  return (
    Number.isSafeInteger(value.settings.timeoutMs) &&
    (value.settings.timeoutMs as number) > 0 &&
    Number.isSafeInteger(value.settings.maxSteps) &&
    (value.settings.maxSteps as number) > 0
  );
}

export function migrateWorkflowDefinition(
  value: unknown,
  expectedWorkflowId?: string,
): WorkflowSchemaMigrationResult {
  if (!isRecord(value)) {
    return {
      ok: false,
      code: 'SCHEMA_STRUCTURE_INVALID',
      detectedVersion: null,
      supportedVersion: WORKFLOW_SCHEMA_VERSION,
      message: '工作流定义必须为 JSON 对象。',
    };
  }
  const detectedVersion = typeof value.schemaVersion === 'string' ? value.schemaVersion : null;
  if (detectedVersion === WORKFLOW_SCHEMA_VERSION) {
    if (validateWorkflowDefinition(value, expectedWorkflowId)) {
      return {
        ok: true,
        definition: structuredClone(value),
        migratedFrom: null,
        notices: [],
      };
    }
    return {
      ok: false,
      code: 'SCHEMA_STRUCTURE_INVALID',
      detectedVersion,
      supportedVersion: WORKFLOW_SCHEMA_VERSION,
      message: '工作流定义（Schema 1.0）结构不完整或 workflowId 不匹配。',
    };
  }
  if (detectedVersion === '0.9') {
    const notices: string[] = [];
    const defaultObjectSchema: JsonSchema = {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    };
    const rawNodes = Array.isArray(value.nodes) ? value.nodes : null;
    const rawEdges = Array.isArray(value.edges) ? value.edges : null;
    if (!rawNodes || !rawEdges) {
      return {
        ok: false,
        code: 'SCHEMA_STRUCTURE_INVALID',
        detectedVersion,
        supportedVersion: WORKFLOW_SCHEMA_VERSION,
        message: '旧版本工作流定义（Schema 0.9）缺少有效的 nodes 或 edges 数组，无法迁移。',
      };
    }
    const migratedNodes = rawNodes.map((item) => {
      if (!isRecord(item)) return item;
      const version = item.definitionVersion === undefined ? 1 : item.definitionVersion;
      if (item.definitionVersion === undefined) {
        notices.push(`节点 ${String(item.id ?? '')} 补齐默认 definitionVersion = 1。`);
      }
      return {
        ...item,
        definitionVersion: version,
        config: item.config === undefined ? {} : item.config,
      };
    });
    const migratedEdges = rawEdges.map((item) => {
      if (!isRecord(item)) return item;
      return {
        ...item,
        sourcePort: item.sourcePort === undefined ? 'output' : item.sourcePort,
        targetPort: item.targetPort === undefined ? 'input' : item.targetPort,
      };
    });
    const migratedSettings = isRecord(value.settings)
      ? value.settings
      : { timeoutMs: 30_000, maxSteps: 100 };
    if (!isRecord(value.settings)) {
      notices.push('补齐默认运行设置（timeoutMs=30000, maxSteps=100）。');
    }
    const candidate = {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      workflowId: value.workflowId,
      inputs: value.inputs === undefined ? structuredClone(defaultObjectSchema) : value.inputs,
      outputs: value.outputs === undefined ? structuredClone(defaultObjectSchema) : value.outputs,
      nodes: migratedNodes,
      edges: migratedEdges,
      settings: migratedSettings,
    };
    if (validateWorkflowDefinition(candidate, expectedWorkflowId)) {
      notices.unshift('已将工作流定义从 Schema 0.9 显式迁移至 1.0。');
      return {
        ok: true,
        definition: candidate,
        migratedFrom: '0.9',
        notices,
      };
    }
    return {
      ok: false,
      code: 'SCHEMA_STRUCTURE_INVALID',
      detectedVersion,
      supportedVersion: WORKFLOW_SCHEMA_VERSION,
      message: '工作流定义（Schema 0.9）迁移后仍未通过 1.0 契约校验，已拒绝加载以避免静默损坏。',
    };
  }
  return {
    ok: false,
    code: 'SCHEMA_VERSION_UNSUPPORTED',
    detectedVersion,
    supportedVersion: WORKFLOW_SCHEMA_VERSION,
    message: `工作流 Schema 版本「${detectedVersion ?? '缺失'}」不受支持（当前支持 ${WORKFLOW_SCHEMA_VERSION} 或从 0.9 显式迁移）；已阻止加载以避免静默损坏。`,
  };
}

export function validateWorkflowDraftLayout(value: unknown): value is WorkflowDraftLayout {
  if (
    !isRecord(value) ||
    value.layoutVersion !== 1 ||
    !isRecord(value.positions) ||
    !isRecord(value.viewport)
  )
    return false;
  for (const position of Object.values(value.positions)) {
    if (!isRecord(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y))
      return false;
  }
  return (
    Number.isFinite(value.viewport.x) &&
    Number.isFinite(value.viewport.y) &&
    Number.isFinite(value.viewport.zoom) &&
    (value.viewport.zoom as number) > 0
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const MAX_JSON_DEPTH = 128;

function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > MAX_JSON_DEPTH) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
  return isRecord(value) && Object.values(value).every((item) => isJsonValue(item, depth + 1));
}

function isJsonSchema(value: unknown, depth = 0): value is JsonSchema {
  if (depth > MAX_JSON_DEPTH || !isRecord(value)) return false;
  if (
    value.type !== undefined &&
    !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(
      String(value.type),
    )
  )
    return false;
  if (value.properties !== undefined) {
    if (
      !isRecord(value.properties) ||
      !Object.values(value.properties).every((item) => isJsonSchema(item, depth + 1))
    )
      return false;
  }
  if (value.items !== undefined && !isJsonSchema(value.items, depth + 1)) return false;
  if (
    value.required !== undefined &&
    (!Array.isArray(value.required) || !value.required.every((item) => typeof item === 'string'))
  )
    return false;
  return (
    value.additionalProperties === undefined || typeof value.additionalProperties === 'boolean'
  );
}
