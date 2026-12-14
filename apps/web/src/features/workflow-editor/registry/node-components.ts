import { markRaw, type Component } from 'vue';
import {
  AGENT_NODE_TYPE,
  CONDITION_NODE_TYPE,
  END_NODE_TYPE,
  HTTP_REQUEST_NODE_TYPE,
  KNOWLEDGE_RETRIEVAL_NODE_TYPE,
  LEGACY_PLACEHOLDER_NODE_TYPE,
  LLM_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
  type BuiltInNodeType,
} from '@agentflow/node-contracts';
import { UNKNOWN_CANVAS_NODE_TYPE } from '../canvas/types';
import AgentNode from '../components/nodes/AgentNode.vue';
import ConditionNode from '../components/nodes/ConditionNode.vue';
import EndNode from '../components/nodes/EndNode.vue';
import HttpRequestNode from '../components/nodes/HttpRequestNode.vue';
import KnowledgeRetrievalNode from '../components/nodes/KnowledgeRetrievalNode.vue';
import LegacyPlaceholderNode from '../components/nodes/LegacyPlaceholderNode.vue';
import LlmNode from '../components/nodes/LlmNode.vue';
import StartNode from '../components/nodes/StartNode.vue';
import TemplateNode from '../components/nodes/TemplateNode.vue';
import UnknownNode from '../components/nodes/UnknownNode.vue';

export const workflowNodeComponents: Record<
  BuiltInNodeType | typeof LEGACY_PLACEHOLDER_NODE_TYPE | typeof UNKNOWN_CANVAS_NODE_TYPE,
  Component
> = {
  [START_NODE_TYPE]: markRaw(StartNode),
  [END_NODE_TYPE]: markRaw(EndNode),
  [LLM_NODE_TYPE]: markRaw(LlmNode),
  [CONDITION_NODE_TYPE]: markRaw(ConditionNode),
  [HTTP_REQUEST_NODE_TYPE]: markRaw(HttpRequestNode),
  [TEMPLATE_NODE_TYPE]: markRaw(TemplateNode),
  [KNOWLEDGE_RETRIEVAL_NODE_TYPE]: markRaw(KnowledgeRetrievalNode),
  [AGENT_NODE_TYPE]: markRaw(AgentNode),
  [LEGACY_PLACEHOLDER_NODE_TYPE]: markRaw(LegacyPlaceholderNode),
  [UNKNOWN_CANVAS_NODE_TYPE]: markRaw(UnknownNode),
};

export function resolveWorkflowNodeComponent(type: string): Component {
  return workflowNodeComponents[type as keyof typeof workflowNodeComponents] ?? UnknownNode;
}
