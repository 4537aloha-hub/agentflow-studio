<script setup lang="ts">
import { computed, inject, nextTick, watch } from 'vue';
import { Handle, Position, useVueFlow } from '@xyflow/vue';
import type { NodeDefinition } from '@agentflow/node-contracts';
import type { CanvasNodeData, EditorEdge, EditorNode } from '../../canvas/types';
import { activeEdgeHandlesKey, dryRunOverlayKey } from '../../canvas/dry-run-overlay';
import { runOverlayKey } from '@/features/workflow-runs/run-overlay';
import { getNodeTheme } from '../../theme/NODE_THEME_MAP';
import AppIcon from '@/components/ui/AppIcon.vue';

const props = defineProps<{
  id: string;
  data: CanvasNodeData;
  selected: boolean;
  definition?: NodeDefinition | undefined;
}>();

const theme = computed(() =>
  getNodeTheme(props.definition?.icon ?? props.data.contractNode.type),
);

function hexToRgbString(hex: string): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '70, 86, 140';
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

const nodeStyleVars = computed(() => ({
  '--af-node-band': theme.value.tapeColor,
  '--af-node-accent': theme.value.color,
  '--af-node-accent-rgb': hexToRgbString(theme.value.color),
  '--af-node-soft-bg': theme.value.softBg,
  '--af-node-soft-border': theme.value.softBorder,
}));

const inputs = computed(() => props.data.inputPorts);
const outputs = computed(() => props.data.outputPorts);
const { updateNodeInternals } = useVueFlow<EditorNode, EditorEdge>();
const overlay = inject(runOverlayKey, undefined);
const dryRun = inject(dryRunOverlayKey, undefined);
const activeEdgeHandles = inject(activeEdgeHandlesKey, undefined);

function isHandleEdgeActive(direction: 'input' | 'output', portId: string): boolean {
  return Boolean(activeEdgeHandles?.value?.has(`${props.id}:${direction}:${portId}`));
}

const runStatus = computed(() => overlay?.value?.nodes.get(props.id));
const isDryRunning = computed(() => Boolean(dryRun?.value?.runningNodeIds.has(props.id)));
const dryRunMs = computed(() => dryRun?.value?.completedNodes.get(props.id) ?? null);

const formattedDurationStamp = computed(() => {
  if (dryRunMs.value === null) return '';
  const ms = dryRunMs.value;
  if (ms >= 100) {
    return `✓ ${(ms / 1000).toFixed(1)}s`;
  }
  return `✓ ${Math.round(ms)}ms`;
});

const indicatorState = computed<'running' | 'succeeded' | 'failed' | 'idle'>(() => {
  if (isDryRunning.value || runStatus.value === 'running') return 'running';
  if (dryRunMs.value !== null || runStatus.value === 'succeeded') return 'succeeded';
  if (runStatus.value === 'failed') return 'failed';
  return 'idle';
});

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

function offset(index: number, count: number, direction: 'input' | 'output' = 'input'): string {
  if (direction === 'output' && count === 2 && theme.value.kind === 'condition') {
    return index === 0 ? '60%' : '83%';
  }
  return `${((index + 1) / (count + 1)) * 100}%`;
}
</script>

<template>
  <article
    class="workflow-node custom-flow-node torn-card-wrap"
    :class="{
      'workflow-node--selected': selected,
      'workflow-node--unknown': data.unknownType,
      'workflow-node--dryrun-running': indicatorState === 'running',
      'workflow-node--dryrun-done': indicatorState === 'succeeded',
      'workflow-node--run-failed': indicatorState === 'failed',
    }"
    :style="nodeStyleVars"
    :data-tone="definition?.tone ?? 'neutral'"
    :data-node-kind="theme.kind"
    :aria-label="`${data.name}，${data.contractNode.type}`"
  >
    <span
      v-if="dryRunMs !== null && !isDryRunning"
      class="workflow-node__timing-pill workflow-node__timing-pill--done paper-stamp"
    >
      {{ formattedDurationStamp }}
    </span>

    <Handle
      v-for="(port, index) in inputs"
      :id="port.id"
      :key="`input-${port.id}`"
      class="workflow-node__handle workflow-node__handle--input"
      :class="{ 'workflow-node__handle--edge-active': isHandleEdgeActive('input', port.id) }"
      type="target"
      :position="Position.Left"
      :style="{ top: offset(index, inputs.length, 'input') }"
      :title="`输入：${port.label}`"
      :aria-label="`输入端口 ${port.label}`"
    />
    <Handle
      v-for="(port, index) in outputs"
      :id="port.id"
      :key="`output-${port.id}`"
      class="workflow-node__handle workflow-node__handle--output"
      :class="{ 'workflow-node__handle--edge-active': isHandleEdgeActive('output', port.id) }"
      type="source"
      :position="Position.Right"
      :style="{ top: offset(index, outputs.length, 'output') }"
      :title="`输出：${port.label}`"
      :aria-label="`输出端口 ${port.label}`"
    />

    <div class="custom-flow-node__card torn-node-surface">
      <div class="custom-flow-node__band" aria-hidden="true" />
      <div class="custom-flow-node__inner">
        <div class="custom-flow-node__head">
          <span
            class="custom-flow-node__badge"
            :style="{
              backgroundColor: theme.softBg,
              color: theme.color,
            }"
            aria-hidden="true"
          >
            <AppIcon :name="theme.icon" :size="15" />
          </span>
          <span class="custom-flow-node__title">{{ data.name }}</span>
          <span
            class="node-led"
            :class="`node-led--${indicatorState}`"
            :title="
              indicatorState === 'running'
                ? '执行中'
                : indicatorState === 'succeeded'
                  ? '已成功'
                  : indicatorState === 'failed'
                    ? '执行失败'
                    : '就绪'
            "
            aria-hidden="true"
          />
        </div>

        <div v-if="$slots.body" class="custom-flow-node__body">
          <slot name="body" />
        </div>
      </div>
    </div>
  </article>
</template>
