<script setup lang="ts">
import { getNodeDefinition, KNOWLEDGE_RETRIEVAL_NODE_TYPE } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(KNOWLEDGE_RETRIEVAL_NODE_TYPE)!;
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body><span class="workflow-node__detail">知识库引用待接入</span></template>
  </BaseNode>
</template>
