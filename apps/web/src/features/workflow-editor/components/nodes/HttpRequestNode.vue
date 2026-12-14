<script setup lang="ts">
import { getNodeDefinition, HTTP_REQUEST_NODE_TYPE } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(HTTP_REQUEST_NODE_TYPE)!;
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body><span class="workflow-node__detail">GET · URL 待配置</span></template>
  </BaseNode>
</template>
