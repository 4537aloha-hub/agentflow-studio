<script setup lang="ts">
import { computed } from 'vue';
import { getNodeDefinition, KNOWLEDGE_RETRIEVAL_NODE_TYPE } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(KNOWLEDGE_RETRIEVAL_NODE_TYPE)!;
const detailText = computed(() => {
  const config =
    typeof props.data.config === 'object' &&
    props.data.config !== null &&
    !Array.isArray(props.data.config)
      ? props.data.config
      : {};
  const datasetId = typeof config.knowledgeBaseId === 'string' ? config.knowledgeBaseId.trim() : '';
  const topK = typeof config.topK === 'number' ? config.topK : 5;
  if (!datasetId) return `Top ${topK} · 请选择知识库`;
  return `Top ${topK} · 知识库 ${datasetId.slice(0, 8)}…`;
});
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body
      ><span class="workflow-node__detail">{{ detailText }}</span></template
    >
  </BaseNode>
</template>
