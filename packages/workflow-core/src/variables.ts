import { getNodeDefinition, START_NODE_TYPE } from '@agentflow/node-contracts';
import type { JsonSchema } from '@agentflow/shared-types';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNodeInstance,
} from '@agentflow/workflow-schema';
import {
  analyzeConditionBranches,
  createWorkflowGraphIndex,
  getReachableNodeIds,
} from './graph.js';
import type { WorkflowGraphIndex } from './graph.js';

export type VariableValueKind =
  'string' | 'number' | 'boolean' | 'object' | 'array' | 'null' | 'unknown';

export interface VariableValueType {
  readonly kind: VariableValueKind;
  readonly optional?: boolean;
  readonly properties?: Readonly<Record<string, VariableValueType>>;
  readonly additionalProperties?: VariableValueType;
  readonly items?: VariableValueType;
}

export type VariablePathSegment =
  | { readonly kind: 'property'; readonly name: string }
  | { readonly kind: 'index'; readonly index: number };

export interface VariableReference {
  readonly nodeId: string;
  readonly outputPort: string;
  readonly path: readonly VariablePathSegment[];
}

export interface LocatedVariableReference extends VariableReference {
  readonly raw: string;
  readonly start: number;
  readonly end: number;
}

export type VariableIssueCode =
  | 'syntax_error'
  | 'unclosed_reference'
  | 'unsafe_path'
  | 'missing_node'
  | 'unknown_node'
  | 'invalid_port'
  | 'field_not_found'
  | 'invalid_path'
  | 'type_mismatch'
  | 'unknown_type'
  | 'self_reference'
  | 'downstream_reference'
  | 'cyclic_dependency'
  | 'unreachable'
  | 'branch_conflict'
  | 'conditional';

export interface VariableIssue {
  readonly code: VariableIssueCode;
  readonly message: string;
  readonly nodeId?: string;
  readonly fieldPath?: string;
  readonly sourceNodeId?: string;
  readonly reference?: LocatedVariableReference;
}

export type VariableCompatibility = 'compatible' | 'incompatible' | 'unknown';

export type VariableCandidateStatus =
  | 'available'
  | 'conditional'
  | 'type_mismatch'
  | 'unknown_type'
  | 'self_reference'
  | 'branch_conflict'
  | 'downstream_reference'
  | 'cyclic_dependency'
  | 'unreachable'
  | 'unknown_node'
  | 'invalid_port'
  | 'field_not_found'
  | 'invalid_path'
  | 'unsafe_path';

export interface VariableCandidate {
  readonly reference: VariableReference;
  readonly formatted: string | null;
  readonly sourceNodeId: string;
  readonly sourceNodeName: string;
  readonly sourceNodeType: string;
  readonly outputPort: string;
  readonly pathLabel: string;
  readonly valueType: VariableValueType;
  readonly status: VariableCandidateStatus;
  readonly reason: string;
}

export interface VariableAnalysis {
  readonly graph: WorkflowGraphIndex;
  readonly definition: WorkflowDefinition;
  readonly nodesById: ReadonlyMap<string, WorkflowNodeInstance>;
  readonly validEdges: readonly WorkflowEdge[];
  readonly descendants: ReadonlyMap<string, ReadonlySet<string>>;
  readonly branchDescendants: readonly {
    readonly conditionNodeId: string;
    readonly branches: ReadonlyMap<string, ReadonlySet<string>>;
    readonly bypassed: ReadonlyMap<string, ReadonlySet<string>>;
  }[];
}

export type VariableParseResult =
  | { readonly success: true; readonly reference: VariableReference }
  | {
      readonly success: false;
      readonly code: 'syntax_error' | 'unsafe_path';
      readonly message: string;
    };

export interface ExtractedVariableReferences {
  readonly references: readonly LocatedVariableReference[];
  readonly issues: readonly VariableIssue[];
}

export interface VariableTextValidationResult extends ExtractedVariableReferences {
  readonly valid: boolean;
}

const PROPERTY_IDENTIFIER_PREFIX = /^[A-Za-z_$][A-Za-z0-9_$]*/;
const PROPERTY_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const NODE_IDENTIFIER = /^[A-Za-z0-9_-]+$/;
const PORT_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_-]*$/;
const FORBIDDEN_PROPERTIES = new Set(['__proto__', 'prototype', 'constructor']);

