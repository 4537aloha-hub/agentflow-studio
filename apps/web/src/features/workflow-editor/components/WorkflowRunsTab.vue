<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { formatRunTraceId } from '@agentflow/shared-types';
import { apiRequest } from '@/api/http';
import { runLabels, timeText } from '@/features/workflow-runs/debug-data';
import type { DebugEvent, DebugNode, Page } from '@/features/workflow-runs/debug-data';
import type { RunSummary } from '@/features/workflow-runs/run-stream';
import EmptyState from '@/components/feedback/EmptyState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import SafeMarkdown from '@/features/agent-workbench/SafeMarkdown';

const props = defineProps<{
  workspaceId: string;
  workflowId: string;
  initialRunId?: string | undefined;
}>();

const loadingList = ref(false);
const loadingDetail = ref(false);
const runs = shallowRef<RunSummary[]>([]);
const selectedRunId = ref('');
const detail = shallowRef<RunSummary | null>(null);
const nodes = shallowRef<DebugNode[]>([]);
const events = shallowRef<DebugEvent[]>([]);
const expandedNodeId = ref<string | null>(null);
const copiedKey = ref<'input' | 'output' | null>(null);
const showRawInput = ref(false);
const showRawOutput = ref(false);

async function loadRuns() {
  loadingList.value = true;
  try {
    const page = await apiRequest<Page<RunSummary>>(
      `/workspaces/${encodeURIComponent(props.workspaceId)}/workflows/${encodeURIComponent(props.workflowId)}/runs?page=1&pageSize=30`,
    );
    const filtered = page.items.filter((item) => item.workflowId === props.workflowId);
    runs.value = filtered;
    const preferred =
      props.initialRunId && filtered.some((item) => item.runId === props.initialRunId)
        ? props.initialRunId
        : (filtered[0]?.runId ?? '');
    if (preferred && preferred !== selectedRunId.value) {
      selectedRunId.value = preferred;
    } else if (preferred) {
      void loadRunDetail(preferred);
    } else {
      detail.value = null;
      nodes.value = [];
      events.value = [];
    }
  } catch {
    runs.value = [];
  } finally {
    loadingList.value = false;
  }
}

async function loadRunDetail(runId: string) {
  if (!runId) return;
  loadingDetail.value = true;
  expandedNodeId.value = null;
  try {
    const base = `/workspaces/${encodeURIComponent(props.workspaceId)}/runs/${encodeURIComponent(runId)}`;
    const [summaryRes, nodesRes, eventsRes] = await Promise.all([
      apiRequest<RunSummary>(base),
      apiRequest<Page<DebugNode>>(`${base}/nodes?page=1&pageSize=50&view=full`),
      apiRequest<{ items: DebugEvent[] }>(`${base}/events?afterSeq=0&limit=50`).catch(() => ({
        items: [] as DebugEvent[],
      })),
    ]);
    if (selectedRunId.value !== runId) return;
    detail.value = summaryRes;
    nodes.value = nodesRes.items;
    events.value = eventsRes.items;
  } catch {
    if (selectedRunId.value === runId) {
      detail.value = null;
      nodes.value = [];
    }
  } finally {
    if (selectedRunId.value === runId) loadingDetail.value = false;
  }
}

watch(
  () => [props.workspaceId, props.workflowId, props.initialRunId] as const,
  () => void loadRuns(),
  { immediate: true },
);

watch(selectedRunId, (id) => {
  if (id) void loadRunDetail(id);
});

