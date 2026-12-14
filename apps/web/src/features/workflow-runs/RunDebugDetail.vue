<script setup lang="ts">
import { computed, onMounted, onUnmounted, provide, ref, shallowRef, watch } from 'vue';
import { apiRequest, ApiError } from '@/api/http';
import { validateWorkflowDefinition } from '@agentflow/workflow-schema';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import WorkflowCanvas from '@/features/workflow-editor/components/WorkflowCanvas.vue';
import { workflowDefinitionToCanvas } from '@/features/workflow-editor/canvas/adapters/workflow-canvas';
import type {
  CanvasViewport,
  EditorEdge,
  EditorNode,
} from '@/features/workflow-editor/canvas/types';
import DebugJson from './DebugJson.vue';
import CitationPanel from './CitationPanel.vue';
import VirtualList from '@/components/common/VirtualList.vue';
import type { GroundedCitation } from './CitationPanel.vue';
import { agentStepStatusLabels, eventLabel, replayRun, runLabels, timeText } from './debug-data';
import type { DebugEvent, DebugNode, DebugNodeSummary, EventPage, Page } from './debug-data';
import { newRunState, nodeStatusLabels, normalizeRunEvent, runIsTerminal } from './run-state';
import type { RunState } from './run-state';
import { runOverlayKey } from './run-overlay';
import { subscribeRun } from './run-stream';
import type { ConnectionStatus, RunSummary } from './run-stream';
import { formatRunTraceId } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';

const props = defineProps<{ workspaceId: string; runId: string; canCancel: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const base = `/workspaces/${encodeURIComponent(props.workspaceId)}/runs/${encodeURIComponent(props.runId)}`;
const controller = new AbortController();
const summary = shallowRef<RunSummary>();
const definition = shallowRef<WorkflowDefinition>();
const nodes = shallowRef<EditorNode[]>([]);
const edges = shallowRef<EditorEdge[]>([]);
const viewport = shallowRef<CanvasViewport>({ x: 0, y: 0, zoom: 1 });
const layoutWarning = ref(false);
const canvas = shallowRef<InstanceType<typeof WorkflowCanvas>>();
const records = shallowRef<DebugNodeSummary[]>([]);
const inspected = shallowRef<DebugNode>();
const current = shallowRef(newRunState(props.runId));
let live = newRunState(props.runId);
const currentConnection = ref<ConnectionStatus>('connecting');
const error = ref('');
const warning = ref('');
const blocked = ref(false);
const cancelPending = ref(false);
const selectedNode = ref('');
const selectedAttempt = ref<number | null>(null);
const filter = ref('');
const eventPage = shallowRef<EventPage>();
const cursors = ref([0]);
const replay = shallowRef<RunState>();
interface ApprovalSummary {
  id: string;
  workspaceId: string;
  runId: string;
  workflowName: string;
  nodeId: string;
  attempt: number;
  stepIndex: number;
  toolName: string;
  parameters: JsonValue;
  riskCategory: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'canceled';
  expiresAt: string;
  decidedBy: { id: string; displayName: string | null } | null;
  decidedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
}
const approval = shallowRef<ApprovalSummary>();
const approvalBusy = ref(false);
const approvalError = ref('');
const knowledgeCitations = shallowRef<GroundedCitation[]>([]);
const knowledgeNotice = ref('');
const replayBusy = ref(false);
let knowledgeRequest = 0;
let replayRequest = 0;
let replayController: AbortController | undefined;
let subscription: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let syncing = false;
let refreshQueued = false;
let lastTerminal: string | undefined;
let eventRequest = 0;
let nodeRequest = 0;
let inspectionRequest = 0;

function signal(extra?: AbortSignal) {
  return AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(10_000),
    ...(extra ? [extra] : []),
  ]);
}

function fail(cause: unknown, fallback: string) {
  if (controller.signal.aborted) return;
  if (cause instanceof ApiError && [400, 401, 403, 404].includes(cause.status)) {
    blocked.value = true;
    summary.value = undefined;
    definition.value = undefined;
    records.value = [];
    inspected.value = undefined;
    eventPage.value = undefined;
    replay.value = undefined;
    controller.abort();
    subscription?.abort();
    replayController?.abort();
    error.value = cause.message;
  } else warning.value = cause instanceof ApiError ? cause.message : fallback;
}

function copyState() {
  current.value = { ...live, nodes: new Map(live.nodes) };
}

