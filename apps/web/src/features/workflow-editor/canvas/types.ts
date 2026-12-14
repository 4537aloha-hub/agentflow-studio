import type { Edge, Node } from '@xyflow/vue';
import type { JsonValue } from '@agentflow/shared-types';
import type {
  BuiltInNodeType,
  NodeDefinition,
  NodePortDefinition,
} from '@agentflow/node-contracts';
import type { WorkflowNodeInstance } from '@agentflow/workflow-schema';

export const UNKNOWN_CANVAS_NODE_TYPE = 'unknown';
export {
  AGENT_NODE_TYPE,
  BUILT_IN_NODE_TYPES,
  CONDITION_NODE_TYPE,
  END_NODE_TYPE,
  HTTP_REQUEST_NODE_TYPE,
  KNOWLEDGE_RETRIEVAL_NODE_TYPE,
  LEGACY_PLACEHOLDER_NODE_TYPE as PLACEHOLDER_NODE_TYPE,
  LLM_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
} from '@agentflow/node-contracts';
export type {
  BuiltInNodeType,
  NodeDefinition,
  NodePortDefinition,
} from '@agentflow/node-contracts';

export interface CanvasNodeData extends Record<string, unknown> {
  contractNode: WorkflowNodeInstance;
  config: JsonValue;
  name: string;
  summary: string;
  nodeDefinition: NodeDefinition | null;
  unknownType: boolean;
  inputPorts: NodePortDefinition[];
  outputPorts: NodePortDefinition[];
}

export type EditorNode = Node<CanvasNodeData, string>;
export type EditorEdge = Edge<Record<string, unknown>>;

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export type PaletteNodeType = BuiltInNodeType;
