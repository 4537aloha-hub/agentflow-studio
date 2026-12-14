<script setup lang="ts">
import { END_NODE_TYPE, getNodeDefinition } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(END_NODE_TYPE)!;
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body><span class="workflow-node__detail">输出工作流结果</span></template>
  </BaseNode>
</template>