function parseReferenceBody(body: string): VariableParseResult {
  const firstDot = body.indexOf('.');
  if (firstDot <= 0) {
    return {
      success: false,
      code: 'syntax_error',
      message: '变量应写为 {{节点ID.输出端口.字段路径}}。',
    };
  }
  const nodeId = body.slice(0, firstDot);
  if (!NODE_IDENTIFIER.test(nodeId)) {
    return {
      success: false,
      code: 'syntax_error',
      message: '节点 ID 只能包含英文字母、数字、连字符和下划线。',
    };
  }

  const portStart = firstDot + 1;
  let portEnd = portStart;
  while (portEnd < body.length && body[portEnd] !== '.' && body[portEnd] !== '[') portEnd += 1;
  const outputPort = body.slice(portStart, portEnd);
  if (!PORT_IDENTIFIER.test(outputPort)) {
    return {
      success: false,
      code: 'syntax_error',
      message: '变量引用必须包含有效的输出端口 ID。',
    };
  }

  const path: VariablePathSegment[] = [];
  let cursor = portEnd;
  while (cursor < body.length) {
    if (body[cursor] === '.') {
      const match = PROPERTY_IDENTIFIER_PREFIX.exec(body.slice(cursor + 1));
      if (!match) {
        return {
          success: false,
          code: 'syntax_error',
          message: '字段路径中存在无效属性名。',
        };
      }
      const name = match[0];
      if (FORBIDDEN_PROPERTIES.has(name)) {
        return {
          success: false,
          code: 'unsafe_path',
          message: `属性“${name}”不允许作为变量路径。`,
        };
      }
      path.push({ kind: 'property', name });
      cursor += name.length + 1;
      continue;
    }

    if (body[cursor] === '[') {
      const close = body.indexOf(']', cursor + 1);
      const indexText = close < 0 ? '' : body.slice(cursor + 1, close);
      const index = Number(indexText);
      if (close < 0 || !/^\d+$/.test(indexText) || !Number.isSafeInteger(index)) {
        return {
          success: false,
          code: 'syntax_error',
          message: '数组路径只支持非负整数下标，例如 [0]。',
        };
      }
      path.push({ kind: 'index', index });
      cursor = close + 1;
      continue;
    }

    return {
      success: false,
      code: 'syntax_error',
      message: '字段路径格式无效。',
    };
  }

  return { success: true, reference: { nodeId, outputPort, path } };
}

export function parseVariableReference(value: string): VariableParseResult {
  if (!value.startsWith('{{') || !value.endsWith('}}')) {
    return {
      success: false,
      code: 'syntax_error',
      message: '完整变量引用必须使用 {{...}} 包裹。',
    };
  }
  return parseReferenceBody(value.slice(2, -2));
}

export function extractVariableReferences(text: string): ExtractedVariableReferences {
  const references: LocatedVariableReference[] = [];
  const issues: VariableIssue[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const start = text.indexOf('{{', cursor);
    if (start < 0) break;
    const close = text.indexOf('}}', start + 2);
    if (close < 0) {
      issues.push({
        code: 'unclosed_reference',
        message: '变量引用缺少结束符 }}。',
        reference: {
          nodeId: '',
          outputPort: '',
          path: [],
          raw: text.slice(start),
          start,
          end: text.length,
        },
      });
      break;
    }

    const end = close + 2;
    const raw = text.slice(start, end);
    const parsed = parseReferenceBody(text.slice(start + 2, close));
    if (parsed.success) {
      references.push({ ...parsed.reference, raw, start, end });
    } else {
      issues.push({
        code: parsed.code,
        message: parsed.message,
        reference: { nodeId: '', outputPort: '', path: [], raw, start, end },
      });
    }
    cursor = end;
  }

  return { references, issues };
}

export function formatVariableReference(reference: VariableReference): string {
  if (!NODE_IDENTIFIER.test(reference.nodeId) || !PORT_IDENTIFIER.test(reference.outputPort)) {
    throw new Error('变量引用中的节点 ID 或端口 ID 不符合安全语法。');
  }
  let value = `{{${reference.nodeId}.${reference.outputPort}`;
  for (const segment of reference.path) {
    if (segment.kind === 'index') {
      if (!Number.isSafeInteger(segment.index) || segment.index < 0) {
        throw new Error('数组下标必须是非负安全整数。');
      }
      value += `[${segment.index}]`;
      continue;
    }
    if (!PROPERTY_IDENTIFIER.test(segment.name) || FORBIDDEN_PROPERTIES.has(segment.name)) {
      throw new Error(`属性“${segment.name}”不符合安全变量路径语法。`);
    }
    value += `.${segment.name}`;
  }
  return `${value}}}`;
}

