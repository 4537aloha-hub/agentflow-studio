<script setup lang="ts">
import { AGENT_NODE_TYPE, getNodeDefinition } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(AGENT_NODE_TYPE)!;
const toolSummary = () => {
  const config = props.data.config;
  const tools =
    config && typeof config === 'object' && !Array.isArray(config) && 'toolIds' in config
      ? config.toolIds
      : undefined;
  return Array.isArray(tools) && tools.length ? `${tools.length} 个已授权工具` : '尚未选择工具';
};
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body
      ><span class="workflow-node__detail">{{ toolSummary() }}</span></template
    >
  </BaseNode>
</template>