const shown = computed(() => replay.value ?? current.value);
const liveStatus = computed(() => {
  const persisted = summary.value?.status;
  if (persisted && runIsTerminal(persisted)) return persisted;
  return current.value.seq ? current.value.status : persisted;
});
const cancelRequested = computed(() =>
  Boolean(summary.value?.cancelRequestedAt || current.value.cancelRequested),
);
const overlayNodes = computed(() =>
  shown.value.nodes.size || replay.value
    ? shown.value.nodes
    : new Map(
        records.value
          .filter(({ attempt }) => attempt === summary.value?.executionAttempt)
          .map(({ nodeId, status }) => [nodeId, status]),
      ),
);
provide(
  runOverlayKey,
  computed(() => (!summary.value ? null : { detail: summary.value, nodes: overlayNodes.value })),
);

const byId = computed(() => new Map(nodes.value.map((node) => [node.id, node])));
const chosenNode = computed(() => byId.value.get(selectedNode.value));
const inspectAttempt = computed(
  () => replay.value?.attempt ?? selectedAttempt.value ?? summary.value?.executionAttempt ?? 0,
);
const nodeRecord = computed(
  () =>
    inspected.value ??
    records.value.find(
      ({ attempt, nodeId }) => attempt === inspectAttempt.value && nodeId === selectedNode.value,
    ),
);
const inspectStatus = computed(() =>
  replay.value
    ? (replay.value.nodes.get(selectedNode.value) ?? 'pending')
    : (nodeRecord.value?.status ?? overlayNodes.value.get(selectedNode.value) ?? 'pending'),
);
const inspectResult = computed(() =>
  nodeRecord.value?.status === inspectStatus.value &&
  ['succeeded', 'failed', 'skipped', 'canceled'].includes(inspectStatus.value)
    ? inspected.value
    : undefined,
);
const upstream = computed(
  () =>
    definition.value?.edges
      .filter(({ target }) => target === selectedNode.value)
      .map(({ source }) => byId.value.get(source)?.data.name ?? source) ?? [],
);
const statistics = computed(() => {
  const status = [...overlayNodes.value.values()];
  return {
    total: definition.value?.nodes.length ?? 0,
    succeeded: status.filter((value) => value === 'succeeded').length,
    failed: status.filter((value) => value === 'failed').length,
    skipped: status.filter((value) => value === 'skipped').length,
  };
});
const normalizedTimeline = computed(() =>
  (eventPage.value?.items ?? []).map((row) => {
    const event = normalizeRunEvent(row);
    return {
      ...event,
      timestamp: row.timestamp,
      nodeName: event.nodeId ? (byId.value.get(event.nodeId)?.data.name ?? event.nodeId) : '',
    };
  }),
);
const timeline = computed(() =>
  filter.value
    ? normalizedTimeline.value.filter((event) => event.nodeId === filter.value)
    : normalizedTimeline.value,
);
const useVirtualTimeline = computed(() => timeline.value.length > 40);
const modelMetadata = computed(() => {
  const output = inspectResult.value?.output;
  if (!output || typeof output !== 'object' || Array.isArray(output)) return null;
  const metadata = output.metadata;
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : null;
});
const hasKnowledgeNodes = computed(
  () =>
    definition.value?.nodes.some((node) => node.type === 'core.knowledge_retrieval') ||
    records.value.some((record) => record.nodeType === 'core.knowledge_retrieval'),
);
const inspectedCitations = computed<GroundedCitation[]>(() => {
  if (chosenNode.value?.data.contractNode.type !== 'core.knowledge_retrieval') return [];
  return extractCitationsFromOutput(
    inspectResult.value?.output,
    selectedNode.value,
    chosenNode.value.data.name,
  );
});

function extractCitationsFromOutput(
  output: JsonValue | null | undefined,
  nodeId: string,
  nodeName?: string,
): GroundedCitation[] {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return [];
  const ports =
    output.ports && typeof output.ports === 'object' && !Array.isArray(output.ports)
      ? (output.ports as Record<string, JsonValue>)
      : null;
  const portOutput =
    ports?.output && typeof ports.output === 'object' && !Array.isArray(ports.output)
      ? (ports.output as Record<string, JsonValue>)
      : null;
  const rawList = Array.isArray(portOutput?.citations) ? portOutput.citations : [];
  const parsed: GroundedCitation[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, JsonValue>;
    if (
      typeof record.datasetId !== 'string' ||
      typeof record.documentId !== 'string' ||
      typeof record.documentName !== 'string' ||
      typeof record.chunkId !== 'string' ||
      typeof record.chunkIndex !== 'number' ||
      typeof record.sourceStart !== 'number' ||
      typeof record.sourceEnd !== 'number' ||
      typeof record.score !== 'number' ||
      typeof record.indexVersion !== 'number'
    )
      continue;
    parsed.push({
      nodeId,
      ...(nodeName ? { nodeName } : {}),
      datasetId: record.datasetId,
      documentId: record.documentId,
      documentName: record.documentName,
      chunkId: record.chunkId,
      chunkIndex: record.chunkIndex,
      ...(typeof record.page === 'number' && Number.isInteger(record.page) && record.page > 0
        ? { page: record.page }
        : {}),
      ...(typeof record.excerpt === 'string' ? { excerpt: record.excerpt } : {}),
      sourceStart: record.sourceStart,
      sourceEnd: record.sourceEnd,
      score: record.score,
      indexVersion: record.indexVersion,
    });
  }
  return parsed;
}

