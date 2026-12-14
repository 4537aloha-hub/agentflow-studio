import type { Connection } from '@xyflow/vue';
import { createDefaultNodeConfig, getNodeDefinition } from '@agentflow/node-contracts';
import type { JsonValue } from '@agentflow/shared-types';
import { createEmptyWorkflowLayout, validateWorkflowDraftLayout } from '@agentflow/workflow-schema';
import type {
  WorkflowDefinition,
  WorkflowDraftLayout,
  WorkflowEdge,
  WorkflowNodeInstance,
} from '@agentflow/workflow-schema';
import { wouldCreateCycle } from '@agentflow/workflow-core';
import type { WorkflowGraphIndex } from '@agentflow/workflow-core';
import { UNKNOWN_CANVAS_NODE_TYPE } from '../types';
import type {
  CanvasNodeData,
  CanvasViewport,
  EditorEdge,
  EditorNode,
  NodePortDefinition,
  PaletteNodeType,
} from '../types';

const DEFAULT_INPUT_HANDLE = 'input';
const DEFAULT_OUTPUT_HANDLE = 'output';

export interface WorkflowCanvasSnapshot {
  nodes: EditorNode[];
  edges: EditorEdge[];
  /** Contract edges omitted from the visual canvas; preserved for diagnostics and repair. */
  unmappedEdges: WorkflowEdge[];
  viewport: CanvasViewport;
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fallbackPort(id: string, direction: 'input' | 'output'): NodePortDefinition {
  return {
    id,
    label: id === DEFAULT_INPUT_HANDLE ? '输入' : id === DEFAULT_OUTPUT_HANDLE ? '输出' : id,
    direction,
    allowMultiple: true,
  };
}

function inferredPorts(ids: string[], direction: 'input' | 'output'): NodePortDefinition[] {
  const fallbackId = direction === 'input' ? DEFAULT_INPUT_HANDLE : DEFAULT_OUTPUT_HANDLE;
  const uniqueIds = [fallbackId, ...new Set(ids.filter((id) => id && id !== fallbackId))];
  return uniqueIds.map((id) => fallbackPort(id, direction));
}

function nodeName(node: WorkflowNodeInstance, defaultName: string): string {
  if (isRecord(node.config) && typeof node.config.name === 'string' && node.config.name.trim()) {
    return node.config.name;
  }
  return defaultName;
}

function nodeSummary(node: WorkflowNodeInstance, defaultSummary: string): string {
  if (
    isRecord(node.config) &&
    typeof node.config.summary === 'string' &&
    node.config.summary.trim()
  ) {
    return node.config.summary;
  }
  return defaultSummary;
}

function resolveCanvasNodeDefinition(node: WorkflowNodeInstance) {
  const definition = getNodeDefinition(node.type);
  return definition?.version === node.definitionVersion ? definition : null;
}

function fallbackPosition(index: number): { x: number; y: number } {
  return { x: 100 + (index % 3) * 280, y: 80 + Math.floor(index / 3) * 170 };
}

export function workflowDefinitionToCanvas(
  definition: WorkflowDefinition,
  layoutValue: unknown,
): WorkflowCanvasSnapshot {
  const warnings: string[] = [];
  const validLayout = validateWorkflowDraftLayout(layoutValue);
  const layout = validLayout ? layoutValue : createEmptyWorkflowLayout();
  if (!validLayout) warnings.push('布局数据无效，已使用默认节点位置和视口。');
  const missingPositionCount = definition.nodes.filter((node) => !layout.positions[node.id]).length;
  if (validLayout && missingPositionCount > 0) {
    warnings.push(`${missingPositionCount} 个节点缺少保存位置，已使用默认网格位置。`);
  }

  const nodeIds = new Set(definition.nodes.map((node) => node.id));
  const candidateEdges: WorkflowEdge[] = [];
  const seenEdgeIds = new Set<string>();
  const seenConnections = new Set<string>();
  for (const edge of definition.edges) {
    const connectionKey = `${edge.source}\u0000${edge.sourcePort}\u0000${edge.target}\u0000${edge.targetPort}`;
    if (
      !edge.id ||
      !edge.sourcePort ||
      !edge.targetPort ||
      !nodeIds.has(edge.source) ||
      !nodeIds.has(edge.target) ||
      edge.source === edge.target ||
      seenEdgeIds.has(edge.id) ||
      seenConnections.has(connectionKey)
    ) {
      warnings.push(`未在画布渲染无效连线（原数据已保留）：${edge.id || '缺少 ID'}`);
      continue;
    }
    seenEdgeIds.add(edge.id);
    seenConnections.add(connectionKey);
    candidateEdges.push(edge);
  }

  const nodeDefinitions = new Map(
    definition.nodes.map((node) => [node.id, resolveCanvasNodeDefinition(node)]),
  );
  const validEdges = candidateEdges.filter((edge) => {
    const sourceDefinition = nodeDefinitions.get(edge.source);
    const targetDefinition = nodeDefinitions.get(edge.target);
    const validSourcePort =
      !sourceDefinition || sourceDefinition.outputs.some((port) => port.id === edge.sourcePort);
    const validTargetPort =
      !targetDefinition || targetDefinition.inputs.some((port) => port.id === edge.targetPort);
    if (!validSourcePort || !validTargetPort) {
      warnings.push(`未在画布渲染端口无效连线（原数据已保留）：${edge.id}`);
      return false;
    }
    return true;
  });

  const incomingPortIds = new Map<string, string[]>();
  const outgoingPortIds = new Map<string, string[]>();
  for (const edge of validEdges) {
    incomingPortIds.set(edge.target, [
      ...(incomingPortIds.get(edge.target) ?? []),
      edge.targetPort,
    ]);
    outgoingPortIds.set(edge.source, [
      ...(outgoingPortIds.get(edge.source) ?? []),
      edge.sourcePort,
    ]);
  }

  const nodes = definition.nodes.map((contractNode, index): EditorNode => {
    const savedPosition = layout.positions[contractNode.id];
    const position = savedPosition ?? fallbackPosition(index);
    const config = structuredClone(contractNode.config);
    const nodeDefinition = nodeDefinitions.get(contractNode.id) ?? null;
    const defaultName = nodeDefinition?.defaultName ?? contractNode.type;
    const defaultSummary =
      nodeDefinition?.defaultSummary ?? '未知节点类型，原始定义将按当前数据保留。';
    const knownInputPorts = nodeDefinition?.inputs.map((port) => ({ ...port }));
    const knownOutputPorts = nodeDefinition?.outputs.map((port) => ({ ...port }));
    const data: CanvasNodeData = {
      contractNode: structuredClone(contractNode),
      config,
      name: nodeName(contractNode, defaultName),
      summary: nodeSummary(contractNode, defaultSummary),
      nodeDefinition,
      unknownType: nodeDefinition === null,
      inputPorts:
        knownInputPorts ?? inferredPorts(incomingPortIds.get(contractNode.id) ?? [], 'input'),
      outputPorts:
        knownOutputPorts ?? inferredPorts(outgoingPortIds.get(contractNode.id) ?? [], 'output'),
    };
    return {
      id: contractNode.id,
      type: nodeDefinition ? contractNode.type : UNKNOWN_CANVAS_NODE_TYPE,
      position,
      data,
    };
  });

  const edges: EditorEdge[] = validEdges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    sourceHandle: edge.sourcePort,
    target: edge.target,
    targetHandle: edge.targetPort,
    type: 'smoothstep',
  }));
  const mappedEdgeIds = new Set(edges.map((edge) => edge.id));
  const unmappedEdges = definition.edges.filter((edge) => !mappedEdgeIds.has(edge.id));

  return {
    nodes,
    edges,
    unmappedEdges: structuredClone(unmappedEdges),
    viewport: { ...layout.viewport },
    warnings,
  };
}