function jsonSchemaToVariableType(
  schema: JsonSchema | undefined,
  optional = false,
): VariableValueType {
  if (!schema) return { kind: 'unknown', optional };
  const kind = schema.type === 'integer' ? 'number' : schema.type;
  if (!kind) {
    if (schema.properties) {
      return {
        kind: 'object',
        optional,
        properties: Object.fromEntries(
          Object.entries(schema.properties).map(([key, property]) => [
            key,
            jsonSchemaToVariableType(property, !(schema.required ?? []).includes(key)),
          ]),
        ),
        ...(schema.additionalProperties
          ? { additionalProperties: { kind: 'unknown' as const } }
          : {}),
      };
    }
    return { kind: 'unknown', optional };
  }
  if (kind === 'object') {
    const required = new Set(schema.required ?? []);
    return {
      kind,
      optional,
      properties: Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([key, property]) => [
          key,
          jsonSchemaToVariableType(property, !required.has(key)),
        ]),
      ),
      ...(schema.additionalProperties
        ? { additionalProperties: { kind: 'unknown' as const } }
        : {}),
    };
  }
  if (kind === 'array') {
    return { kind, optional, items: jsonSchemaToVariableType(schema.items) };
  }
  return { kind, optional };
}

function isKnownNode(node: WorkflowNodeInstance | undefined) {
  if (!node) return false;
  return getNodeDefinition(node.type)?.version === node.definitionVersion;
}

export function createVariableAnalysis(
  definition: WorkflowDefinition,
  graph: WorkflowGraphIndex = createWorkflowGraphIndex(definition),
): VariableAnalysis {
  const nodesById = new Map(definition.nodes.map((node) => [node.id, node]));
  const validEdges = graph.validEdges;
  const descendants = new Map<string, ReadonlySet<string>>();
  for (const node of nodesById.values()) {
    const reached = getReachableNodeIds(graph, [node.id]);
    reached.delete(node.id);
    descendants.set(node.id, reached);
  }

  const startIds = [...nodesById.values()]
    .filter((node) => node.type === START_NODE_TYPE)
    .map((node) => node.id);

  const branchDescendants = analyzeConditionBranches(graph).map((branch) => {
    const branches = new Map<string, ReadonlySet<string>>([
      ['true', branch.trueNodeIds],
      ['false', branch.falseNodeIds],
    ]);
    const conditionEdges = graph.outgoing.get(branch.conditionNodeId) ?? [];
    const bypassed = new Map<string, ReadonlySet<string>>();
    for (const port of ['true', 'false']) {
      const excluded = new Set(
        conditionEdges.filter((edge) => edge.sourcePort === port).map((edge) => edge.id),
      );
      bypassed.set(port, getReachableNodeIds(graph, startIds, { excludeEdgeIds: excluded }));
    }
    return { conditionNodeId: branch.conditionNodeId, branches, bypassed };
  });

  return { graph, definition, nodesById, validEdges, descendants, branchDescendants };
}

export function getDirectUpstreamNodeIds(
  analysis: VariableAnalysis,
  targetNodeId: string,
): string[] {
  return [
    ...new Set(
      analysis.validEdges.filter((edge) => edge.target === targetNodeId).map((edge) => edge.source),
    ),
  ];
}

export function getTransitiveUpstreamNodeIds(
  analysis: VariableAnalysis,
  targetNodeId: string,
): string[] {
  return analysis.definition.nodes
    .map((node) => node.id)
    .filter(
      (nodeId) =>
        nodeId !== targetNodeId && analysis.descendants.get(nodeId)?.has(targetNodeId) === true,
    );
}

