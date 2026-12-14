<script setup lang="ts">
import { computed, inject, nextTick, watch } from 'vue';
import { Handle, Position, useVueFlow } from '@xyflow/vue';
import type { NodeDefinition, NodeIconKey } from '@agentflow/node-contracts';
import type { CanvasNodeData, EditorEdge, EditorNode } from '../../canvas/types';
import { runOverlayKey } from '@/features/workflow-runs/run-overlay';
import { nodeStatusLabels } from '@/features/workflow-runs/run-state';

const props = defineProps<{
  id: string;
  data: CanvasNodeData;
  selected: boolean;
  definition?: NodeDefinition;
}>();

const iconLabels: Record<NodeIconKey, string> = {
  start: 'S',
  end: 'E',
  llm: 'AI',
  condition: 'IF',
  http: 'HTTP',
  template: 'T',
  knowledge: 'KB',
  agent: 'AG',
  legacy: 'N',
};
const iconLabel = computed(() => (props.definition ? iconLabels[props.definition.icon] : '?'));
const inputs = computed(() => props.data.inputPorts);
const outputs = computed(() => props.data.outputPorts);
const { updateNodeInternals } = useVueFlow<EditorNode, EditorEdge>();
const overlay = inject(runOverlayKey, undefined);
const runStatus = computed(() => overlay?.value?.nodes.get(props.id));

watch(
  () =>
    JSON.stringify([
      props.id,
      inputs.value.map((port) => port.id),
      outputs.value.map((port) => port.id),
    ]),
  () => {
    void nextTick(() => updateNodeInternals(props.id));
  },
);

function offset(index: number, count: number): string {
  return `${((index + 1) / (count + 1)) * 100}%`;
}
</script>

<template>
  <article
    class="workflow-node"
    :class="{
      'workflow-node--selected': selected,
      'workflow-node--unknown': data.unknownType,
    }"
    :data-tone="definition?.tone ?? 'neutral'"
    :aria-label="`${data.name}，${data.contractNode.type}`"
  >
    <Handle
      v-for="(port, index) in inputs"
      :id="port.id"
      :key="`input-${port.id}`"
      class="workflow-node__handle workflow-node__handle--input"
      type="target"
      :position="Position.Left"
      :style="{ top: offset(index, inputs.length) }"
      :title="`输入：${port.label}（${port.id}）`"
      :aria-label="`输入端口 ${port.label}`"
    />
    <Handle
      v-for="(port, index) in outputs"
      :id="port.id"
      :key="`output-${port.id}`"
      class="workflow-node__handle workflow-node__handle--output"
      type="source"
      :position="Position.Right"
      :style="{ top: offset(index, outputs.length) }"
      :title="`输出：${port.label}（${port.id}）`"
      :aria-label="`输出端口 ${port.label}`"
    />

    <div class="workflow-node__heading">
      <span class="workflow-node__mark" aria-hidden="true">{{ iconLabel }}</span>
      <span class="workflow-node__name">{{ data.name }}</span>
    </div>
    <p class="workflow-node__summary">{{ data.summary }}</p>
    <div v-if="$slots.body" class="workflow-node__body">
      <slot name="body" />
    </div>
    <div class="workflow-node__meta">
      <span>{{ data.contractNode.type }}</span>
      <span v-if="runStatus" class="workflow-node__run-status" :data-status="runStatus"
        >运行：{{ nodeStatusLabels[runStatus] }}</span
      >
      <span v-else-if="data.unknownType" class="workflow-node__unknown">未知类型</span>
      <span v-else class="workflow-node__mode">仅编辑 · 未执行</span>
    </div>
  </article>
</template>