export function canvasToWorkflowDefinition(
  source: WorkflowDefinition,
  nodes: EditorNode[],
  edges: EditorEdge[],
): WorkflowDefinition {
  const nodeIds = new Set(nodes.map((node) => node.id));
  return {
    ...source,
    nodes: nodes.map((node) => ({
      ...node.data.contractNode,
      config: structuredClone(node.data.config),
    })),
    edges: edges
      .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
      .map((edge) => ({
        id: edge.id,
        source: edge.source,
        sourcePort: edge.sourceHandle ?? DEFAULT_OUTPUT_HANDLE,
        target: edge.target,
        targetPort: edge.targetHandle ?? DEFAULT_INPUT_HANDLE,
      })),
  };
}

export function canvasToWorkflowLayout(
  nodes: EditorNode[],
  viewport: CanvasViewport,
): WorkflowDraftLayout {
  return {
    layoutVersion: 1,
    positions: Object.fromEntries(nodes.map((node) => [node.id, { ...node.position }])),
    viewport: { ...viewport },
  };
}

export function createCanvasNode(
  type: PaletteNodeType | string,
  position: { x: number; y: number },
  id: string,
): EditorNode {
  const nodeDefinition = getNodeDefinition(type) ?? null;
  const title = nodeDefinition?.defaultName ?? type;
  const config = createDefaultNodeConfig(type) ?? { name: title };
  const contractNode: WorkflowNodeInstance = {
    id,
    type: nodeDefinition ? type : UNKNOWN_CANVAS_NODE_TYPE,
    definitionVersion: nodeDefinition?.version ?? 1,
    config,
  };
  return {
    id,
    type,
    position: { ...position },
    data: {
      contractNode,
      config: structuredClone(config),
      name: title,
      summary: nodeDefinition?.defaultSummary ?? '未知节点类型，原始定义将按当前数据保留。',
      nodeDefinition,
      unknownType: nodeDefinition === null,
      inputPorts: nodeDefinition?.inputs.map((port) => ({ ...port })) ?? [
        fallbackPort(DEFAULT_INPUT_HANDLE, 'input'),
      ],
      outputPorts: nodeDefinition?.outputs.map((port) => ({ ...port })) ?? [
        fallbackPort(DEFAULT_OUTPUT_HANDLE, 'output'),
      ],
    },
  };
}

