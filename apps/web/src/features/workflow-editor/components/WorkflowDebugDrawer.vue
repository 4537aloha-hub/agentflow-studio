<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { JsonSchema } from '@agentflow/shared-types';
import { apiRequest } from '@/api/http';
import {
  createWorkflowRun,
  runRequestError,
  subscribeRun,
} from '@/features/workflow-runs/run-stream';
import type { RunSummary } from '@/features/workflow-runs/run-stream';
import { newRunState } from '@/features/workflow-runs/run-state';
import type { RunOverlay } from '@/features/workflow-runs/run-overlay';
import type { AgentTraceNodeRun } from '@/features/agent-workbench/agent-trace';
import SafeMarkdown from '@/features/agent-workbench/SafeMarkdown';
import AppIcon from '@/components/ui/AppIcon.vue';
import MascotAvatar from '@/components/ui/MascotAvatar.vue';

interface DebugStep {
  id: string;
  title: string;
  status: string;
  durationMs: number | null;
  inputSummary: string;
  toolNames: string[];
  outputSummary: string;
  totalTokens: number | null;
  rawPayload: {
    input: unknown;
    output: unknown;
    llmCall?: unknown;
    agentSteps?: unknown;
  };
}

interface DebugTurn {
  id: string;
  prompt: string;
  runId: string | null;
  status: string;
  answer: string;
  error: string;
  steps: DebugStep[];
  expanded: boolean;
  selectedStepId: string | null;
}

const props = defineProps<{
  open?: boolean | undefined;
  workspaceId: string;
  workflowId: string;
  draftRevision: number;
  isDirty: boolean;
  canRun: boolean;
  workflowInputs?: JsonSchema | undefined;
}>();

const emit = defineEmits<{
  close: [];
  'update:open': [value: boolean];
  overlay: [value: RunOverlay | null];
  triggerDryRun: [];
  openRunHistory: [runId: string];
}>();

const ORB_SIZE = 56;
const CARD_WIDTH = 380;
const CARD_HEIGHT = 500;
const SAFE_MARGIN = 16;
const SAFE_TOP = 76;
const DRAG_THRESHOLD_PX = 5;

const expanded = ref(Boolean(props.open));
const promptText = ref('');
const busy = ref(false);
const errorText = ref('');
const turns = ref<DebugTurn[]>([]);

const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1280);
const viewportHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 800);
const orbPos = ref({
  x: Math.max(SAFE_MARGIN, viewportWidth.value - ORB_SIZE - 24),
  y: Math.max(SAFE_TOP, viewportHeight.value - ORB_SIZE - 24),
});
const isDragging = ref(false);

let dragPointerId: number | null = null;
let dragStartPointerX = 0;
let dragStartPointerY = 0;
let dragOriginX = 0;
let dragOriginY = 0;
let dragMoved = false;
let dragTarget: 'orb' | 'card' = 'orb';
let streamController: AbortController | null = null;

watch(
  () => props.open,
  (next) => {
    if (typeof next === 'boolean' && next !== expanded.value) {
      expanded.value = next;
    }
  },
);

function setExpanded(next: boolean) {
  expanded.value = next;
  emit('update:open', next);
  if (!next) emit('close');
}

const primaryInputKey = computed(() => {
  const properties = props.workflowInputs?.properties;
  if (properties && typeof properties === 'object') {
    const keys = Object.keys(properties);
    if (keys.length) return keys[0]!;
  }
  return 'question';
});

const isRunningAny = computed(
  () => busy.value || turns.value.some((t) => ['queued', 'running'].includes(t.status)),
);

function clampOrbPos(x: number, y: number) {
  const maxX = Math.max(SAFE_MARGIN, viewportWidth.value - ORB_SIZE - SAFE_MARGIN);
  const maxY = Math.max(SAFE_TOP, viewportHeight.value - ORB_SIZE - SAFE_MARGIN);
  return {
    x: Math.min(Math.max(SAFE_MARGIN, x), maxX),
    y: Math.min(Math.max(SAFE_TOP, y), maxY),
  };
}

