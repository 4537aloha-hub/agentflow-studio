<script setup lang="ts">
import type { NodeDefinition } from '@agentflow/node-contracts';
import type { CanvasNodeData } from '../../canvas/types';
import CustomFlowNode from './CustomFlowNode.vue';

defineProps<{
  id: string;
  data: CanvasNodeData;
  selected: boolean;
  definition?: NodeDefinition | undefined;
}>();
</script>

<template>
  <CustomFlowNode :id="id" :data="data" :selected="selected" :definition="definition">
    <template v-if="$slots.body" #body>
      <slot name="body" />
    </template>
  </CustomFlowNode>
</template>