export function isValidCanvasConnection(
  connection: {
    source?: string | null;
    sourceHandle?: string | null;
    target?: string | null;
    targetHandle?: string | null;
    id?: string;
  },
  nodes: EditorNode[],
  edges: EditorEdge[],
  ignoreEdgeId?: string,
): boolean {
  const { source, sourceHandle, target, targetHandle } = connection;
  if (!source || !target || !sourceHandle || !targetHandle || source === target) return false;
  const sourceNode = nodes.find((node) => node.id === source);
  const targetNode = nodes.find((node) => node.id === target);
  if (
    !sourceNode ||
    !targetNode ||
    !sourceNode.data.outputPorts.some((port) => port.id === sourceHandle) ||
    !targetNode.data.inputPorts.some((port) => port.id === targetHandle)
  )
    return false;
  return !edges.some(
    (edge) =>
      edge.id !== ignoreEdgeId &&
      edge.source === source &&
      edge.sourceHandle === sourceHandle &&
      edge.target === target &&
      edge.targetHandle === targetHandle,
  );
}

export function isValidCanvasGraphConnection(
  connection: {
    source?: string | null;
    sourceHandle?: string | null;
    target?: string | null;
    targetHandle?: string | null;
    id?: string;
  },
  nodes: EditorNode[],
  edges: EditorEdge[],
  graph: WorkflowGraphIndex,
  ignoreEdgeId?: string,
): boolean {
  return (
    isValidCanvasConnection(connection, nodes, edges, ignoreEdgeId) &&
    typeof connection.source === 'string' &&
    typeof connection.target === 'string' &&
    !wouldCreateCycle(graph, connection.source, connection.target)
  );
}

export function createCanvasEdge(connection: Connection, id: string): EditorEdge | null {
  if (!connection.source || !connection.target) return null;
  return {
    id,
    source: connection.source,
    sourceHandle: connection.sourceHandle ?? DEFAULT_OUTPUT_HANDLE,
    target: connection.target,
    targetHandle: connection.targetHandle ?? DEFAULT_INPUT_HANDLE,
    type: 'smoothstep',
  };
}

export function removeCanvasNode(
  nodes: EditorNode[],
  edges: EditorEdge[],
  nodeId: string,
): { nodes: EditorNode[]; edges: EditorEdge[] } {
  return {
    nodes: nodes.filter((node) => node.id !== nodeId),
    edges: edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
  };
}

export function updateCanvasNodeConfig(
  nodes: EditorNode[],
  nodeId: string,
  configValue: JsonValue,
): EditorNode[] {
  if (!isRecord(configValue)) return nodes;
  const config = structuredClone(configValue) as JsonValue;
  return nodes.map((node) => {
    if (node.id !== nodeId) return node;
    const nextConfig = config as Record<string, JsonValue>;
    const contractNode = { ...node.data.contractNode, config: structuredClone(config) };
    return {
      ...node,
      data: {
        ...node.data,
        contractNode,
        config: structuredClone(config),
        name:
          typeof nextConfig.name === 'string' && nextConfig.name.trim()
            ? nextConfig.name
            : node.data.name,
        summary: typeof nextConfig.summary === 'string' ? nextConfig.summary : node.data.summary,
      },
    };
  });
}

export function renameCanvasNode(nodes: EditorNode[], nodeId: string, name: string): EditorNode[] {
  const normalizedName = name.trim();
  return nodes.map((node) => {
    if (node.id !== nodeId || !isRecord(node.data.config)) return node;
    const config = { ...node.data.config, name: normalizedName };
    const contractNode = { ...node.data.contractNode, config: structuredClone(config) };
    return {
      ...node,
      data: { ...node.data, contractNode, config, name: normalizedName },
    };
  });
}

export function mapScreenPointToFlowPoint(
  screenPoint: { x: number; y: number },
  screenToFlowPosition: (point: { x: number; y: number }) => { x: number; y: number },
): { x: number; y: number } {
  return screenToFlowPosition(screenPoint);
}

export function createStableNodeId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