export function isVariableTypeCompatible(
  source: VariableValueType,
  target: VariableValueType,
): VariableCompatibility {
  if (source.kind === 'unknown' || target.kind === 'unknown') return 'unknown';
  if (source.optional && !target.optional) return 'incompatible';
  if (source.kind !== target.kind) return 'incompatible';
  if (source.kind === 'array') {
    return isVariableTypeCompatible(
      source.items ?? { kind: 'unknown' },
      target.items ?? { kind: 'unknown' },
    );
  }
  if (source.kind !== 'object') return 'compatible';

  for (const [key, targetProperty] of Object.entries(target.properties ?? {})) {
    const sourceProperties = source.properties ?? {};
    const sourceProperty = Object.hasOwn(sourceProperties, key)
      ? sourceProperties[key]
      : source.additionalProperties;
    if (!sourceProperty) {
      if (targetProperty.optional) continue;
      return 'incompatible';
    }
    if (sourceProperty.optional && !targetProperty.optional) return 'incompatible';
    const nested = isVariableTypeCompatible(sourceProperty, targetProperty);
    if (nested !== 'compatible') return nested;
  }
  return 'compatible';
}

function outputSchemaFor(
  analysis: VariableAnalysis,
  node: WorkflowNodeInstance,
  outputPort: string,
): JsonSchema | undefined {
  if (node.type === START_NODE_TYPE) return analysis.definition.inputs;
  const definition = getNodeDefinition(node.type);
  if (definition?.version !== node.definitionVersion) return undefined;
  return definition.outputSchemas?.[outputPort];
}

function getPathType(
  base: VariableValueType,
  path: readonly VariablePathSegment[],
):
  | {
      type: VariableValueType;
    }
  | {
      issue: 'unknown_type' | 'invalid_path' | 'field_not_found' | 'unsafe_path';
      message: string;
    } {
  let current = base;
  let optional = current.optional === true;
  for (const segment of path) {
    if (segment.kind === 'index') {
      if (current.kind === 'unknown') {
        return { issue: 'unknown_type', message: '数组元素结构未知，无法静态确认字段类型。' };
      }
      if (current.kind !== 'array') {
        return { issue: 'invalid_path', message: `类型 ${current.kind} 不能使用数组下标。` };
      }
      current = current.items ?? { kind: 'unknown' };
      optional = true;
      continue;
    }
    if (FORBIDDEN_PROPERTIES.has(segment.name)) {
      return { issue: 'unsafe_path', message: `属性“${segment.name}”不允许作为变量路径。` };
    }
    if (current.kind === 'unknown') {
      return { issue: 'unknown_type', message: '上游输出结构未知，无法静态确认该字段。' };
    }
    if (current.kind !== 'object') {
      return { issue: 'invalid_path', message: `类型 ${current.kind} 没有对象字段。` };
    }
    const properties = current.properties ?? {};
    const property = Object.hasOwn(properties, segment.name)
      ? properties[segment.name]
      : current.additionalProperties;
    if (!property) {
      return { issue: 'field_not_found', message: `输出结构中不存在字段“${segment.name}”。` };
    }
    current = property;
    optional ||= current.optional === true;
  }
  return { type: optional && !current.optional ? { ...current, optional: true } : current };
}

function branchStatus(
  analysis: VariableAnalysis,
  sourceNodeId: string,
  targetNodeId: string,
  sourceOutputPort?: string,
): { status: 'available' | 'conditional' | 'branch_conflict'; message: string } {
  let conditional = false;
  for (const condition of analysis.branchDescendants) {
    if (sourceNodeId === condition.conditionNodeId) {
      if (!sourceOutputPort || !condition.branches.has(sourceOutputPort)) continue;
      const targetBranches = [...condition.branches]
        .filter(([, nodes]) => nodes.has(targetNodeId))
        .map(([port]) => port);
      if (targetBranches.length === 0) continue;
      if (!targetBranches.includes(sourceOutputPort)) {
        return {
          status: 'branch_conflict',
          message: `该变量来自 ${sourceOutputPort} 分支输出，当前节点位于互斥的 ${targetBranches.join('/')} 分支。`,
        };
      }
      if (targetBranches.length > 1) conditional = true;
      if (condition.bypassed.get(sourceOutputPort)?.has(targetNodeId)) {
        conditional = true;
      }
      continue;
    }

    const sourceBranches = [...condition.branches]
      .filter(([, nodes]) => nodes.has(sourceNodeId))
      .map(([port]) => port);
    const targetBranches = [...condition.branches]
      .filter(([, nodes]) => nodes.has(targetNodeId))
      .map(([port]) => port);
    if (sourceBranches.length === 0 || targetBranches.length === 0) continue;
    const common = sourceBranches.filter((port) => targetBranches.includes(port));
    if (common.length === 0) {
      return {
        status: 'branch_conflict',
        message: `该节点位于 ${sourceBranches.join('/')} 分支，当前节点位于互斥的 ${targetBranches.join('/')} 分支。`,
      };
    }
    if (
      sourceBranches.length !== 1 ||
      targetBranches.length !== 1 ||
      sourceBranches[0] !== targetBranches[0]
    ) {
      conditional = true;
    }
    if (sourceBranches.length === 1 && targetBranches.includes(sourceBranches[0] ?? '')) {
      const branchPort = sourceBranches[0];
      if (branchPort && condition.bypassed.get(branchPort)?.has(targetNodeId)) {
        conditional = true;
      }
    }
  }
  return conditional
    ? {
        status: 'conditional',
        message: '该值只在部分条件路径可用，静态分析不能证明每条路径都会产生它。',
      }
    : { status: 'available', message: '合法上游变量。' };
}

