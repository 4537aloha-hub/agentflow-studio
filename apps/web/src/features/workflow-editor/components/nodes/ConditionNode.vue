<script setup lang="ts">
import { CONDITION_NODE_TYPE, getNodeDefinition } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(CONDITION_NODE_TYPE)!;
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body>
      <div class="workflow-node__branches" aria-label="条件出口">
        <span>True</span>
        <span>False</span>
      </div>
    </template>
  </BaseNode>
</template>