async function loadKnowledgeCitations() {
  const request = ++knowledgeRequest;
  const targets = records.value.filter(
    (item) => item.nodeType === 'core.knowledge_retrieval' && item.status === 'succeeded',
  );
  if (!targets.length) {
    knowledgeCitations.value = [];
    knowledgeNotice.value = '';
    return;
  }
  try {
    const attempt = inspectAttempt.value;
    const pages = await Promise.all(
      targets.map((target) => {
        const query = new URLSearchParams({ nodeId: target.nodeId, pageSize: '1' });
        if (attempt) query.set('attempt', String(attempt));
        return apiRequest<Page<DebugNode>>(`${base}/nodes?${query}`, { signal: signal() });
      }),
    );
    if (request !== knowledgeRequest || controller.signal.aborted) return;
    const collected: GroundedCitation[] = [];
    let notice = '';
    pages.forEach((page, index) => {
      const node = page.items[0];
      const target = targets[index]!;
      const nodeName = byId.value.get(target.nodeId)?.data.name ?? target.nodeId;
      collected.push(...extractCitationsFromOutput(node?.output, target.nodeId, nodeName));
      if (
        !notice &&
        node?.output &&
        typeof node.output === 'object' &&
        !Array.isArray(node.output)
      ) {
        const meta = node.output.metadata;
        if (
          meta &&
          typeof meta === 'object' &&
          !Array.isArray(meta) &&
          typeof meta.notice === 'string'
        ) {
          notice = meta.notice;
        }
      }
    });
    knowledgeCitations.value = collected;
    knowledgeNotice.value = notice;
  } catch {
    if (request === knowledgeRequest) knowledgeCitations.value = [];
  }
}

async function loadEvents() {
  const request = ++eventRequest;
  const after = cursors.value.at(-1) ?? 0;
  try {
    const value = await apiRequest<EventPage>(`${base}/events?afterSeq=${after}&limit=30`, {
      signal: signal(),
    });
    if (!controller.signal.aborted && request === eventRequest) eventPage.value = value;
  } catch (cause) {
    if (request === eventRequest) fail(cause, '时间线加载失败。');
  }
}

async function loadNodes() {
  const request = ++nodeRequest;
  const attempt = inspectAttempt.value;
  if (attempt === 0 && summary.value?.executionAttempt !== 0) return;
  try {
    const result: DebugNodeSummary[] = [];
    const query = attempt ? `&attempt=${attempt}` : '';
    for (let page = 1; page <= 2; page++) {
      const batch = await apiRequest<Page<DebugNodeSummary>>(
        `${base}/nodes?page=${page}&pageSize=50&view=summary${query}`,
        { signal: signal() },
      );
      if (request !== nodeRequest || controller.signal.aborted) return;
      result.push(...batch.items);
      if (page * 50 >= batch.total) break;
    }
    records.value = result;
    void loadKnowledgeCitations();
  } catch (cause) {
    if (request === nodeRequest) fail(cause, '节点详情加载失败。');
  }
}

async function loadInspection() {
  const request = ++inspectionRequest;
  const id = selectedNode.value;
  const attempt = inspectAttempt.value;
  if (!id || (!attempt && !summary.value) || (replay.value && !replay.value.nodes.has(id))) return;
  try {
    const query = new URLSearchParams({ nodeId: id, pageSize: '1' });
    if (attempt) query.set('attempt', String(attempt));
    const result = await apiRequest<Page<DebugNode>>(`${base}/nodes?${query}`, {
      signal: signal(),
    });
    if (!controller.signal.aborted && request === inspectionRequest)
      inspected.value = result.items[0];
  } catch (cause) {
    if (request === inspectionRequest) fail(cause, '节点输入输出加载失败。');
  }
}