export type VariableScopeStatus =
  | 'available'
  | 'conditional'
  | 'branch_conflict'
  | 'self_reference'
  | 'downstream_reference'
  | 'cyclic_dependency'
  | 'unreachable';

export function getVariableScopeStatus(
  analysis: VariableAnalysis,
  sourceNodeId: string,
  targetNodeId: string,
  sourceOutputPort?: string,
): { readonly status: VariableScopeStatus; readonly message: string } {
  if (!analysis.nodesById.has(sourceNodeId) || !analysis.nodesById.has(targetNodeId)) {
    return { status: 'unreachable', message: '来源节点或当前节点不存在。' };
  }
  if (sourceNodeId === targetNodeId) {
    return { status: 'self_reference', message: '节点不能引用自身输出。' };
  }
  const branch = branchStatus(analysis, sourceNodeId, targetNodeId, sourceOutputPort);
  if (branch.status === 'branch_conflict') return branch;

  const sourceReachesTarget = analysis.descendants.get(sourceNodeId)?.has(targetNodeId) ?? false;
  const targetReachesSource = analysis.descendants.get(targetNodeId)?.has(sourceNodeId) ?? false;
  if (sourceReachesTarget && targetReachesSource) {
    return {
      status: 'cyclic_dependency',
      message: '来源与当前节点处于循环依赖中，无法确认执行先后。',
    };
  }
  if (!sourceReachesTarget) {
    return targetReachesSource
      ? { status: 'downstream_reference', message: '不能引用当前节点下游的数据。' }
      : { status: 'unreachable', message: '来源与当前节点之间没有有效的上游连接路径。' };
  }
  return branch;
}

export function isLegalVariableSource(
  analysis: VariableAnalysis,
  sourceNodeId: string,
  targetNodeId: string,
): boolean {
  return getVariableScopeStatus(analysis, sourceNodeId, targetNodeId).status === 'available';
}

