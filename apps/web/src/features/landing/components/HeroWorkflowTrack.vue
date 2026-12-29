<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import { NODE_THEME_MAP } from '@/features/workflow-editor/theme/NODE_THEME_MAP';
import type { NodeSemanticKind } from '@/features/workflow-editor/theme/NODE_THEME_MAP';

interface TrackNode {
  id: string;
  label: string;
  kind: NodeSemanticKind;
  icon: AppIconName;
  statusLine: string;
  latencyMs: number;
}

const nodes: readonly TrackNode[] = [
  {
    id: 'trigger',
    label: '触发器',
    kind: 'start',
    icon: 'start',
    statusLine: '接收用户输入并校验结构化字段',
    latencyMs: 42,
  },
  {
    id: 'knowledge',
    label: '知识库检索',
    kind: 'knowledge',
    icon: 'knowledge',
    statusLine: '召回 3 段高相关产品文档切片',
    latencyMs: 218,
  },
  {
    id: 'model',
    label: '模型节点',
    kind: 'llm',
    icon: 'sparkles',
    statusLine: '基于上下文生成结构化回答与工具参数',
    latencyMs: 690,
  },
  {
    id: 'tool',
    label: '受控工具',
    kind: 'http',
    icon: 'shield',
    statusLine: '通过白名单与审批策略安全完成外部调用',
    latencyMs: 190,
  },
];

function nodeThemeVars(kind: NodeSemanticKind) {
  const spec = NODE_THEME_MAP[kind];
  return {
    '--track-band': spec.tapeColor,
    '--track-accent': spec.color,
    '--track-soft-bg': spec.softBg,
  };
}

const selectedId = ref<string>('trigger');
const isRunning = ref(false);
const activeRunIndex = ref<number>(-1);
const completedMs = ref<number | null>(null);
const timers: number[] = [];

const selectedNode = computed(
  () => nodes.find((node) => node.id === selectedId.value) ?? nodes[0]!,
);

function clearTimers() {
  while (timers.length) {
    window.clearTimeout(timers.pop());
  }
}

function selectNode(id: string) {
  selectedId.value = id;
}

function runTrack() {
  if (isRunning.value) return;
  clearTimers();
  isRunning.value = true;
  completedMs.value = null;
  activeRunIndex.value = 0;
  selectedId.value = nodes[0]!.id;

  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const stepDelay = reduced ? 60 : 320;

  nodes.forEach((node, index) => {
    const t = window.setTimeout(() => {
      activeRunIndex.value = index;
      selectedId.value = node.id;
    }, index * stepDelay);
    timers.push(t);
  });

  const finishTimer = window.setTimeout(
    () => {
      isRunning.value = false;
      activeRunIndex.value = nodes.length;
      completedMs.value = nodes.reduce((sum, item) => sum + item.latencyMs, 0);
    },
    nodes.length * stepDelay + 120,
  );
  timers.push(finishTimer);
}

onUnmounted(clearTimers);
</script>

<template>
  <div id="workflow" class="hero-track">
    <div class="hero-track__canvas" role="group" aria-label="工作流执行轨迹演示">
      <svg
        class="hero-track__svg"
        viewBox="0 0 960 80"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          v-for="seg in 3"
          :key="seg"
          :d="
            seg === 1
              ? 'M 140 40 C 205 40, 225 40, 290 40'
              : seg === 2
                ? 'M 410 40 C 475 40, 495 40, 560 40'
                : 'M 680 40 C 745 40, 765 40, 830 40'
          "
          class="hero-track__edge"
          :class="{
            'hero-track__edge--active': activeRunIndex >= seg,
            'hero-track__edge--flowing': isRunning && activeRunIndex === seg - 1,
          }"
        />
      </svg>

      <div class="hero-track__nodes">
        <div
          v-for="(node, idx) in nodes"
          :key="node.id"
          class="track-node-wrap torn-card-wrap"
          :class="{
            'track-node-wrap--selected': selectedId === node.id,
            'track-node-wrap--running': isRunning && activeRunIndex === idx,
            'track-node-wrap--done': activeRunIndex > idx,
          }"
          :style="nodeThemeVars(node.kind)"
        >
          <span
            v-if="idx > 0"
            class="track-node__port track-node__port--in"
            aria-hidden="true"
          />
          <button
            type="button"
            class="track-node torn-node-surface"
            @click="selectNode(node.id)"
          >
            <span class="track-node__band" aria-hidden="true" />
            <span class="track-node__icon" aria-hidden="true">
              <AppIcon :name="node.icon" :size="15" />
            </span>
            <span class="track-node__label">{{ node.label }}</span>
          </button>
          <span
            v-if="idx < nodes.length - 1"
            class="track-node__port track-node__port--out"
            aria-hidden="true"
          />
        </div>
      </div>
    </div>

    <div class="hero-track__bar">
      <p class="hero-track__status" aria-live="polite">
        <span class="hero-track__status-name">{{ selectedNode.label }}</span>
        <span class="hero-track__status-text">{{ selectedNode.statusLine }}</span>
      </p>

      <div class="hero-track__controls">
        <span v-if="completedMs !== null" class="hero-track__latency mono">
          完成耗时 {{ (completedMs / 1000).toFixed(2) }}s
        </span>
        <span class="torn-btn-wrap">
          <button
            type="button"
            class="hero-track__run-btn torn-btn"
            :disabled="isRunning"
            @click="runTrack"
          >
            <AppIcon :name="isRunning ? 'loader' : 'play'" :size="13" />
            <span>{{ isRunning ? '运行中' : '运行轨迹' }}</span>
          </button>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero-track {
  width: 100%;
  margin-top: 56px;
}

