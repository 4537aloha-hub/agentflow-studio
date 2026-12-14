<script setup lang="ts">
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected">
    <template #body><span class="workflow-node__detail">原始节点数据会保留</span></template>
  </BaseNode>
</template>