async function syncApproval() {
  try {
    const query = new URLSearchParams({ runId: props.runId, page: '1', pageSize: '20' });
    const result = await apiRequest<Page<ApprovalSummary>>(
      `/workspaces/${encodeURIComponent(props.workspaceId)}/approvals?${query}`,
      {
        signal: signal(),
      },
    );
    if (!controller.signal.aborted) {
      approval.value = result.items[0];
      approvalError.value = '';
    }
  } catch (cause) {
    if (!controller.signal.aborted)
      approvalError.value = cause instanceof ApiError ? cause.message : '审批状态读取失败。';
  }
}

async function decideApproval(decision: 'approve' | 'reject') {
  const currentApproval = approval.value;
  if (!props.canCancel || approvalBusy.value || currentApproval?.status !== 'pending') return;
  approvalBusy.value = true;
  approvalError.value = '';
  try {
    const suffix = decision === 'approve' ? 'approve' : 'reject';
    const result = await apiRequest<ApprovalSummary>(
      `/workspaces/${encodeURIComponent(props.workspaceId)}/approvals/${encodeURIComponent(currentApproval.id)}/${suffix}`,
      {
        method: 'POST',
        ...(decision === 'reject' ? { body: JSON.stringify({}) } : {}),
        signal: signal(),
      },
    );
    if (controller.signal.aborted) return;
    approval.value = result;
    emit('changed');
    scheduleSync();
  } catch (cause) {
    if (!controller.signal.aborted)
      approvalError.value = cause instanceof ApiError ? cause.message : '审批操作失败。';
    await syncApproval();
    scheduleSync();
  } finally {
    approvalBusy.value = false;
  }
}

function updateSummary(value: RunSummary) {
  if (value.runId !== props.runId || value.workspaceId !== props.workspaceId) return;
  summary.value = value;
  if (runIsTerminal(value.status) && lastTerminal !== value.status) {
    lastTerminal = value.status;
    emit('changed');
  }
}

function scheduleSync() {
  if (controller.signal.aborted) return;
  if (syncing) {
    refreshQueued = true;
    return;
  }
  if (timer !== undefined) return;
  timer = setTimeout(async () => {
    timer = undefined;
    if (controller.signal.aborted) return;
    syncing = true;
    copyState();
    try {
      const value = await apiRequest<RunSummary>(base, { signal: signal() });
      if (controller.signal.aborted) return;
      updateSummary(value);
      await Promise.all([loadEvents(), loadNodes(), loadInspection(), syncApproval()]);
    } catch (cause) {
      fail(cause, '运行状态同步失败。');
    } finally {
      syncing = false;
      if (refreshQueued) {
        refreshQueued = false;
        scheduleSync();
      }
    }
  }, 150);
}

function connect() {
  if (!summary.value || controller.signal.aborted) return;
  subscription?.abort();
  subscription = new AbortController();
  const active = subscription;
  void subscribeRun(props.workspaceId, summary.value.workflowId, props.runId, live, active.signal, {
    detail: updateSummary,
    state: scheduleSync,
    connection(value) {
      if (active.signal.aborted) return;
      currentConnection.value = value;
      if (value === 'forbidden') fail(new ApiError('当前无法访问该运行。', 403, 'RUN_SCOPE'), '');
    },
  });
}

async function load() {
  warning.value = '';
  try {
    const [value, snapshot] = await Promise.all([
      apiRequest<RunSummary>(base, { signal: signal() }),
      apiRequest<{ definition: unknown; layout: unknown }>(`${base}/snapshot`, {
        signal: signal(),
      }),
    ]);
    if (controller.signal.aborted) return;
    if (value.workspaceId !== props.workspaceId || value.runId !== props.runId)
      throw new ApiError('运行不存在或不可访问。', 404, 'RUN_SCOPE');
    if (!validateWorkflowDefinition(snapshot.definition, value.workflowId))
      throw new Error('Invalid run snapshot.');
    updateSummary(value);
    definition.value = snapshot.definition;
    const mapped = workflowDefinitionToCanvas(snapshot.definition, snapshot.layout);
    nodes.value = mapped.nodes;
    edges.value = mapped.edges;
    viewport.value = mapped.viewport;
    layoutWarning.value = mapped.warnings.length > 0;
    await Promise.all([loadNodes(), loadEvents()]);
    await syncApproval();
    connect();
  } catch (cause) {
    fail(cause, '运行详情或快照加载失败。');
  }
}

async function cancel() {
  if (
    !props.canCancel ||
    cancelPending.value ||
    !liveStatus.value ||
    runIsTerminal(liveStatus.value) ||
    cancelRequested.value
  )
    return;
  cancelPending.value = true;
  warning.value = '';
  try {
    const result = await apiRequest<RunSummary>(`${base}/cancel`, {
      method: 'POST',
      signal: signal(),
    });
    if (!controller.signal.aborted) updateSummary(result);
    emit('changed');
    scheduleSync();
  } catch (cause) {
    fail(cause, '取消请求发送失败。');
    scheduleSync();
  } finally {
    cancelPending.value = false;
  }
}