.hero-track__canvas {
  position: relative;
  padding: 20px 0;
}

.hero-track__svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.hero-track__edge {
  fill: none;
  stroke: rgba(35, 33, 30, 0.35);
  stroke-width: 1.75;
  stroke-dasharray: 5 4;
  stroke-linecap: round;
  transition: stroke 180ms ease;
}

.hero-track__edge--active {
  stroke: #3d7a68;
  stroke-width: 2;
  stroke-dasharray: none;
}

.hero-track__edge--flowing {
  stroke: #23211e;
  stroke-width: 2;
  animation: edgeDash 650ms linear infinite;
}

@keyframes edgeDash {
  to {
    stroke-dashoffset: -18;
  }
}

.hero-track__nodes {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 28px;
  align-items: center;
}

.track-node-wrap {
  position: relative;
  filter: var(--paper-drop-md);
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 180ms ease;
}

.track-node-wrap:hover {
  transform: translateY(-2px) rotate(-0.3deg);
  filter: var(--paper-drop-hover);
}

.track-node-wrap--selected,
.track-node-wrap--running {
  filter: var(--paper-drop-active);
}

.track-node {
  position: relative;
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 58px;
  padding: 6px 16px 0;
  color: var(--paper-ink, #23211e);
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}

.track-node__band {
  position: absolute !important;
  top: 0;
  left: 0;
  width: 100%;
  height: 6px;
  background: var(--track-band, #5668a3);
  pointer-events: none;
  z-index: 2;
}

.track-node__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  clip-path: var(--clip-torn-btn);
  background: var(--track-soft-bg, #eaeef7);
  color: var(--track-accent, #46568c);
  flex-shrink: 0;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.track-node-wrap--done .track-node__icon {
  background: var(--track-accent, #3d7a68);
  color: #faf8f3;
}

.track-node__label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-node__port {
  position: absolute;
  top: 50%;
  z-index: 10;
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border-radius: 999px;
  background: #faf8f3;
  border: 2px solid var(--track-accent, #46568c);
  box-shadow: 0 1px 3px rgba(35, 33, 30, 0.16);
  pointer-events: none;
}

.track-node__port--in {
  left: 0;
  transform: translate(-50%, -50%);
}

.track-node__port--out {
  right: 0;
  transform: translate(50%, -50%);
}

.hero-track__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 20px;
  padding-top: 14px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.hero-track__status {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  font-size: 13px;
}

.hero-track__status-name {
  font-weight: 600;
  color: var(--paper-ink, #23211e);
  flex-shrink: 0;
}

.hero-track__status-text {
  color: var(--paper-ink-muted, #6c665d);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hero-track__controls {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.hero-track__latency {
  font-size: 12px;
  color: var(--paper-ink-secondary, #4a4640);
}

.hero-track__run-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.hero-track__run-btn:hover:not(:disabled) {
  background: var(--paper-sheet-bright, #fcfaf6);
}

.hero-track__run-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

@media (max-width: 820px) {
  .hero-track__svg {
    display: none;
  }

  .hero-track__nodes {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  .track-node__port {
    display: none;
  }

  .hero-track__bar {
    flex-direction: column;
    align-items: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .hero-track__edge--flowing {
    animation: none;
  }

  .track-node {
    transition: none;
  }
}
</style>
