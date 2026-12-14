import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import { extractVariableReferences, validateVariableReference } from '../variables.js';
import type { VariableAnalysis, VariableReference } from '../variables.js';
import { ExecutionError } from './types.js';
import type { NodeExecutionContext } from './types.js';

export type RenderValue = (context: NodeExecutionContext) => JsonValue;

export function acceptsInput(
  value: unknown,
  schema: JsonSchema = {},
  depth = 0,
): value is JsonValue {
  if (depth > 128) return false;
  const kind =
    schema.type ??
    (schema.properties || schema.required || schema.additionalProperties !== undefined
      ? 'object'
      : schema.items
        ? 'array'
        : undefined);
  if (kind === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (kind === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (kind === 'boolean' || kind === 'string') return typeof value === kind;
  if (kind === 'null') return value === null;
  if (Array.isArray(value)) {
    if (kind === 'object') return false;
    return Array.from(value).every((item: unknown) => acceptsInput(item, schema.items, depth + 1));
  }
  if (kind === 'array') return false;
  if (value !== null && typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) return false;
    if (!(schema.required ?? []).every((key) => Object.hasOwn(value, key))) return false;
    return Object.entries(value).every(([key, item]: [string, unknown]) => {
      const property =
        schema.properties && Object.hasOwn(schema.properties, key)
          ? schema.properties[key]
          : undefined;
      return (
        (schema.additionalProperties !== false || property !== undefined) &&
        acceptsInput(item, property, depth + 1)
      );
    });
  }
  return (
    kind === undefined &&
    (value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)))
  );
}

export function resolvePath(root: JsonValue | undefined, reference: VariableReference): JsonValue {
  let value = root;
  for (const segment of reference.path) {
    if (segment.kind === 'index') {
      value =
        Array.isArray(value) && Object.hasOwn(value, segment.index)
          ? value[segment.index]
          : undefined;
    } else {
      value =
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.hasOwn(value, segment.name)
          ? value[segment.name]
          : undefined;
    }
  }
  if (value === undefined) {
    throw new ExecutionError({
      code: 'VARIABLE_UNAVAILABLE',
      message: '本次运行没有产生引用所需的值。',
    });
  }
  return value;
}

function asText(value: JsonValue): string {
  if (value === null) return '';
  if (typeof value === 'object') {
    throw new ExecutionError({
      code: 'INVALID_OPERANDS',
      message: '文本插值仅接受字符串、数字、布尔值或 null。',
    });
  }
  return String(value);
}

function literal(text: string): JsonValue {
  const token = text.trim();
  if (
    /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\]|\\.)*")$/.test(
      token,
    )
  ) {
    try {
      const value: unknown = JSON.parse(token);
      if (
        value === null ||
        typeof value === 'boolean' ||
        typeof value === 'string' ||
        (typeof value === 'number' && Number.isFinite(value))
      )
        return value;
    } catch {
      // Unrecognized literals keep their original text.
    }
  }
  return text;
}

export function compileValue(
  text: string,
  nodeId: string,
  analysis: VariableAnalysis,
  mode: 'text' | 'operand' | 'result' = 'text',
): RenderValue {
  const { references, issues } = extractVariableReferences(text);
  const issue =
    issues[0] ??
    references
      .map((ref) => validateVariableReference(analysis, ref, nodeId))
      .find((item) => item !== null && item.code !== 'unknown_type');
  if (issue) {
    throw new ExecutionError({
      code: 'INVALID_VARIABLE_REFERENCE',
      nodeId,
      reason: issue.code,
      message: '节点配置含有无效或无法保证可用的变量引用。',
    });
  }
  if (!references.length) {
    const value = mode === 'operand' ? literal(text) : text;
    return () => value;
  }
  const first = references[0];
  if (mode !== 'text' && references.length === 1 && first?.raw === text.trim()) {
    return (context) => context.resolve(first);
  }
  return (context) => {
    let cursor = 0;
    let result = '';
    for (const reference of references) {
      result += text.slice(cursor, reference.start) + asText(context.resolve(reference));
      if (result.length > 1_000_000) {
        throw new ExecutionError({
          code: 'OUTPUT_LIMIT_EXCEEDED',
          message: '插值文本超过 100 万字符。',
        });
      }
      cursor = reference.end;
    }
    result += text.slice(cursor);
    if (result.length > 1_000_000) {
      throw new ExecutionError({
        code: 'OUTPUT_LIMIT_EXCEEDED',
        message: '插值文本超过 100 万字符。',
      });
    }
    return result;
  };
}