async function inspectReplay(seq: number) {
  const request = ++replayRequest;
  replayController?.abort();
  const active = new AbortController();
  replayController = active;
  replayBusy.value = true;
  warning.value = '';
  try {
    const events: DebugEvent[] = [];
    let after = 0;
    // Support up to 5,000 persisted events for replay inspection.
    for (let page = 0; page < 50 && after < seq; page++) {
      const batch = await apiRequest<EventPage>(`${base}/events?afterSeq=${after}&limit=100`, {
        signal: signal(active.signal),
      });
      if (active.signal.aborted) return;
      events.push(...batch.items);
      if (batch.nextAfterSeq <= after || !batch.hasMore) break;
      after = batch.nextAfterSeq;
    }
    const result = replayRun(props.runId, events, seq);
    if (request !== replayRequest || controller.signal.aborted) return;
    replay.value = result.state;
    if (result.gap) warning.value = `事件存在缺口，状态只能恢复到序号 ${result.state.seq}。`;
  } catch (cause) {
    if (!active.signal.aborted && request === replayRequest) fail(cause, '回放事件加载失败。');
  } finally {
    if (request === replayRequest) replayBusy.value = false;
  }
}

function returnToLive() {
  ++replayRequest;
  replayController?.abort();
  replayBusy.value = false;
  replay.value = undefined;
  selectedAttempt.value = null;
  warning.value = '';
}

function locate(nodeId: string, attempt: number | undefined) {
  selectedNode.value = nodeId;
  selectedAttempt.value = attempt ?? null;
  canvas.value?.focusNode(nodeId);
}

watch(
  () => nodes.value.find((node) => node.selected)?.id,
  (id) => {
    if (id && selectedNode.value !== id) {
      selectedNode.value = id;
      selectedAttempt.value = null;
    }
  },
);
watch(cursors, () => {
  void loadEvents();
});
watch(inspectAttempt, () => {
  records.value = [];
  void loadNodes();
});
watch(
  () => [inspectAttempt.value, selectedNode.value, replay.value?.seq],
  () => {
    inspected.value = undefined;
    void loadInspection();
  },
);
onMounted(load);
onUnmounted(() => {
  controller.abort();
  subscription?.abort();
  replayController?.abort();
  clearTimeout(timer);
});
</script>

