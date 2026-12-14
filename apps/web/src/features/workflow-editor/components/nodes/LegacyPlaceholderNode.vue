<script setup lang="ts">
import { getNodeDefinition, LEGACY_PLACEHOLDER_NODE_TYPE } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(LEGACY_PLACEHOLDER_NODE_TYPE)!;
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body><span class="workflow-node__detail">旧版节点兼容显示</span></template>
  </BaseNode>
</template>