const effectiveCardWidth = computed(() =>
  Math.min(CARD_WIDTH, Math.max(280, viewportWidth.value - SAFE_MARGIN * 2)),
);
const effectiveCardHeight = computed(() =>
  Math.min(CARD_HEIGHT, Math.max(360, viewportHeight.value - SAFE_TOP - SAFE_MARGIN)),
);

const cardPos = computed(() => {
  const cw = effectiveCardWidth.value;
  const ch = effectiveCardHeight.value;
  // Anchor card right/bottom edges to orb when possible, clamped to viewport safe bounds.
  const desiredX = orbPos.value.x + ORB_SIZE - cw;
  const desiredY = orbPos.value.y + ORB_SIZE - ch;
  const maxX = Math.max(SAFE_MARGIN, viewportWidth.value - cw - SAFE_MARGIN);
  const maxY = Math.max(SAFE_TOP, viewportHeight.value - ch - SAFE_MARGIN);
  return {
    x: Math.min(Math.max(SAFE_MARGIN, desiredX), maxX),
    y: Math.min(Math.max(SAFE_TOP, desiredY), maxY),
  };
});

const orbStyle = computed(() => ({
  left: `${orbPos.value.x}px`,
  top: `${orbPos.value.y}px`,
}));

const cardStyle = computed(() => ({
  left: `${cardPos.value.x}px`,
  top: `${cardPos.value.y}px`,
  width: `${effectiveCardWidth.value}px`,
  height: `${effectiveCardHeight.value}px`,
}));

function startDrag(event: PointerEvent, target: 'orb' | 'card') {
  if (event.button !== 0) return;
  const targetEl = event.target as HTMLElement | null;
  if (target === 'card' && targetEl?.closest('button, input, textarea')) {
    return;
  }
  dragPointerId = event.pointerId;
  dragTarget = target;
  dragStartPointerX = event.clientX;
  dragStartPointerY = event.clientY;
  dragOriginX = orbPos.value.x;
  dragOriginY = orbPos.value.y;
  dragMoved = false;
  isDragging.value = true;
  (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  if (!isDragging.value || dragPointerId !== event.pointerId) return;
  const dx = event.clientX - dragStartPointerX;
  const dy = event.clientY - dragStartPointerY;
  if (!dragMoved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
    dragMoved = true;
  }
  if (dragMoved) {
    orbPos.value = clampOrbPos(dragOriginX + dx, dragOriginY + dy);
  }
}

function onPointerUp(event: PointerEvent) {
  if (!isDragging.value || dragPointerId !== event.pointerId) return;
  (event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId);
  const wasClick = !dragMoved && dragTarget === 'orb';
  isDragging.value = false;
  dragPointerId = null;
  if (wasClick) {
    setExpanded(true);
  }
}

function handleWindowResize() {
  viewportWidth.value = window.innerWidth;
  viewportHeight.value = window.innerHeight;
  orbPos.value = clampOrbPos(orbPos.value.x, orbPos.value.y);
}

function formatMs(ms: number | null): string {
  if (ms === null || Number.isNaN(ms)) return '—';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;
}

function extractAnswer(result: unknown): string {
  if (result === null || result === undefined) return '';
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) {
    const texts = result
      .map((entry) => {
        if (entry && typeof entry === 'object' && 'value' in entry) {
          return extractAnswer((entry as { value: unknown }).value);
        }
        return extractAnswer(entry);
      })
      .filter(Boolean);
    return texts.join('\n\n');
  }
  if (typeof result === 'object') {
    const record = result as Record<string, unknown>;
    for (const key of ['text', 'answer', 'output', 'content', 'context', 'result']) {
      if (key in record && record[key] !== null && record[key] !== undefined) {
        const extracted = extractAnswer(record[key]);
        if (extracted) return extracted;
      }
    }
    const values = Object.values(record).filter((v) => v !== null && v !== undefined);
    if (values.length === 1) {
      return extractAnswer(values[0]);
    }
  }
  return JSON.stringify(result, null, 2);
}