<template>
  <section class="run-debug" aria-label="运行详情">
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="warning" role="alert">
      {{ warning }}
      <button v-if="!summary && !blocked" type="button" class="editor-button" @click="load">
        重试
      </button>
    </div>
    <p v-if="!summary && !error && !warning">正在加载运行详情…</p>
    <template v-if="summary">
      <header class="debug-card">
        <h2>{{ summary.workflow.name }}</h2>
        <p aria-live="polite">
          {{ liveStatus ? runLabels[liveStatus] : '等待同步' }}
          <span v-if="cancelRequested && liveStatus && !runIsTerminal(liveStatus)">
            · 取消请求已接受</span
          >
          <span v-if="currentConnection === 'reconnecting' || currentConnection === 'offline'">
            · 连接中断</span
          >
        </p>
        <button
          v-if="currentConnection === 'offline'"
          type="button"
          class="editor-button"
          @click="connect"
        >
          重新连接
        </button>
        <button
          v-if="canCancel && liveStatus && !runIsTerminal(liveStatus)"
          type="button"
          class="editor-button"
          :disabled="cancelPending || cancelRequested"
          @click="cancel"
        >
          取消运行
        </button>
        <dl>
          <dt>Run ID</dt>
          <dd>{{ summary.runId }}</dd>
          <dt>Trace ID</dt>
          <dd>
            <code>{{ formatRunTraceId(summary.runId) }}</code>
          </dd>
          <dt>执行快照</dt>
          <dd>{{ summary.snapshotId }} · 修订 {{ summary.snapshotRevision }}</dd>
          <dt>发起者</dt>
          <dd>{{ summary.createdBy.displayName || summary.createdBy.id }}</dd>
          <dt>创建 / 开始 / 结束</dt>
          <dd>
            {{ timeText(summary.createdAt) }} / {{ timeText(summary.startedAt) }} /
            {{ timeText(summary.finishedAt) }}
          </dd>
          <dt>耗时</dt>
          <dd>
            {{
              summary.startedAt && summary.finishedAt
                ? `${new Date(summary.finishedAt).getTime() - new Date(summary.startedAt).getTime()} ms`
                : '—'
            }}
          </dd>
          <dt>节点状态</dt>
          <dd>
            {{ statistics.total }} 个 · 成功 {{ statistics.succeeded }} · 失败
            {{ statistics.failed }} · 跳过 {{ statistics.skipped }}
          </dd>
        </dl>
        <p v-if="summary.error" role="alert">
          {{ summary.error.code }} · {{ summary.error.message }}
          <small>尝试 {{ summary.executionAttempt }} · {{ timeText(summary.finishedAt) }}</small>
        </p>
        <DebugJson
          label="最终输出（含各 End 节点）"
          :value="summary.result"
          :present="summary.result !== null"
        />
      </header>

      <section v-if="hasKnowledgeNodes" class="debug-card" aria-label="知识库引用来源">
        <CitationPanel
          :workspace-id="workspaceId"
          :citations="knowledgeCitations"
          :notice="knowledgeNotice"
          heading="知识库引用来源与证据溯源"
        />
      </section>

      <section v-if="approval" class="debug-card approval-card" aria-label="人工审批">
        <h3>Agent 工具审批</h3>
        <p>
          {{ approval.toolName }} ·
          {{
            approval.status === 'pending'
              ? '等待审批'
              : approval.status === 'approved'
                ? '已批准'
                : approval.status === 'rejected'
                  ? '已拒绝'
                  : approval.status === 'expired'
                    ? '已过期'
                    : '已取消'
          }}
        </p>
        <dl>
          <dt>工作流</dt>
          <dd>{{ approval.workflowName }}</dd>
          <dt>运行 / 节点</dt>
          <dd>{{ approval.runId }} / {{ approval.nodeId }}</dd>
          <dt>风险类别</dt>
          <dd>{{ approval.riskCategory }}</dd>
          <dt>提交 / 到期</dt>
          <dd>{{ timeText(approval.createdAt) }} / {{ timeText(approval.expiresAt) }}</dd>
          <dt v-if="approval.decidedBy">审批人 / 时间</dt>
          <dd v-if="approval.decidedBy">
            {{ approval.decidedBy.displayName || approval.decidedBy.id }} /
            {{ timeText(approval.decidedAt) }}
          </dd>
        </dl>
        <DebugJson label="已校验工具参数（敏感值已脱敏）" :value="approval.parameters" present />
        <p v-if="approval.decisionReason">决定说明：{{ approval.decisionReason }}</p>
        <p v-if="approvalError" role="alert">{{ approvalError }}</p>
        <div v-if="approval.status === 'pending' && canCancel" class="approval-actions">
          <button
            class="editor-button"
            type="button"
            :disabled="approvalBusy"
            @click="decideApproval('approve')"
          >
            {{ approvalBusy ? '正在提交…' : '批准并恢复' }}
          </button>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="approvalBusy"
            @click="decideApproval('reject')"
          >
            拒绝
          </button>
        </div>
        <p v-else-if="approval.status === 'pending'">当前角色只能查看审批信息。</p>
      </section>

      <div class="debug-columns">
        <section class="debug-card" aria-label="执行快照画布">
          <h3>执行快照 <small>只读</small></h3>
          <p v-if="layoutWarning">部分位置未随此运行保存，已使用默认布局。</p>
          <p v-if="replay" role="status">
            回放至 #{{ replay.seq }} · {{ runLabels[replay.status] }} · 尝试 {{ replay.attempt }}
          </p>
          <div class="snapshot-canvas">
            <WorkflowCanvas
              ref="canvas"
              v-model:nodes="nodes"
              v-model:edges="edges"
              v-model:viewport="viewport"
              :can-edit="false"
            />
          </div>
        </section>

        <aside class="debug-card" aria-label="节点执行详情">
          <h3>节点执行详情</h3>
          <p v-if="!selectedNode">从快照或时间线选择一个节点。</p>
          <template v-else>
            <p>
              <strong>{{ chosenNode?.data.name ?? selectedNode }}</strong> ·
              {{ nodeStatusLabels[inspectStatus] }}
            </p>
            <dl>
              <dt>节点 ID / 类型</dt>
              <dd>
                {{ selectedNode }} /
                {{ chosenNode?.data.contractNode.type ?? nodeRecord?.nodeType ?? '—' }}
              </dd>
              <dt>执行尝试</dt>
              <dd>{{ inspectAttempt || '尚未领取' }}</dd>
              <dt>上游节点</dt>
              <dd>{{ upstream.join('、') || '—' }}</dd>
              <dt>开始 / 结束</dt>
              <dd>
                {{ timeText(inspectStatus === 'pending' ? null : (nodeRecord?.startedAt ?? null)) }}
                / {{ timeText(inspectResult?.finishedAt ?? null) }}
              </dd>
              <dt>耗时</dt>
              <dd>
                {{ inspectResult?.durationMs == null ? '—' : `${inspectResult.durationMs} ms` }}
              </dd>
            </dl>
            <p v-if="inspectResult?.errorCode" role="alert">
              {{ inspectResult.errorCode }} · {{ inspectResult.safeErrorMessage }}
              <small>节点执行 · {{ timeText(inspectResult.finishedAt) }}</small>
            </p>
            <DebugJson
              v-if="chosenNode"
              label="快照节点配置"
              :value="chosenNode.data.contractNode.config"
              present
            />
            <DebugJson
              label="实际输入"
              :value="inspectResult?.input ?? null"
              :present="Boolean(inspectResult?.hasInput)"
            />
            <DebugJson
              label="实际输出"
              :value="inspectResult?.output ?? null"
              :present="Boolean(inspectResult?.hasOutput)"
            />
            <template v-if="chosenNode?.data.contractNode.type === 'core.knowledge_retrieval'">
              <CitationPanel
                :workspace-id="workspaceId"
                :citations="inspectedCitations"
                :notice="
                  typeof modelMetadata?.notice === 'string' ? modelMetadata.notice : undefined
                "
                heading="本节点检索来源"
              />
            </template>
            <template v-if="chosenNode?.data.contractNode.type === 'core.llm'">
              <dl>
                <dt>Provider / Model</dt>
                <dd>
                  {{ inspectResult?.llmCall?.provider ?? '—' }} /
                  {{ modelMetadata?.model ?? inspectResult?.llmCall?.model ?? '—' }}
                </dd>
                <dt>结束原因</dt>
                <dd>{{ modelMetadata?.finishReason ?? '未提供' }}</dd>
                <dt>响应 ID</dt>
                <dd>{{ modelMetadata?.responseId ?? '未提供' }}</dd>
              </dl>
              <DebugJson
                label="Token usage"
                :value="modelMetadata?.usage ?? null"
                :present="modelMetadata?.usage != null"
              />
              <p v-if="modelMetadata?.usage == null">Token usage 未提供。</p>
              <p v-if="inspectResult?.llmCall?.errorCode">{{ inspectResult.llmCall.errorCode }}</p>
            </template>
            <template v-if="chosenNode?.data.contractNode.type === 'core.agent'">
              <h4>Agent Step Trace</h4>
              <p v-if="!nodeRecord?.agentSteps?.length">尚无已持久化的 Agent 步骤。</p>
              <ol v-else class="agent-steps">
                <li v-for="step in nodeRecord.agentSteps" :key="step.id" class="agent-step">
                  <strong>
                    #{{ step.stepIndex + 1 }} ·
                    {{ step.kind === 'model' ? '模型调用' : (step.toolName ?? '工具调用') }}
                  </strong>
                  <span>{{ agentStepStatusLabels[step.status] }} · 尝试 {{ step.attempt }}</span>
                  <small>
                    {{ timeText(step.startedAt) }} → {{ timeText(step.finishedAt) }} ·
                    {{ step.durationMs == null ? '—' : `${step.durationMs} ms` }}
                  </small>
                  <small v-if="step.toolCallId">ToolCall ID：{{ step.toolCallId }}</small>
                  <p v-if="step.errorCode" role="alert">{{ step.errorCode }}</p>
                  <DebugJson label="步骤输入" :value="step.input" :present="step.input !== null" />
                  <DebugJson
                    label="步骤输出"
                    :value="step.output"
                    :present="step.output !== null"
                  />
                  <DebugJson
                    label="Token usage"
                    :value="step.usage"
                    :present="step.usage !== null"
                  />
                </li>
              </ol>
            </template>
          </template>
        </aside>
      </div>

      <section class="debug-card" aria-label="运行时间线">
        <h3>执行时间线</h3>
        <div class="debug-actions">
          <label
            >按节点筛选
            <select v-model="filter">
              <option value="">全部节点与运行事件</option>
              <option v-for="node in nodes" :key="node.id" :value="node.id">
                {{ node.data.name }}
              </option>
            </select></label
          >
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="cursors.length <= 1"
            @click="cursors = cursors.slice(0, -1)"
          >
            上一组
          </button>
          <button
            class="editor-button editor-button--secondary"
            type="button"
            :disabled="!eventPage?.hasMore"
            @click="eventPage && (cursors = [...cursors, eventPage.nextAfterSeq])"
          >
            下一组
          </button>
          <button
            v-if="replay || replayBusy"
            class="editor-button"
            type="button"
            @click="returnToLive"
          >
            回到最新
          </button>
        </div>
        <p v-if="!timeline.length">当前页没有匹配事件。</p>
        <VirtualList
          v-else-if="useVirtualTimeline"
          :items="timeline"
          :item-height="42"
          :height="420"
          :overscan="6"
          :get-key="(event) => event.seq"
        >
          <template #default="{ item: event }">
            <div class="virtual-timeline-item">
              <button
                type="button"
                class="editor-button editor-button--secondary"
                :disabled="replayBusy"
                :aria-label="`回放到事件 ${event.seq}`"
                @click="inspectReplay(event.seq)"
              >
                #{{ event.seq }}
              </button>
              <time :datetime="event.timestamp">{{ timeText(event.timestamp) }}</time>
              <span>{{ eventLabel(event.type) }}</span>
              <button
                v-if="event.nodeId"
                type="button"
                class="timeline-node"
                @click="locate(event.nodeId, event.attempt)"
              >
                {{ event.nodeName }}
              </button>
              <small v-if="event.attempt">尝试 {{ event.attempt }}</small>
              <small v-if="event.code === 'BRANCH_NOT_ACTIVATED'">分支未激活</small>
              <small v-else-if="event.code === 'RUN_STOPPED'">运行已停止</small>
              <small v-else-if="event.code">{{ event.code }}</small>
              <small v-else-if="event.type === 'node.skipped'">历史记录未提供跳过原因</small>
            </div>
          </template>
        </VirtualList>
        <ol v-else class="timeline">
          <li v-for="event in timeline" :key="event.seq">
            <button
              type="button"
              class="editor-button editor-button--secondary"
              :disabled="replayBusy"
              :aria-label="`回放到事件 ${event.seq}`"
              @click="inspectReplay(event.seq)"
            >
              #{{ event.seq }}
            </button>
            <time :datetime="event.timestamp">{{ timeText(event.timestamp) }}</time>
            <span>{{ eventLabel(event.type) }}</span>
            <button
              v-if="event.nodeId"
              type="button"
              class="timeline-node"
              @click="locate(event.nodeId, event.attempt)"
            >
              {{ event.nodeName }}
            </button>
            <small v-if="event.attempt">尝试 {{ event.attempt }}</small>
            <small v-if="event.code === 'BRANCH_NOT_ACTIVATED'">分支未激活</small>
            <small v-else-if="event.code === 'RUN_STOPPED'">运行已停止</small>
            <small v-else-if="event.code">{{ event.code }}</small>
            <small v-else-if="event.type === 'node.skipped'">历史记录未提供跳过原因</small>
          </li>
        </ol>
      </section>
    </template>
  </section>