function checkVariableReference(
  analysis: VariableAnalysis,
  reference: VariableReference,
  targetNodeId: string,
  expectedType?: VariableValueType,
): { status: VariableCandidateStatus; type: VariableValueType; issue?: VariableIssue } {
  const targetNode = analysis.nodesById.get(targetNodeId);
  if (!targetNode) {
    return {
      status: 'unknown_node',
      type: { kind: 'unknown' },
      issue: {
        code: 'missing_node',
        nodeId: targetNodeId,
        sourceNodeId: reference.nodeId,
        message: '当前配置节点已不存在。',
      },
    };
  }
  const sourceNode = analysis.nodesById.get(reference.nodeId);
  if (!sourceNode) {
    return {
      status: 'unknown_node',
      type: { kind: 'unknown' },
      issue: {
        code: 'missing_node',
        nodeId: targetNodeId,
        sourceNodeId: reference.nodeId,
        message: '引用的节点已删除或不存在。',
      },
    };
  }
  if (!isKnownNode(sourceNode)) {
    return {
      status: 'unknown_node',
      type: { kind: 'unknown' },
      issue: {
        code: 'unknown_node',
        nodeId: targetNodeId,
        sourceNodeId: sourceNode.id,
        message: '引用来源节点类型未知，不能确认它声明的数据。',
      },
    };
  }
  const sourceDefinition = getNodeDefinition(sourceNode.type);
  if (!sourceDefinition?.outputs.some((port) => port.id === reference.outputPort)) {
    return {
      status: 'invalid_port',
      type: { kind: 'unknown' },
      issue: {
        code: 'invalid_port',
        nodeId: targetNodeId,
        sourceNodeId: sourceNode.id,
        message: `输出端口“${reference.outputPort}”不存在。`,
      },
    };
  }

  const schema = outputSchemaFor(analysis, sourceNode, reference.outputPort);
  const resolved = getPathType(jsonSchemaToVariableType(schema), reference.path);
  if ('issue' in resolved) {
    return {
      status: resolved.issue,
      type: { kind: 'unknown' },
      issue: {
        code: resolved.issue,
        nodeId: targetNodeId,
        sourceNodeId: sourceNode.id,
        message: resolved.message,
      },
    };
  }

  const scope = getVariableScopeStatus(analysis, sourceNode.id, targetNodeId, reference.outputPort);
  if (scope.status !== 'available') {
    return {
      status: scope.status,
      type: resolved.type,
      issue: {
        code: scope.status,
        nodeId: targetNodeId,
        sourceNodeId: sourceNode.id,
        message: scope.message,
      },
    };
  }

  if (resolved.type.kind === 'unknown') {
    return {
      status: 'unknown_type',
      type: resolved.type,
      issue: {
        code: 'unknown_type',
        nodeId: targetNodeId,
        sourceNodeId: sourceNode.id,
        message: '该字段的静态输出类型未知，不能确认是否与目标字段兼容。',
      },
    };
  }

  if (expectedType) {
    const compatibility = isVariableTypeCompatible(resolved.type, expectedType);
    if (compatibility === 'unknown') {
      return {
        status: 'unknown_type',
        type: resolved.type,
        issue: {
          code: 'unknown_type',
          nodeId: targetNodeId,
          sourceNodeId: sourceNode.id,
          message: '上游类型未知，不能假定它与当前字段兼容。',
        },
      };
    }
    if (compatibility === 'incompatible') {
      return {
        status: 'type_mismatch',
        type: resolved.type,
        issue: {
          code: 'type_mismatch',
          nodeId: targetNodeId,
          sourceNodeId: sourceNode.id,
          message:
            resolved.type.optional && !expectedType.optional
              ? '该输出字段或数组元素是可选的，当前字段要求确定存在的值。'
              : `上游类型 ${resolved.type.kind} 与当前字段要求的 ${expectedType.kind} 不兼容。`,
        },
      };
    }
  }

  return { status: 'available', type: resolved.type };
}

export function validateVariableReference(
  analysis: VariableAnalysis,
  reference: VariableReference,
  targetNodeId: string,
  expectedType?: VariableValueType,
): VariableIssue | null {
  return checkVariableReference(analysis, reference, targetNodeId, expectedType).issue ?? null;
}

export function validateVariableText(
  analysis: VariableAnalysis,
  text: string,
  targetNodeId: string,
  expectedType?: VariableValueType,
  fieldPath?: string,
): VariableTextValidationResult {
  const extracted = extractVariableReferences(text);
  const issues = [
    ...extracted.issues.map((issue) => ({
      ...issue,
      nodeId: targetNodeId,
      ...(fieldPath === undefined ? {} : { fieldPath }),
    })),
    ...extracted.references.flatMap((reference) => {
      const issue = checkVariableReference(analysis, reference, targetNodeId, expectedType).issue;
      return issue
        ? [
            {
              ...issue,
              ...(fieldPath === undefined ? {} : { fieldPath }),
              reference,
            },
          ]
        : [];
    }),
  ];
  return { ...extracted, issues, valid: issues.length === 0 };
}

function schemaForNodeOutput(
  analysis: VariableAnalysis,
  node: WorkflowNodeInstance,
  portId: string,
) {
  return jsonSchemaToVariableType(outputSchemaFor(analysis, node, portId));
}

function pathLabel(path: readonly VariablePathSegment[]) {
  return path
    .map((segment) => (segment.kind === 'property' ? `.${segment.name}` : `[${segment.index}]`))
    .join('');
}