function truncateSummary(text: string, maxLen = 72): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen)}…` : normalized;
}

function pickReadableField(value: unknown, preferredKeys: readonly string[]): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return truncateSummary(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return '';
    return truncateSummary(
      value
        .map((item) => pickReadableField(item, preferredKeys))
        .filter(Boolean)
        .join('；'),
    );
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of preferredKeys) {
      if (key in record && record[key] !== null && record[key] !== undefined) {
        const picked = pickReadableField(record[key], preferredKeys);
        if (picked) return picked;
      }
    }
    for (const entry of Object.values(record)) {
      if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
        const picked = truncateSummary(String(entry));
        if (picked) return picked;
      }
    }
  }
  return '';
}

async function fetchRunSteps(runId: string): Promise<DebugStep[]> {
  try {
    const page = await apiRequest<{ items: AgentTraceNodeRun[] }>(
      `/workspaces/${encodeURIComponent(props.workspaceId)}/runs/${encodeURIComponent(runId)}/nodes?view=full&pageSize=50`,
    );
    return page.items.map((node) => {
      const toolNames = Array.from(
        new Set(
          (node.agentSteps ?? [])
            .filter((s) => s.kind === 'tool' && typeof s.toolName === 'string' && s.toolName.trim())
            .map((s) => s.toolName!.trim()),
        ),
      );
      return {
        id: node.id,
        title: `${node.nodeType?.replace('core.', '') || 'node'} · ${node.nodeId}`,
        status: node.status,
        durationMs: node.durationMs ?? null,
        inputSummary: pickReadableField(node.input, [
          'question',
          'query',
          'prompt',
          'input',
          'text',
          'expression',
          'url',
        ]),
        toolNames,
        outputSummary: pickReadableField(node.output, [
          'text',
          'answer',
          'result',
          'value',
          'context',
          'summary',
          'output',
        ]),
        totalTokens: node.llmCall?.totalTokens ?? null,
        rawPayload: {
          input: node.input ?? null,
          output: node.output ?? null,
          ...(node.llmCall ? { llmCall: node.llmCall } : {}),
          ...(node.agentSteps?.length ? { agentSteps: node.agentSteps } : {}),
        },
      };
    });
  } catch {
    return [];
  }
}

async function copyStepParams(step: DebugStep) {
  try {
    const text = JSON.stringify(step.rawPayload, null, 2);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ElMessage.success('已复制节点参数');
    } else {
      ElMessage.error('当前环境不支持剪贴板复制');
    }
  } catch {
    ElMessage.error('复制节点参数失败');
  }
}

function clearTurns() {
  streamController?.abort();
  streamController = null;
  turns.value = [];
  errorText.value = '';
  busy.value = false;
  emit('overlay', null);
}

async function submitDebug() {
  const text = promptText.value.trim();
  if (!text || busy.value) return;

  if (!props.canRun) {
    errorText.value = '当前角色仅可查看，不能发起真实运行。';
    return;
  }
  if (props.isDirty) {
    errorText.value = '草稿有未保存修改，请等待自动保存完成后再发起真实运行。';
    return;
  }

  busy.value = true;
  errorText.value = '';
  const turn = reactive<DebugTurn>({
    id: crypto.randomUUID(),
    prompt: text,
    runId: null,
    status: 'queued',
    answer: '',
    error: '',
    steps: [],
    expanded: false,
    selectedStepId: null,
  });
  turns.value = [...turns.value, turn];
  promptText.value = '';

  emit('overlay', null);

  try {
    const created = await createWorkflowRun(
      props.workspaceId,
      props.workflowId,
      { [primaryInputKey.value]: text },
      props.draftRevision,
      crypto.randomUUID(),
    );
    turn.runId = created.runId;
    turn.status = created.status;

    streamController?.abort();
    const controller = new AbortController();
    streamController = controller;

    let latestDetail: RunSummary | null = created;
    const runState = newRunState(created.runId);
    void subscribeRun(
      props.workspaceId,
      props.workflowId,
      created.runId,
      runState,
      controller.signal,
      {
        detail(detail) {
          latestDetail = detail;
          turn.status = detail.status;
          if (detail.result !== null && detail.result !== undefined) {
            turn.answer = extractAnswer(detail.result);
          }
          if (detail.error) {
            turn.error = `${detail.error.code}：${detail.error.message}`;
          }
          void fetchRunSteps(created.runId).then((steps) => {
            turn.steps = steps;
          });
        },
        state() {
          if (latestDetail) {
            emit('overlay', { detail: latestDetail, nodes: new Map(runState.nodes) });
          }
          void fetchRunSteps(created.runId).then((steps) => {
            turn.steps = steps;
          });
        },
        connection() {
          // Stream lifecycle handled via detail status.
        },
      },
    ).catch(() => undefined);
  } catch (cause) {
    turn.status = 'failed';
    turn.error = runRequestError(cause, '发起真实调试运行失败。');
    errorText.value = turn.error;
  } finally {
    busy.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void submitDebug();
  }
}

function toggleStepJson(turn: DebugTurn, stepId: string) {
  turn.selectedStepId = turn.selectedStepId === stepId ? null : stepId;
}

onMounted(() => {
  handleWindowResize();
  window.addEventListener('resize', handleWindowResize);
});

onUnmounted(() => {
  window.removeEventListener('resize', handleWindowResize);
  streamController?.abort();
  emit('overlay', null);
});
</script>

<template>
  <!-- 收纳态：右下角可拖拽常驻悬浮 Agent 调试球 -->
  <Transition name="orb-pop">
    <button
      v-if="!expanded"
      type="button"
      class="agent-debug-orb"
      :class="{ 'agent-debug-orb--dragging': isDragging }"
      :style="orbStyle"
      title="点击展开 Agent 调试助手（支持拖拽定位）"
      aria-label="展开 Agent 调试助手"
      @pointerdown="startDrag($event, 'orb')"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <span class="agent-debug-orb__avatar">
        <MascotAvatar :size="40" :mood="isRunningAny ? 'active' : 'idle'" />
      </span>
      <span
        class="agent-debug-orb__led"
        :class="{ 'agent-debug-orb__led--running': isRunningAny }"
        aria-hidden="true"
      />
      <span v-if="!isDragging" class="agent-debug-orb__tooltip" aria-hidden="true">
        点我测试对话
      </span>
    </button>
  </Transition>

  <!-- 展开态：弹簧展开的可拖拽悬浮对话调试卡（双层手撕档案纸） -->
  <Transition name="orb-card-spring">
    <aside
      v-if="expanded"
      class="agent-debug-card torn-panel-wrap"
      :class="{ 'agent-debug-card--dragging': isDragging }"
      :style="cardStyle"
      aria-label="悬浮 Agent 调试助手"
    >
      <div class="agent-debug-card__paper torn-panel">
        <header
          class="agent-debug-card__head"
          title="按住拖动调试窗口"
          @pointerdown="startDrag($event, 'card')"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <div class="agent-debug-card__title">
            <span class="agent-debug-card__drag-dots" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <MascotAvatar :size="28" :mood="isRunningAny ? 'active' : 'idle'" />
            <h2>Agent 调试</h2>
          </div>

          <div class="agent-debug-card__controls">
            <button
              type="button"
              class="agent-debug-card__icon-btn"
              :disabled="!turns.length && !errorText"
              title="清空对话"
              aria-label="清空对话"
              @click="clearTurns"
            >
              <AppIcon name="trash" :size="14" />
            </button>
            <button
              type="button"
              class="agent-debug-card__icon-btn"
              title="收纳为悬浮球"
              aria-label="收纳为悬浮球"
              @click="setExpanded(false)"
            >
              <svg
                viewBox="0 0 24 24"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
              >
                <path d="M5 12h14" />
              </svg>
            </button>
          </div>
        </header>

        <p v-if="errorText" class="debug-error" role="alert">{{ errorText }}</p>

        <div class="agent-debug-card__messages">
          <div v-if="!turns.length" class="debug-empty">
            <span class="debug-empty__badge-wrap" aria-hidden="true">
              <span class="debug-empty__badge">
                <AppIcon name="sparkles" :size="18" />
              </span>
            </span>
            <p>发送测试消息，画布节点将实时亮起运行脉冲，并在此折叠展示每步推理与工具调用。</p>
          </div>

          <div v-for="turn in turns" :key="turn.id" class="debug-turn">
            <div class="debug-user-msg-wrap">
              <div class="debug-user-msg">{{ turn.prompt }}</div>
            </div>

            <section v-if="turn.runId" class="debug-accordion">
              <button
                type="button"
                class="debug-accordion__head"
                :aria-expanded="turn.expanded"
                @click="turn.expanded = !turn.expanded"
              >
                <span
                  v-if="['queued', 'running'].includes(turn.status)"
                  class="debug-spinner"
                  aria-hidden="true"
                />
                <AppIcon v-else name="sparkles" :size="13" />
                <span class="debug-accordion__summary">
                  {{
                    ['queued', 'running'].includes(turn.status)
                      ? `正在执行 · ${turn.steps.length} 个步骤`
                      : `已完成 ${turn.steps.length} 个执行步骤`
                  }}
                </span>
                <AppIcon
                  name="chevron-down"
                  :size="13"
                  class="debug-caret"
                  :class="{ 'debug-caret--open': turn.expanded }"
                />
              </button>

              <div v-if="turn.expanded" class="debug-accordion__body">
                <div v-for="step in turn.steps" :key="step.id" class="debug-step-block">
                  <div class="debug-step-row-wrap">
                    <button
                      type="button"
                      class="debug-step-row"
                      :aria-expanded="turn.selectedStepId === step.id"
                      @click="toggleStepJson(turn, step.id)"
                    >
                      <span class="debug-step-dot" :data-status="step.status" />
                      <strong>{{ step.title }}</strong>
                      <span class="mono">{{ formatMs(step.durationMs) }}</span>
                    </button>
                    <button
                      type="button"
                      class="debug-step-copy-btn"
                      title="复制参数 JSON"
                      aria-label="复制参数"
                      @click="copyStepParams(step)"
                    >
                      <AppIcon name="copy" :size="12" />
                      <span>复制参数</span>
                    </button>
                  </div>

                  <div v-if="turn.selectedStepId === step.id" class="debug-kv-card">
                    <div v-if="step.inputSummary" class="debug-kv-pill">
                      <span class="debug-kv-pill__key">输入问题</span>
                      <span class="debug-kv-pill__val">{{ step.inputSummary }}</span>
                    </div>
                    <div v-if="step.toolNames.length" class="debug-kv-pill">
                      <span class="debug-kv-pill__key">调用工具</span>
                      <span class="debug-kv-pill__val mono">{{ step.toolNames.join(', ') }}</span>
                    </div>
                    <div v-if="step.outputSummary" class="debug-kv-pill">
                      <span class="debug-kv-pill__key">返回摘要</span>
                      <span class="debug-kv-pill__val">{{ step.outputSummary }}</span>
                    </div>
                    <div class="debug-kv-pill">
                      <span class="debug-kv-pill__key">耗时</span>
                      <span class="debug-kv-pill__val mono">{{ formatMs(step.durationMs) }}</span>
                    </div>
                    <div v-if="step.totalTokens !== null" class="debug-kv-pill">
                      <span class="debug-kv-pill__key">Token</span>
                      <span class="debug-kv-pill__val mono">{{ step.totalTokens }}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  class="debug-jump-runs"
                  @click="emit('openRunHistory', turn.runId!)"
                >
                  在「运行记录」中查看完整瀑布图 →
                </button>
              </div>
            </section>

            <div class="debug-ai-msg-wrap">
              <article class="debug-ai-msg">
                <SafeMarkdown v-if="turn.answer" :source="turn.answer" />
                <p v-else-if="turn.error" class="debug-ai-error">{{ turn.error }}</p>
                <p v-else class="debug-ai-pending">正在执行工作流…</p>
              </article>
            </div>
          </div>
        </div>

        <footer class="debug-composer">
          <div class="debug-composer__row">
            <textarea
              v-model="promptText"
              rows="2"
              class="debug-composer__input"
              placeholder="输入测试消息，按 Enter 发送…"
              aria-label="输入调试消息"
              @keydown="handleKeydown"
            />
            <span
              class="debug-send-wrap"
              :class="{ 'debug-send-wrap--active': !busy && Boolean(promptText.trim()) }"
            >
              <button
                type="button"
                class="debug-send-btn torn-btn"
                :class="{ 'debug-send-btn--active': !busy && Boolean(promptText.trim()) }"
                :disabled="busy || !promptText.trim()"
                aria-label="发送调试消息"
                @click="submitDebug"
              >
                <AppIcon name="send" :size="14" />
              </button>
            </span>
          </div>
        </footer>
      </div>
    </aside>
  </Transition>
</template>

<style scoped lang="scss">
.agent-debug-orb {
  position: fixed;
  z-index: 42;
  width: 56px;
  height: 56px;
  padding: 0;
  border-radius: 999px;
  border: 1.5px solid rgba(35, 33, 30, 0.2);
  border-bottom-width: 2.5px;
  background: var(--paper-sheet-bg, #faf8f3);
  box-shadow:
    0 12px 28px -6px rgba(35, 33, 30, 0.18),
    0 4px 10px -2px rgba(35, 33, 30, 0.08);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  touch-action: none;
  user-select: none;
  transition:
    transform 220ms var(--af-ease-spring),
    border-color 140ms ease,
    box-shadow 180ms ease;

  &:hover {
    transform: translateY(-2px) scale(1.04);
    border-color: rgba(35, 33, 30, 0.45);
    box-shadow:
      0 16px 34px -8px rgba(35, 33, 30, 0.22),
      0 4px 12px -2px rgba(35, 33, 30, 0.09);
  }

  &--dragging {
    cursor: grabbing;
    transform: scale(1.06);
    transition: none;
  }

  &:hover:not(&--dragging) .agent-debug-orb__tooltip,
  &:focus-visible:not(&--dragging) .agent-debug-orb__tooltip {
    opacity: 1;
    transform: translate(0, -50%);
  }
}

.agent-debug-orb__tooltip {
  position: absolute;
  top: 50%;
  right: calc(100% + 10px);
  transform: translate(6px, -50%);
  padding: 5px 11px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition:
    opacity 160ms ease,
    transform 200ms var(--af-ease-spring);
}

.agent-debug-orb__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;

  :deep(.mascot-avatar) {
    border: 0;
    background: transparent;
    box-shadow: none;
    padding: 0;
  }
}

.agent-debug-orb__led {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 11px;
  height: 11px;
  border-radius: 999px;
  background: #15803d;
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 2px rgba(21, 128, 61, 0.18);
  animation: orbLedPulse 2.4s ease-in-out infinite;

  &--running {
    background: #18181b;
    box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.18);
    animation: orbLedPulse 1s ease-in-out infinite;
  }
}

@keyframes orbLedPulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.72;
    transform: scale(0.92);
  }
}

.agent-debug-card {
  position: fixed;
  z-index: 42;
  display: flex;
  flex-direction: column;
  background: transparent;

  &--dragging {
    user-select: none;
  }
}

.agent-debug-card__paper {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
}

.agent-debug-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 16px 12px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
  cursor: grab;
  touch-action: none;
  user-select: none;

  &:active {
    cursor: grabbing;
  }
}

.agent-debug-card__title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;

  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: var(--paper-ink, #23211e);
    white-space: nowrap;
  }

  :deep(.mascot-avatar) {
    border-radius: 0;
    clip-path: var(--clip-torn-btn);
    border: 0;
    background: var(--paper-sheet-muted, #f0ece3);
    padding: 2px;
  }
}

.agent-debug-card__drag-dots {
  display: grid;
  grid-template-columns: repeat(2, 3px);
  gap: 3px;
  padding-right: 2px;
  opacity: 0.45;

  i {
    display: block;
    width: 3px;
    height: 3px;
    border-radius: 999px;
    background: var(--paper-ink-muted, #6c665d);
  }
}

.agent-debug-card__controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.agent-debug-card__icon-btn {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    background: rgba(35, 33, 30, 0.07);
    color: var(--paper-ink, #23211e);
  }

  &:disabled {
    opacity: 0.36;
    cursor: not-allowed;
  }
}

.orb-pop-enter-active,
.orb-pop-leave-active {
  transition:
    opacity 180ms ease,
    transform 240ms var(--af-ease-spring);
}

.orb-pop-enter-from,
.orb-pop-leave-to {
  opacity: 0;
  transform: scale(0.75);
}

.orb-card-spring-enter-active,
.orb-card-spring-leave-active {
  transform-origin: bottom right;
  transition:
    opacity 200ms ease,
    transform 260ms var(--af-ease-spring);
}

.orb-card-spring-enter-from,
.orb-card-spring-leave-to {
  opacity: 0;
  transform: translateY(14px) scale(0.92);
}

.debug-error {
  margin: 10px 14px 0;
  padding: 8px 12px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #f6e7e5;
  color: #9e3a33;
  font-size: 12px;
}

.agent-debug-card__messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.debug-empty {
  margin: auto;
  max-width: 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 12.5px;
  line-height: 1.65;

  p {
    margin: 0;
  }
}

.debug-empty__badge-wrap {
  display: inline-flex;
  filter: var(--paper-drop-sm);
}

.debug-empty__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  background-color: #f0ece3;
  color: #4a4640;
  clip-path: var(--clip-torn-btn);
}

.debug-turn {
  display: grid;
  gap: 8px;
}

.debug-user-msg-wrap {
  justify-self: end;
  max-width: 86%;
  filter: var(--paper-drop-sm);
}

.debug-user-msg {
  padding: 9px 14px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 13px;
  line-height: 1.55;
}

.debug-accordion {
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  overflow: hidden;
}

.debug-accordion__head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  border: 0;
  background: transparent;
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}

.debug-accordion__summary {
  flex: 1;
}

.debug-spinner {
  width: 12px;
  height: 12px;
  border: 2px solid rgba(35, 33, 30, 0.18);
  border-top-color: var(--paper-ink, #23211e);
  border-radius: 999px;
  animation: debugSpin 0.8s linear infinite;
}

@keyframes debugSpin {
  to {
    transform: rotate(360deg);
  }
}

.debug-caret {
  transition: transform 180ms var(--af-ease-spring);
}

.debug-caret--open {
  transform: rotate(180deg);
}

.debug-accordion__body {
  display: grid;
  gap: 6px;
  padding: 8px 10px 10px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.debug-step-block {
  display: grid;
  gap: 6px;
}

.debug-step-row-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px 5px 10px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
}

.debug-step-row {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  font-size: 12px;
  text-align: left;
  cursor: pointer;

  strong {
    flex: 1;
    color: var(--paper-ink, #23211e);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  span {
    color: var(--paper-ink-subtle, #8d867b);
    font-size: 11px;
  }
}

.debug-step-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 999px;
  background: #a1a1aa;
}

.debug-step-dot[data-status='succeeded'] {
  background: #2f5d50;
}

.debug-step-dot[data-status='failed'] {
  background: #9e3a33;
}

.debug-step-dot[data-status='running'] {
  background: #23211e;
}

.debug-step-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  flex-shrink: 0;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #f0ece3;
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: #e6e0d4;
    color: var(--paper-ink, #23211e);
  }
}

.debug-kv-card {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-bg, #faf8f3);
  border: 0;
}

.debug-kv-pill {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  max-width: 100%;
  padding: 3px 8px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #f0ece3;
  font-size: 11.5px;
  line-height: 1.4;
}

.debug-kv-pill__key {
  color: var(--paper-ink-muted, #6c665d);
  font-weight: 600;
  flex-shrink: 0;
}

.debug-kv-pill__val {
  color: var(--paper-ink, #23211e);
  word-break: break-word;
}

.debug-jump-runs {
  justify-self: start;
  padding: 4px 8px;
  border: 0;
  background: transparent;
  color: #36618e;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }
}

.debug-ai-msg-wrap {
  filter: var(--paper-drop-sm);
}

.debug-ai-msg {
  padding: 11px 14px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  line-height: 1.6;
}

.debug-ai-pending,
.debug-ai-error {
  margin: 0;
  font-size: 12.5px;
}

.debug-ai-pending {
  color: var(--paper-ink-muted, #6c665d);
}

.debug-ai-error {
  color: #9e3a33;
}

.debug-composer {
  margin: 0 14px 14px;
  padding: 10px 12px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.18);
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;

  &:focus-within {
    background: #f6f3ec;
    border-bottom-style: solid;
    border-bottom-color: rgba(35, 33, 30, 0.38);
    box-shadow: none;
  }
}

.debug-composer__row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.debug-composer__input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--paper-ink, #23211e);
  resize: none;
  outline: none;

  &::placeholder {
    color: var(--paper-ink-subtle, #8d867b);
  }
}

.debug-send-wrap {
  display: inline-flex;
  flex-shrink: 0;
  filter: var(--paper-drop-sm);
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 150ms ease;

  &--active:hover {
    transform: translateY(-1px) rotate(-0.8deg);
    filter: var(--paper-drop-md);
  }
}

.debug-send-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: #e4dfd4;
  color: #9c9589;
  cursor: not-allowed;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &--active {
    background: #23211e;
    color: #faf8f3;
    cursor: pointer;

    &:hover {
      background: #35322d;
    }
  }
}

:deep(.markdown-body) {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  line-height: 1.65;
  word-break: break-word;
}

:deep(.markdown-body p) {
  margin: 0;
  white-space: pre-wrap;
}

:deep(.markdown-body h2),
:deep(.markdown-body h3),
:deep(.markdown-body h4) {
  margin: 4px 0 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
}

:deep(.markdown-body ul),
:deep(.markdown-body ol) {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

:deep(.markdown-body .markdown-table-wrap) {
  width: 100%;
  overflow-x: auto;
  border: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-bg, #faf8f3);
}

:deep(.markdown-body table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  line-height: 1.5;
}

:deep(.markdown-body th),
:deep(.markdown-body td) {
  padding: 6px 8px;
  text-align: left;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
  border-right: 1px dashed rgba(35, 33, 30, 0.1);
  vertical-align: top;
}

:deep(.markdown-body th) {
  background: #ece7dc;
  font-weight: 600;
  color: var(--paper-ink, #23211e);
  white-space: nowrap;
}

:deep(.markdown-body tr:last-child td) {
  border-bottom: 0;
}

:deep(.markdown-body th:last-child),
:deep(.markdown-body td:last-child) {
  border-right: 0;
}
</style>