</template>

<style scoped>
.run-debug {
  display: grid;
  gap: 16px;
  min-width: 0;
}
.debug-card {
  min-width: 0;
  border: 1px solid var(--af-color-border);
  border-radius: 8px;
  background: var(--af-color-surface);
  padding: 16px;
  overflow-wrap: anywhere;
}
.debug-card h2,
.debug-card h3 {
  margin-top: 0;
}
.debug-columns {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr);
}
dl {
  display: grid;
  grid-template-columns: minmax(min-content, 125px) minmax(0, 1fr);
  gap: 6px 12px;
}
dt {
  color: var(--af-color-text-subtle);
}
dd {
  margin: 0;
}
.snapshot-canvas {
  display: flex;
  height: 360px;
  border: 1px solid var(--af-color-border);
  position: relative;
}
.snapshot-canvas :deep(.workflow-canvas-surface) {
  min-height: 0;
}
.debug-actions,
.timeline li,
.virtual-timeline-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.timeline {
  list-style: none;
  padding: 0;
  margin: 10px 0 0;
}
.timeline li,
.virtual-timeline-item {
  padding: 6px 0;
  border-bottom: 1px solid var(--af-color-border);
}
.virtual-timeline-item {
  flex-wrap: nowrap;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  white-space: nowrap;
}
.timeline-node {
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--af-color-text);
  text-decoration: underline;
}
.agent-steps {
  display: grid;
  gap: 10px;
  padding-left: 20px;
}
.agent-step {
  display: grid;
  gap: 6px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--af-color-border);
  border-radius: 6px;
}
.approval-card {
  border-left: 3px solid var(--af-color-primary);
}
.approval-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
@media (max-width: 900px) {
  .debug-columns {
    grid-template-columns: 1fr;
  }
}
</style>