function candidatePaths(
  base: VariableValueType,
  prefix: readonly VariablePathSegment[] = [],
): VariablePathSegment[][] {
  const paths: VariablePathSegment[][] = [[...prefix]];
  if (base.kind === 'object') {
    for (const [name, value] of Object.entries(base.properties ?? {})) {
      paths.push(...candidatePaths(value, [...prefix, { kind: 'property', name }]));
    }
  } else if (base.kind === 'array' && base.items) {
    paths.push(...candidatePaths(base.items, [...prefix, { kind: 'index', index: 0 }]));
  }
  return paths;
}

export function getVariableCandidates(
  analysis: VariableAnalysis,
  targetNodeId: string,
  expectedType?: VariableValueType,
): VariableCandidate[] {
  const candidates: VariableCandidate[] = [];
  for (const sourceNode of analysis.definition.nodes) {
    if (!isKnownNode(sourceNode)) continue;
    const definition = getNodeDefinition(sourceNode.type);
    if (!definition) continue;
    const config =
      typeof sourceNode.config === 'object' &&
      sourceNode.config !== null &&
      !Array.isArray(sourceNode.config)
        ? sourceNode.config
        : null;
    const configuredName = config && typeof config.name === 'string' ? config.name : '';
    const sourceNodeName = configuredName.trim() || definition.title;
    for (const port of definition.outputs) {
      const rootType = schemaForNodeOutput(analysis, sourceNode, port.id);
      const scope = getVariableScopeStatus(analysis, sourceNode.id, targetNodeId, port.id);
      for (const path of candidatePaths(rootType)) {
        const reference = { nodeId: sourceNode.id, outputPort: port.id, path };
        let formatted: string | null = null;
        let formatError: 'unsafe_path' | null = null;
        try {
          formatted = formatVariableReference(reference);
        } catch {
          formatError = 'unsafe_path';
        }
        const resolved = getPathType(rootType, path);
        let status: VariableCandidate['status'];
        let valueType: VariableValueType;
        let reason: string;
        if ('issue' in resolved) {
          status = resolved.issue;
          valueType = { kind: 'unknown' };
          reason = resolved.message;
        } else if (scope.status !== 'available') {
          status = scope.status;
          valueType = resolved.type;
          reason = scope.message;
        } else if (resolved.type.kind === 'unknown') {
          status = 'unknown_type';
          valueType = resolved.type;
          reason = '该字段的静态输出类型未知，不能确认是否与目标字段兼容。';
        } else if (expectedType) {
          const compatibility = isVariableTypeCompatible(resolved.type, expectedType);
          if (compatibility === 'unknown') {
            status = 'unknown_type';
            valueType = resolved.type;
            reason = '上游类型未知，不能假定它与当前字段兼容。';
          } else if (compatibility === 'incompatible') {
            status = 'type_mismatch';
            valueType = resolved.type;
            reason =
              resolved.type.optional && !expectedType.optional
                ? '该输出字段或数组元素是可选的，当前字段要求确定存在的值。'
                : `上游类型 ${resolved.type.kind} 与当前字段要求的 ${expectedType.kind} 不兼容。`;
          } else {
            status = 'available';
            valueType = resolved.type;
            reason = '合法上游变量。';
          }
        } else {
          status = 'available';
          valueType = resolved.type;
          reason = '合法上游变量。';
        }
        candidates.push({
          reference,
          formatted,
          sourceNodeId: sourceNode.id,
          sourceNodeName,
          sourceNodeType: sourceNode.type,
          outputPort: port.id,
          pathLabel: `${port.id}${pathLabel(path)}`,
          valueType,
          status: formatError ?? status,
          reason: formatError ? '该字段名不符合安全变量语法，不能插入。' : reason,
        });
      }
    }
  }
  return candidates;
}

export function getVariableType(
  analysis: VariableAnalysis,
  reference: VariableReference,
): VariableValueType | null {
  const node = analysis.nodesById.get(reference.nodeId);
  if (!node || !isKnownNode(node)) return null;
  const definition = getNodeDefinition(node.type);
  if (!definition?.outputs.some((port) => port.id === reference.outputPort)) return null;
  const result = getPathType(
    schemaForNodeOutput(analysis, node, reference.outputPort),
    reference.path,
  );
  return 'type' in result ? result.type : null;
}