function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.floor(ms / 60_000)}m ${((ms % 60_000) / 1000).toFixed(1)}s`;
}

const totalDurationMs = computed(() => {
  if (!detail.value?.startedAt || !detail.value?.finishedAt) {
    const sum = nodes.value.reduce((acc, item) => acc + (item.durationMs ?? 0), 0);
    return sum > 0 ? sum : null;
  }
  return Math.max(
    0,
    new Date(detail.value.finishedAt).getTime() - new Date(detail.value.startedAt).getTime(),
  );
});

const startInputPayload = computed(() => {
  const startNode =
    nodes.value.find((item) => item.nodeType === 'core.start') ?? nodes.value[0] ?? null;
  return startNode?.input ?? startNode?.output ?? null;
});

const waterfallItems = computed(() => {
  const sorted = [...nodes.value].sort((a, b) => {
    const ta = a.startedAt ? new Date(a.startedAt).getTime() : 0;
    const tb = b.startedAt ? new Date(b.startedAt).getTime() : 0;
    return ta - tb || a.attempt - b.attempt;
  });
  const baseStart = sorted.reduce((min, item) => {
    const t = item.startedAt ? new Date(item.startedAt).getTime() : Infinity;
    return t < min ? t : min;
  }, Infinity);
  const span = Math.max(
    totalDurationMs.value ?? 0,
    sorted.reduce((acc, item) => acc + (item.durationMs ?? 0), 0),
    1,
  );
  let cursor = 0;
  return sorted.map((node) => {
    const dur = Math.max(node.durationMs ?? 0, 0);
    const offset =
      Number.isFinite(baseStart) && node.startedAt
        ? Math.max(0, new Date(node.startedAt).getTime() - baseStart)
        : cursor;
    cursor = Math.max(cursor, offset + dur);
    const leftPct = Math.min(92, (offset / span) * 100);
    const widthPct = Math.max(4, Math.min(100 - leftPct, (dur / span) * 100));
    return {
      node,
      leftPct,
      widthPct,
      label: `${(node.nodeType ?? 'node').replace('core.', '')} · ${node.nodeId}`,
    };
  });
});

function formatJson(value: unknown): string {
  if (value === null || value === undefined) return '无数据';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * 从 Input / Output 负载中提取可读文本（优先 text / query / question / answer / output / content），
 * 避免直接把带 \n 的原始 JSON 铺在界面上。
 */
function extractReadableText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const preferredKeys = [
    'text',
    'query',
    'question',
    'answer',
    'output',
    'content',
    'message',
    'result',
  ];
  for (const key of preferredKeys) {
    const candidate = rec[key];
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate;
    }
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const nested = extractReadableText(candidate);
      if (nested) return nested;
    }
  }
  const stringEntries = Object.entries(rec).filter(
    ([, val]) => typeof val === 'string' && val.trim().length > 0,
  ) as Array<[string, string]>;
  if (stringEntries.length === 1) {
    return stringEntries[0]![1];
  }
  if (stringEntries.length > 1) {
    return stringEntries.map(([k, v]) => `**${k}**\n\n${v}`).join('\n\n');
  }
  return null;
}

const readableInputText = computed(() => extractReadableText(startInputPayload.value));
const readableOutputText = computed(() => extractReadableText(detail.value?.result));

async function copyCard(kind: 'input' | 'output', value: unknown) {
  try {
    await navigator.clipboard.writeText(formatJson(value));
    copiedKey.value = kind;
    window.setTimeout(() => {
      copiedKey.value = null;
    }, 1600);
  } catch {
    // Ignore clipboard rejection.
  }
}
</script>

<template>
  <div class="wf-runs-tab">
    <LoadingState v-if="loadingList && !runs.length" message="正在加载运行记录…" />
    <EmptyState
      v-else-if="!runs.length"
      icon="runs"
      tone="indigo"
      title="当前工作流暂无运行记录"
      description="点击右上角「试运行调试」发起一次运行后，即可在此查看输入输出对比与耗时瀑布图。"
    />

    <div v-else class="wf-runs-split">
      <!-- 左侧当前工作流运行列表 -->
      <aside class="wf-runs-sidebar" aria-label="工作流历史运行列表">
        <div class="wf-runs-sidebar__head">
          <strong>运行历史</strong>
          <button type="button" class="wf-runs-refresh" aria-label="刷新运行列表" @click="loadRuns">
            <AppIcon name="refresh" :size="14" />
          </button>
        </div>

        <ul class="wf-runs-list">
          <li v-for="run in runs" :key="run.runId">
            <button
              type="button"
              class="wf-run-item"
              :class="{ 'wf-run-item--active': selectedRunId === run.runId }"
              @click="selectedRunId = run.runId"
            >
              <div class="wf-run-item__top">
                <span class="mono">#{{ run.runId.slice(0, 8) }}</span>
                <span class="wf-status-pill" :data-status="run.status">{{
                  runLabels[run.status]
                }}</span>
              </div>
              <div class="wf-run-item__time mono">
                <span>{{ timeText(run.createdAt) }}</span>
                <span>{{
                  run.startedAt && run.finishedAt
                    ? formatDurationMs(
                        new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime(),
                      )
                    : '—'
                }}</span>
              </div>
            </button>
          </li>
        </ul>
      </aside>

      <!-- 右侧高价值诊断区：输入/输出双栏 + 耗时瀑布图 + 折叠元数据 -->
      <section class="wf-runs-detail" aria-label="运行诊断详情">
        <LoadingState v-if="loadingDetail && !detail" message="正在加载诊断详情…" />
        <template v-else-if="detail">
          <!-- 顶部摘要 + 可折叠元数据胶囊 -->
          <div class="wf-detail-head">
            <div class="wf-detail-head__left">
              <span class="wf-status-pill" :data-status="detail.status">{{
                runLabels[detail.status]
              }}</span>
              <strong class="mono">总耗时 {{ formatDurationMs(totalDurationMs) }}</strong>
              <span class="wf-detail-sub mono">{{ nodes.length }} 个节点</span>
            </div>

            <details class="wf-meta-popover">
              <summary class="wf-meta-pill">
                <AppIcon name="code" :size="13" />
                <span>元数据</span>
              </summary>
              <div class="wf-meta-card mono">
                <div>
                  <span>Run ID</span><strong>{{ detail.runId }}</strong>
                </div>
                <div>
                  <span>Trace ID</span><strong>{{ formatRunTraceId(detail.runId) }}</strong>
                </div>
                <div>
                  <span>快照修订</span><strong>r{{ detail.snapshotRevision }}</strong>
                </div>
                <div>
                  <span>创建</span><strong>{{ timeText(detail.createdAt) }}</strong>
                </div>
                <div>
                  <span>开始</span><strong>{{ timeText(detail.startedAt) }}</strong>
                </div>
                <div>
                  <span>结束</span><strong>{{ timeText(detail.finishedAt) }}</strong>
                </div>
                <div v-if="events.length" class="wf-meta-events">
                  <span>队列事件流（{{ events.length }}）</span>
                  <ul>
                    <li v-for="ev in events.slice(0, 12)" :key="ev.seq">
                      #{{ ev.seq }} · {{ ev.type }} · {{ timeText(ev.timestamp) }}
                    </li>
                  </ul>
                </div>
              </div>
            </details>
          </div>

          <p v-if="detail.error" class="wf-error-bar" role="alert">
            {{ detail.error.code }} · {{ detail.error.message }}
          </p>

          <!-- ① 输入 vs 最终输出双栏对比卡片（默认可读排版，右上角支持切换原始 JSON） -->
          <div class="wf-io-grid">
            <div class="torn-card-wrap">
              <article class="wf-io-card torn-card">
                <div class="wf-io-card__head">
                  <strong>输入（Input）</strong>
                  <div class="wf-io-card__tools">
                    <button
                      type="button"
                      class="wf-copy-btn"
                      :class="{ 'is-active': showRawInput }"
                      @click="showRawInput = !showRawInput"
                    >
                      <span>{{ showRawInput ? '可读视图' : '原始 JSON' }}</span>
                    </button>
                    <button
                      type="button"
                      class="wf-copy-btn"
                      @click="copyCard('input', startInputPayload)"
                    >
                      <AppIcon :name="copiedKey === 'input' ? 'check' : 'copy'" :size="12" />
                      <span>{{ copiedKey === 'input' ? '已复制' : '复制' }}</span>
                    </button>
                  </div>
                </div>
                <pre v-if="showRawInput || !readableInputText" class="wf-io-card__pre mono">{{
                  formatJson(startInputPayload)
                }}</pre>
                <div v-else class="wf-io-card__prose">
                  <SafeMarkdown :source="readableInputText" />
                </div>
              </article>
            </div>

            <div class="torn-card-wrap">
              <article class="wf-io-card torn-card">
                <div class="wf-io-card__head">
                  <strong>最终输出（Output）</strong>
                  <div class="wf-io-card__tools">
                    <button
                      type="button"
                      class="wf-copy-btn"
                      :class="{ 'is-active': showRawOutput }"
                      @click="showRawOutput = !showRawOutput"
                    >
                      <span>{{ showRawOutput ? '可读视图' : '原始 JSON' }}</span>
                    </button>
                    <button
                      type="button"
                      class="wf-copy-btn"
                      @click="copyCard('output', detail.result)"
                    >
                      <AppIcon :name="copiedKey === 'output' ? 'check' : 'copy'" :size="12" />
                      <span>{{ copiedKey === 'output' ? '已复制' : '复制' }}</span>
                    </button>
                  </div>
                </div>
                <pre v-if="showRawOutput || !readableOutputText" class="wf-io-card__pre mono">{{
                  formatJson(detail.result)
                }}</pre>
                <div v-else class="wf-io-card__prose">
                  <SafeMarkdown :source="readableOutputText" />
                </div>
              </article>
            </div>
          </div>

          <!-- ② 节点耗时瀑布进度条（Waterfall） -->
          <section class="wf-waterfall-card" aria-label="节点耗时瀑布图">
            <div class="wf-waterfall-card__head">
              <h3>节点耗时瀑布图（Waterfall）</h3>
              <span class="mono">点击任意节点展开入参/出参</span>
            </div>

            <div class="wf-waterfall-list">
              <div v-for="item in waterfallItems" :key="item.node.id" class="wf-waterfall-group">
                <button
                  type="button"
                  class="wf-waterfall-row"
                  @click="expandedNodeId = expandedNodeId === item.node.id ? null : item.node.id"
                >
                  <span class="wf-waterfall-name">{{ item.label }}</span>
                  <div class="wf-waterfall-track">
                    <div
                      class="wf-waterfall-bar"
                      :data-status="item.node.status"
                      :style="{ left: `${item.leftPct}%`, width: `${item.widthPct}%` }"
                    />
                  </div>
                  <span class="wf-waterfall-ms mono">{{
                    formatDurationMs(item.node.durationMs)
                  }}</span>
                </button>

                <div v-if="expandedNodeId === item.node.id" class="wf-waterfall-expand">
                  <div>
                    <span class="mono">INPUT</span>
                    <pre class="mono">{{ formatJson(item.node.input) }}</pre>
                  </div>
                  <div>
                    <span class="mono">OUTPUT</span>
                    <pre class="mono">{{ formatJson(item.node.output) }}</pre>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss">
.wf-runs-split {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.wf-runs-sidebar {
  position: relative;
  isolation: isolate;
  padding: 18px 16px;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-card);
  filter: var(--paper-drop-md);
  display: grid;
  gap: 12px;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image: var(--paper-texture-url);
    background-size: 360px 360px;
    mix-blend-mode: multiply;
    opacity: 0.4;
    pointer-events: none;
    z-index: 0;
  }

  > * {
    position: relative;
    z-index: 1;
  }
}

.wf-runs-sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;

  strong {
    font-size: 14px;
    color: var(--af-color-text);
  }
}

.wf-runs-refresh {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--af-color-border);
  border-radius: 9px;
  background: #ffffff;
  color: var(--af-color-text-muted);
  cursor: pointer;

  &:hover {
    background: #f4f4f5;
    color: #18181b;
  }
}

.wf-runs-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 8px;
  max-height: calc(100vh - 200px);
  overflow-y: auto;
}

.wf-run-item {
  width: 100%;
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--af-color-border);
  border-bottom: 2px solid var(--af-color-border-strong);
  border-radius: 13px;
  background: #ffffff;
  text-align: left;
  cursor: pointer;
}

.wf-run-item--active {
  border-color: #18181b;
  background: #f4f4f5;
}

.wf-run-item__top,
.wf-run-item__time {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.wf-run-item__time {
  font-size: 11px;
  color: var(--af-color-text-subtle);
}

.wf-status-pill {
  padding: 2px 8px;
  border-radius: var(--af-radius-pill);
  background: #f4f4f5;
  color: #52525b;
  font-size: 11px;
  font-weight: 700;
}

.wf-status-pill[data-status='succeeded'] {
  background: var(--af-color-success-soft);
  color: var(--af-color-success-border);
}

.wf-status-pill[data-status='failed'] {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger-border);
}

.wf-status-pill[data-status='running'],
.wf-status-pill[data-status='queued'] {
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
}

.wf-runs-detail {
  display: grid;
  gap: 16px;
  min-width: 0;
}

.wf-detail-head {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 15px 20px;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-bar);
}

.wf-detail-head__left {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13.5px;
}

.wf-detail-sub {
  color: var(--af-color-text-subtle);
  font-size: 12px;
}

.wf-meta-popover {
  position: relative;
}

.wf-meta-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-pill);
  background: #faf9f6;
  color: var(--af-color-text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.wf-meta-pill::-webkit-details-marker {
  display: none;
}

.wf-meta-card {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 25;
  width: 360px;
  max-width: 90vw;
  display: grid;
  gap: 7px;
  padding: 14px;
  border: 1px solid var(--af-color-border);
  border-radius: 16px;
  background: #ffffff;
  box-shadow: 0 18px 40px -10px rgba(24, 24, 27, 0.16);
  font-size: 11.5px;

  div {
    display: flex;
    justify-content: space-between;
    gap: 10px;
  }

  span {
    color: var(--af-color-text-subtle);
  }

  strong {
    color: var(--af-color-text);
    word-break: break-all;
    text-align: right;
  }
}

.wf-meta-events {
  flex-direction: column;
  padding-top: 8px;
  border-top: 1px solid #f4f4f5;

  ul {
    margin: 4px 0 0;
    padding-left: 14px;
    max-height: 120px;
    overflow-y: auto;
    color: var(--af-color-text-muted);
  }
}

.wf-error-bar {
  margin: 0;
  padding: 10px 14px;
  border: 1px solid var(--af-color-danger-soft-border);
  border-radius: 12px;
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger-border);
  font-size: 12.5px;
}

.wf-io-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.wf-io-card {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wf-io-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 13px 18px 10px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.12);
  font-size: 13px;
}

.wf-io-card__tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.wf-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;

  &:hover {
    background: #e5e0d5;
  }

  &.is-active {
    background: var(--paper-ink, #23211e);
    color: #faf8f3;
  }
}

.wf-io-card__prose {
  padding: 14px 18px 18px;
  max-height: 280px;
  overflow: auto;
  font-size: 13px;
  line-height: 1.65;
  color: var(--paper-ink, #23211e);

  :deep(p) {
    margin: 0 0 8px;
    &:last-child {
      margin-bottom: 0;
    }
  }

  :deep(h2),
  :deep(h3),
  :deep(h4) {
    margin: 10px 0 6px;
    font-size: 13.5px;
    font-weight: 700;
    color: var(--paper-ink, #23211e);
  }

  :deep(ul),
  :deep(ol) {
    margin: 6px 0;
    padding-left: 18px;
  }
}

.wf-io-card__pre {
  margin: 0;
  padding: 14px 18px 18px;
  max-height: 280px;
  overflow: auto;
  font-size: 12px;
  line-height: 1.55;
  background: rgba(240, 236, 227, 0.55);
  white-space: pre-wrap;
  word-break: break-word;
}

.wf-waterfall-card {
  position: relative;
  isolation: isolate;
  padding: 18px 22px;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-card);
  display: grid;
  gap: 12px;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image: var(--paper-texture-url);
    background-size: 360px 360px;
    mix-blend-mode: multiply;
    opacity: 0.4;
    pointer-events: none;
    z-index: 0;
  }

  > * {
    position: relative;
    z-index: 1;
  }
}

.wf-waterfall-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;

  h3 {
    margin: 0;
    font-size: 14.5px;
    color: var(--af-color-text);
  }

  span {
    font-size: 11.5px;
    color: var(--af-color-text-subtle);
  }
}

.wf-waterfall-list {
  display: grid;
  gap: 8px;
}

.wf-waterfall-group {
  display: grid;
  gap: 6px;
}

.wf-waterfall-row {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr) 76px;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 11px;
  background: #faf9f6;
  text-align: left;
  cursor: pointer;

  &:hover {
    border-color: var(--af-color-border);
    background: #ffffff;
  }
}

.wf-waterfall-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--af-color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wf-waterfall-track {
  position: relative;
  height: 12px;
  border-radius: 999px;
  background: #e4e4e7;
  overflow: hidden;
}

.wf-waterfall-bar {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  background: #52525b;
}

.wf-waterfall-bar[data-status='succeeded'] {
  background: #18181b;
}

.wf-waterfall-bar[data-status='failed'] {
  background: linear-gradient(90deg, #f43f5e, #fb7185);
}

.wf-waterfall-ms {
  text-align: right;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--af-color-text-secondary);
}

.wf-waterfall-expand {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--af-color-border);
  border-radius: 12px;
  background: #ffffff;

  span {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--af-color-text-subtle);
  }

  pre {
    margin: 4px 0 0;
    max-height: 140px;
    overflow: auto;
    font-size: 11.5px;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

@media (max-width: 960px) {
  .wf-runs-split,
  .wf-io-grid,
  .wf-waterfall-expand {
    grid-template-columns: 1fr;
  }
}
</style>
