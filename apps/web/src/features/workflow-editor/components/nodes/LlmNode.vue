<script setup lang="ts">
import { computed } from 'vue';
import { getNodeDefinition, LLM_NODE_TYPE } from '@agentflow/node-contracts';
import type { NodeProps } from '@xyflow/vue';
import type { EditorNode } from '../../canvas/types';
import BaseNode from './BaseNode.vue';

const props = defineProps<NodeProps<EditorNode>>();
const definition = getNodeDefinition(LLM_NODE_TYPE)!;

const summaryText = computed(() => {
  const cfg =
    typeof props.data.config === 'object' &&
    props.data.config !== null &&
    !Array.isArray(props.data.config)
      ? props.data.config
      : {};
  const profileId =
    typeof cfg.modelProfileId === 'string' && cfg.modelProfileId.trim()
      ? cfg.modelProfileId.trim()
      : 'default';
  const modelLabel = profileId === 'default' ? '默认模型' : profileId;
  const temp = typeof cfg.temperature === 'number' ? cfg.temperature : 0.7;
  return `${modelLabel} · T=${temp}`;
});
</script>

<template>
  <BaseNode :id="props.id" :data="props.data" :selected="props.selected" :definition="definition">
    <template #body
      ><span class="workflow-node__detail">{{ summaryText }}</span></template
    >
  </BaseNode>
</template>
