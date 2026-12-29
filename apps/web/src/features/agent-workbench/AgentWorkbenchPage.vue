<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiRequest } from '@/api/http';
import {
  createAgentConversation,
  listAgentConversations,
  listAgentMessages,
  listAgentWorkflows,
  sendAgentMessage,
} from '@/api/agent-conversations';
import type {
  AgentConversationMessage,
  AgentConversationSummary,
  AgentWorkflowChoice,
} from '@/api/agent-conversations';
import { useWorkspaceStore } from '@/stores/workspaces';
import { runRequestError, subscribeRun } from '@/features/workflow-runs/run-stream';
import { newRunState } from '@/features/workflow-runs/run-state';
import SafeMarkdown from './SafeMarkdown';
import { safeTraceSummary } from './safe-markdown';
import { projectAgentTrace } from './agent-trace';
import type { AgentTraceApproval, AgentTraceNodeRun } from './agent-trace';
import AppIcon from '@/components/ui/AppIcon.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import type { BadgeTone } from '@/components/ui/GeometricBadge.vue';
import MascotAvatar from '@/components/ui/MascotAvatar.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';

interface Approval extends AgentTraceApproval {
  toolName: string;
  riskCategory: string;
  parameters: unknown;
  expiresAt: string;
  decidedAt: string | null;
}

interface RunTraceBundle {
  runId: string;
  status: string;
  nodes: AgentTraceNodeRun[];
  approvals: Approval[];
}

interface ExecutionStepItem {
  id: string;
  runId: string;
  index: number;
  icon: AppIconName;
  tone: BadgeTone;
  title: string;
  summary: string;
  attribute: string;
  status: string;
  durationMs: number | null;
  tokens: number | null;
  input: unknown;
  output: unknown;
  errorCode: string | null;
  startedAt: string | null;
}

const quickPrompts = [
  '测试工单自动分类流程',
  '验证知识库检索问答',
  '使用计算器计算 (128 + 372) * 16',
];

const route = useRoute();
const router = useRouter();
const workspaces = useWorkspaceStore();

const routeWorkspace = computed(() =>
  typeof route.query.workspaceId === 'string' ? route.query.workspaceId : null,
);
const routeApplicationId = computed(() =>
  typeof route.query.applicationId === 'string' ? route.query.applicationId : null,
);
const workspace = computed(() => {
  if (!workspaces.hasLoaded || workspaces.isLoading || workspaces.error) return null;
  const id = routeWorkspace.value ?? workspaces.currentWorkspaceId;
  return workspaces.workspaces.find((entry) => entry.id === id) ?? null;
});
const workspaceId = computed(() => workspace.value?.id ?? null);
const conversationId = computed(() =>
  typeof route.query.conversationId === 'string' ? route.query.conversationId : null,
);
const canEdit = computed(() => ['owner', 'editor'].includes(workspace.value?.role ?? ''));

const conversations = ref<AgentConversationSummary[]>([]);
const conversationTotal = ref(0);
const conversationPage = ref(1);
const messages = ref<AgentConversationMessage[]>([]);
const messageTotal = ref(0);
const messagePage = ref(1);
const workflowChoices = ref<AgentWorkflowChoice[]>([]);
const selectedWorkflowId = ref('');

const runTraces = ref<Record<string, RunTraceBundle>>({});
const expandedRuns = ref<Record<string, boolean>>({});

const drawerOpen = ref(false);
const drawerRunId = ref<string | null>(null);
const drawerStepIndex = ref(0);
const copiedBlock = ref<'input' | 'output' | null>(null);

const draft = ref('');
const busy = ref(false);
const listBusy = ref(false);
const historyBusy = ref(false);
const connection = ref('ended');
const activeRunId = ref<string | null>(null);
const activeRunStatus = ref('queued');
const pageError = ref('');
const actionError = ref('');
const messagesPane = ref<HTMLElement | null>(null);

let loadVersion = 0;
let streamController: AbortController | null = null;
let streamKey = '';
let nearBottom = true;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;

const moreHistory = computed(() => messages.value.length < messageTotal.value);
const selectedConversation = computed(
  () => conversations.value.find((entry) => entry.id === conversationId.value) ?? null,
);
const activeWorkflowChoice = computed(() => {
  const wfId = selectedConversation.value?.workflowId ?? selectedWorkflowId.value;
  return workflowChoices.value.find((item) => item.workflowId === wfId) ?? null;
});
const composerWorkflowId = computed({
  get: () => selectedConversation.value?.workflowId ?? selectedWorkflowId.value,
  set: (value: string) => {
    if (!conversationId.value) selectedWorkflowId.value = value;
  },
});
const workflowSelectOptions = computed<TactileSelectOption[]>(() => {
  const base = workflowChoices.value.map((item) => ({
    value: item.workflowId,
    label: `${item.applicationName} / ${item.workflowName}`,
  }));
  const currentConv = selectedConversation.value;
  if (currentConv && !base.some((item) => item.value === currentConv.workflowId)) {
    base.unshift({
      value: currentConv.workflowId,
      label: currentConv.workflow.name,
    });
  }
  return base;
});

const isRunActive = computed(() =>
  ['queued', 'running', 'waiting_approval'].includes(activeRunStatus.value),
);
const canCancel = computed(() => canEdit.value && Boolean(activeRunId.value) && isRunActive.value);
const visibleApprovals = computed(() => {
  if (!activeRunId.value) return [];
  return runTraces.value[activeRunId.value]?.approvals ?? [];
});

function clearRefreshTimer() {
  if (refreshTimer !== undefined) {
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }
}

function errorText(error: unknown, fallback: string): string {
  return runRequestError(error, fallback);
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: '排队中',
    running: '执行中',
    waiting_approval: '等待审批',
    succeeded: '已完成',
    failed: '执行失败',
    canceled: '已取消',
    submitted: '已提交',
    pending: '待处理',
    approved: '已批准',
    rejected: '已拒绝',
    expired: '已过期',
  };
  return labels[status] ?? status;
}

function formatDuration(ms: number | null): string {
  if (ms === null || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  );
}

function nodeVisualMeta(nodeType: string | null): {
  icon: AppIconName;
  tone: BadgeTone;
  title: string;
  attribute: string;
} {
  switch (nodeType) {
    case 'core.start':
      return { icon: 'start', tone: 'green', title: 'Start 入口', attribute: '输入入口' };
    case 'core.knowledge_retrieval':
      return { icon: 'knowledge', tone: 'blue', title: '知识库检索', attribute: '向量召回' };
    case 'core.llm':
      return { icon: 'sparkles', tone: 'violet', title: 'LLM 推理', attribute: '模型调用' };
    case 'core.agent':
      return { icon: 'agent', tone: 'violet', title: 'Agent 推理', attribute: '智能体执行' };
    case 'core.http_request':
      return { icon: 'globe', tone: 'amber', title: 'HTTP 请求', attribute: '外部调用' };
    case 'core.condition':
      return { icon: 'branch', tone: 'amber', title: '条件分支', attribute: '逻辑路由' };
    case 'core.template':
      return { icon: 'template', tone: 'teal', title: '模板转换', attribute: '数据处理' };
    case 'core.end':
      return { icon: 'end', tone: 'rose', title: 'End 输出', attribute: '结果输出' };
    default:
      return {
        icon: 'cube',
        tone: 'neutral',
        title: nodeType || '执行节点',
        attribute: '工作流节点',
      };
  }
}

function buildExecutionSteps(runId: string): ExecutionStepItem[] {
  const bundle = runTraces.value[runId];
  if (!bundle) return [];

  const projectedSteps = projectAgentTrace(runId, bundle.nodes, bundle.approvals);
  const stepsByNodeRun = new Map<string, typeof projectedSteps>();
  for (const step of projectedSteps) {
    const key = step.nodeRunId ?? step.nodeId;
    const list = stepsByNodeRun.get(key) ?? [];
    list.push(step);
    stepsByNodeRun.set(key, list);
  }

  const orderedNodes = [...bundle.nodes].sort((left, right) => {
    const lt = left.startedAt ?? '';
    const rt = right.startedAt ?? '';
    if (lt && rt && lt !== rt) return lt.localeCompare(rt);
    return left.attempt - right.attempt;
  });

  const items: ExecutionStepItem[] = [];
  let seq = 0;

  for (const node of orderedNodes) {
    const nested = stepsByNodeRun.get(node.id) ?? [];
    if (nested.length) {
      for (const step of nested) {
        seq += 1;
        const isTool = step.kind === 'tool';
        items.push({
          id: step.id,
          runId,
          index: seq,
          icon: isTool ? 'tools' : 'sparkles',
          tone: isTool ? 'amber' : 'violet',
          title: isTool ? `受控工具 · ${step.toolName || 'tool'}` : 'Agent 模型推理',
          summary: isTool
            ? step.toolName || '工具调用'
            : node.llmCall?.model || `Step #${step.stepIndex + 1}`,
          attribute: isTool ? '工具调用' : '模型推理',
          status: step.status,
          durationMs: step.durationMs,
          tokens: !isTool ? (node.llmCall?.totalTokens ?? null) : null,
          input: step.input,
          output: step.output,
          errorCode: step.errorCode,
          startedAt: step.startedAt,
        });
      }
      continue;
    }

    seq += 1;
    const meta = nodeVisualMeta(node.nodeType);
    items.push({
      id: node.id,
      runId,
      index: seq,
      icon: meta.icon,
      tone: meta.tone,
      title: meta.title,
      summary: node.llmCall?.model || node.nodeId,
      attribute: meta.attribute,
      status: node.status,
      durationMs: node.durationMs ?? null,
      tokens: node.llmCall?.totalTokens ?? null,
      input: node.input ?? null,
      output: node.output ?? null,
      errorCode: node.errorCode ?? null,
      startedAt: node.startedAt ?? null,
    });
  }

  return items;
}

function getRunSummaryStats(runId: string, fallbackStatus: string) {
  const bundle = runTraces.value[runId];
  const steps = buildExecutionSteps(runId);
  const status =
    runId === activeRunId.value ? activeRunStatus.value : (bundle?.status ?? fallbackStatus);
  const running = ['queued', 'running', 'waiting_approval'].includes(status);

  let totalMs = 0;
  let hasDuration = false;
  let totalTokens = 0;
  for (const step of steps) {
    if (typeof step.durationMs === 'number') {
      totalMs += step.durationMs;
      hasDuration = true;
    }
    if (typeof step.tokens === 'number' && step.tokens > 0) {
      totalTokens += step.tokens;
    }
  }
  if (!totalTokens && bundle) {
    for (const node of bundle.nodes) {
      if (typeof node.llmCall?.totalTokens === 'number') {
        totalTokens += node.llmCall.totalTokens;
      }
    }
  }

  const activeStep =
    steps.find((step) => ['running', 'waiting_approval'].includes(step.status)) ??
    steps[steps.length - 1] ??
    null;

  let liveHeadline: string;
  if (status === 'queued') {
    liveHeadline = '任务已入队，等待执行…';
  } else if (status === 'waiting_approval') {
    liveHeadline = activeStep
      ? `等待人工审批 · ${activeStep.title}`
      : '高风险工具调用等待人工审批…';
  } else if (running && activeStep) {
    liveHeadline = `正在执行 · ${activeStep.title}…`;
  } else if (steps.length) {
    const prefix =
      status === 'failed'
        ? `执行中断 · 共 ${steps.length} 个步骤`
        : status === 'canceled'
          ? `已取消 · 共 ${steps.length} 个步骤`
          : `已完成 ${steps.length} 个执行步骤`;
    const durationPart = hasDuration ? ` · 耗时 ${formatDuration(totalMs)}` : '';
    const tokenPart = totalTokens > 0 ? ` · ${totalTokens.toLocaleString('zh-CN')} tokens` : '';
    liveHeadline = `${prefix}${durationPart}${tokenPart}`;
  } else {
    liveHeadline = status === 'failed' ? '执行失败 · 查看遥测详情' : '已完成执行';
  }

  return {
    steps,
    status,
    running,
    totalMs: hasDuration ? totalMs : null,
    totalTokens,
    liveHeadline,
  };
}

function isAccordionOpen(runId: string): boolean {
  return Boolean(expandedRuns.value[runId]);
}

function toggleAccordion(runId: string, currentOpen: boolean) {
  expandedRuns.value = { ...expandedRuns.value, [runId]: !currentOpen };
  if (!currentOpen && !runTraces.value[runId] && workspaceId.value) {
    void loadRunDetails(workspaceId.value, runId, loadVersion, false);
  }
}

const currentTelemetryRunId = computed(() => drawerRunId.value ?? activeRunId.value);
const drawerSteps = computed(() =>
  currentTelemetryRunId.value ? buildExecutionSteps(currentTelemetryRunId.value) : [],
);
const selectedDrawerStep = computed(
  () => drawerSteps.value[drawerStepIndex.value] ?? drawerSteps.value[0] ?? null,
);
const headerStepCount = computed(() =>
  activeRunId.value ? buildExecutionSteps(activeRunId.value).length : 0,
);

function openStepDrawer(runId: string, stepIndex = 0) {
  drawerRunId.value = runId;
  drawerStepIndex.value = stepIndex;
  drawerOpen.value = true;
  if (!runTraces.value[runId] && workspaceId.value) {
    void loadRunDetails(workspaceId.value, runId, loadVersion, false);
  }
}

function toggleHeaderDrawer() {
  if (drawerOpen.value) {
    drawerOpen.value = false;
    return;
  }
  if (activeRunId.value) {
    openStepDrawer(activeRunId.value, 0);
  } else {
    drawerOpen.value = true;
  }
}

function formatJsonBlock(value: unknown): string {
  if (value === null || value === undefined) return '无记录';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return safeTraceSummary(value);
  }
}

async function copyJsonBlock(kind: 'input' | 'output', value: unknown) {
  const text = formatJsonBlock(value);
  try {
    await navigator.clipboard.writeText(text);
    copiedBlock.value = kind;
    if (copyResetTimer !== undefined) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      copiedBlock.value = null;
    }, 1800);
  } catch {
    actionError.value = '浏览器未授权剪贴板复制。';
  }
}

function messageStatus(message: AgentConversationMessage): string {
  if (message.role === 'assistant' && message.runId === activeRunId.value)
    return activeRunStatus.value;
  return message.status;
}

function scrollToBottom(force = false) {
  void nextTick(() => {
    const pane = messagesPane.value;
    if (pane && (force || nearBottom)) pane.scrollTop = pane.scrollHeight;
  });
}

function onMessagesScroll() {
  const pane = messagesPane.value;
  if (pane) nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 96;
}

function updateRoute(nextWorkspaceId: string, nextConversationId?: string) {
  void router.push({
    name: 'agent-workbench',
    query: {
      workspaceId: nextWorkspaceId,
      ...(nextConversationId ? { conversationId: nextConversationId } : {}),
    },
  });
}

function startNewConversationView() {
  if (!workspaceId.value) return;
  drawerOpen.value = false;
  drawerRunId.value = null;
  actionError.value = '';
  updateRoute(workspaceId.value);
}

async function loadConversationPage(id: string, version: number) {
  const result = await listAgentMessages(id, conversationId.value!, 1);
  if (version !== loadVersion) return;
  messages.value = result.items;
  messageTotal.value = result.total;
  messagePage.value = 1;
  const latestRun = [...result.items].reverse().find((message) => message.runId)?.runId ?? null;
  activeRunId.value = latestRun;
  scrollToBottom(true);
  if (latestRun) await loadRunDetails(id, latestRun, version, true);
  else {
    activeRunStatus.value = 'succeeded';
  }
}

async function loadRunDetails(id: string, runId: string, version: number, attachStream = true) {
  try {
    const detail = await apiRequest<{ status: string; workflowId: string }>(
      `/workspaces/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`,
    );
    if (version !== loadVersion) return;
    if (activeRunId.value === runId) activeRunStatus.value = detail.status;
    const [nodes, approvalPage] = await Promise.all([
      apiRequest<{ items: AgentTraceNodeRun[] }>(
        `/workspaces/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/nodes?view=full&pageSize=50`,
      ),
      apiRequest<{ items: Approval[] }>(
        `/workspaces/${encodeURIComponent(id)}/approvals?runId=${encodeURIComponent(runId)}&pageSize=50`,
      ),
    ]);
    if (version !== loadVersion) return;
    runTraces.value = {
      ...runTraces.value,
      [runId]: {
        runId,
        status: detail.status,
        nodes: nodes.items,
        approvals: approvalPage.items,
      },
    };
    if (
      attachStream &&
      activeRunId.value === runId &&
      !['succeeded', 'failed', 'canceled'].includes(detail.status)
    ) {
      const key = `${id}:${runId}`;
      if (streamKey !== key) startRunStream(id, detail.workflowId, runId, version, key);
    }
  } catch (error) {
    if (version === loadVersion) actionError.value = errorText(error, '无法读取运行轨迹。');
  }
}

function startRunStream(
  id: string,
  workflowId: string,
  runId: string,
  version: number,
  key: string,
) {
  streamController?.abort();
  const controller = new AbortController();
  streamController = controller;
  streamKey = key;
  connection.value = 'connecting';
  void subscribeRun(id, workflowId, runId, newRunState(runId), controller.signal, {
    detail(detail) {
      if (version !== loadVersion || activeRunId.value !== runId) return;
      activeRunStatus.value = detail.status;
      const existing = runTraces.value[runId];
      if (existing) {
        runTraces.value = {
          ...runTraces.value,
          [runId]: { ...existing, status: detail.status },
        };
      }
    },
    state() {
      if (version !== loadVersion || refreshTimer !== undefined) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        if (version !== loadVersion || !conversationId.value) return;
        void listAgentMessages(id, conversationId.value, 1)
          .then((page) => {
            if (version !== loadVersion || activeRunId.value !== runId) return;
            messages.value = page.items;
            messageTotal.value = page.total;
            scrollToBottom();
          })
          .catch(() => undefined);
        void loadTraceOnly(id, runId, version);
      }, 250);
    },
    connection(status) {
      if (version === loadVersion) connection.value = status;
    },
  }).catch((error: unknown) => {
    if (!controller.signal.aborted && version === loadVersion)
      connection.value = error instanceof Error ? 'offline' : 'ended';
  });
}

async function loadTraceOnly(id: string, runId: string, version: number) {
  try {
    const [nodes, approvalPage] = await Promise.all([
      apiRequest<{ items: AgentTraceNodeRun[] }>(
        `/workspaces/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/nodes?view=full&pageSize=50`,
      ),
      apiRequest<{ items: Approval[] }>(
        `/workspaces/${encodeURIComponent(id)}/approvals?runId=${encodeURIComponent(runId)}&pageSize=50`,
      ),
    ]);
    if (version === loadVersion) {
      runTraces.value = {
        ...runTraces.value,
        [runId]: {
          runId,
          status:
            activeRunId.value === runId
              ? activeRunStatus.value
              : (runTraces.value[runId]?.status ?? 'running'),
          nodes: nodes.items,
          approvals: approvalPage.items,
        },
      };
    }
  } catch (error) {
    if (version === loadVersion) actionError.value = errorText(error, '执行轨迹暂时无法更新。');
  }
}

watch(
  () =>
    [workspaces.hasLoaded, workspaces.isLoading, workspaceId.value, conversationId.value] as const,
  async ([loaded, loading, id, selectedId], _, onCleanup) => {
    const version = ++loadVersion;
    clearRefreshTimer();
    streamController?.abort();
    streamController = null;
    streamKey = '';
    messages.value = [];
    activeRunId.value = null;
    activeRunStatus.value = 'queued';
    connection.value = 'ended';
    drawerOpen.value = false;
    drawerRunId.value = null;
    drawerStepIndex.value = 0;
    pageError.value = '';
    actionError.value = '';
    if (!loaded || loading || !id) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    listBusy.value = true;
    try {
      const [conversationResult, workflowPage] = await Promise.all([
        listAgentConversations(id, 1),
        listAgentWorkflows(id),
      ]);
      if (version !== loadVersion || controller.signal.aborted) return;
      conversations.value = conversationResult.items;
      conversationTotal.value = conversationResult.total;
      conversationPage.value = 1;
      workflowChoices.value = workflowPage.items;
      if (
        !selectedWorkflowId.value ||
        !workflowPage.items.some((w) => w.workflowId === selectedWorkflowId.value)
      ) {
        const preferred = routeApplicationId.value
          ? workflowPage.items.find((item) => item.applicationId === routeApplicationId.value)
          : undefined;
        selectedWorkflowId.value = (preferred ?? workflowPage.items[0])?.workflowId ?? '';
      }
      if (selectedId) await loadConversationPage(id, version);
      else {
        messageTotal.value = 0;
        connection.value = 'ended';
      }
    } catch (error) {
      if (version === loadVersion && !controller.signal.aborted)
        pageError.value = errorText(error, '无法加载 Agent 会话。');
    } finally {
      if (version === loadVersion) listBusy.value = false;
    }
  },
  { immediate: true },
);

watch(
  () => [routeWorkspace.value, workspaces.currentWorkspaceId, workspaces.hasLoaded] as const,
  ([explicit, current, loaded]) => {
    if (!loaded) return;
    if (explicit) {
      if (workspace.value) workspaces.select(workspace.value.id, false);
      return;
    }
    if (current) updateRoute(current);
  },
  { immediate: true },
);

async function submitComposer(overrideContent?: string) {
  const id = workspaceId.value;
  const content = (overrideContent ?? draft.value).trim();
  if (!id || !content || !canEdit.value || busy.value) return;

  if (!conversationId.value) {
    if (!selectedWorkflowId.value) {
      actionError.value = '请先在输入框上方选择一个目标 Agent 工作流。';
      return;
    }
    busy.value = true;
    actionError.value = '';
    try {
      const created = await createAgentConversation(id, selectedWorkflowId.value);
      const result = await sendAgentMessage(id, created.id, crypto.randomUUID(), content);
      draft.value = '';
      const nowIso = new Date().toISOString();
      conversations.value = [
        {
          id: created.id,
          title: created.title,
          workflowId: created.workflowId,
          workflow: created.workflow,
          createdAt: nowIso,
          lastMessageAt: nowIso,
          latestMessage: { role: 'user', content, status: 'submitted' },
        },
        ...conversations.value.filter((entry) => entry.id !== created.id),
      ];
      messages.value = result.messages.items;
      messageTotal.value = result.messages.total;
      activeRunId.value = result.run.runId;
      activeRunStatus.value = result.run.status;
      await router.push({
        name: 'agent-workbench',
        query: { workspaceId: id, conversationId: created.id },
      });
    } catch (error) {
      actionError.value = errorText(error, '启动会话并发送消息失败。');
    } finally {
      busy.value = false;
    }
    return;
  }

  const selectedId = conversationId.value;
  if (isRunActive.value) return;
  busy.value = true;
  actionError.value = '';
  try {
    const result = await sendAgentMessage(id, selectedId, crypto.randomUUID(), content);
    if (workspaceId.value !== id || conversationId.value !== selectedId) return;
    draft.value = '';
    messages.value = result.messages.items;
    messageTotal.value = result.messages.total;
    messagePage.value = 1;
    activeRunId.value = result.run.runId;
    activeRunStatus.value = result.run.status;
    scrollToBottom(true);
    const selected = conversations.value.find((item) => item.id === selectedId);
    if (selected) {
      selected.lastMessageAt = new Date().toISOString();
      selected.latestMessage = { content, role: 'user', status: 'sent' };
      conversations.value = [...conversations.value].sort((a, b) =>
        b.lastMessageAt.localeCompare(a.lastMessageAt),
      );
    }
    await loadRunDetails(id, result.run.runId, loadVersion, true);
  } catch (error) {
    actionError.value = errorText(error, '消息发送失败；输入内容仍保留，可以重试。');
  } finally {
    busy.value = false;
  }
}

function applyQuickPrompt(text: string) {
  if (!canEdit.value || busy.value) return;
  draft.value = text;
  if (selectedWorkflowId.value || conversationId.value) {
    void submitComposer(text);
  }
}

function handleComposerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void submitComposer();
  }
}

async function loadOlderMessages() {
  const id = workspaceId.value;
  const selectedId = conversationId.value;
  if (!id || !selectedId || historyBusy.value || !moreHistory.value) return;
  historyBusy.value = true;
  try {
    const nextPage = messagePage.value + 1;
    const result = await listAgentMessages(id, selectedId, nextPage);
    if (workspaceId.value !== id || conversationId.value !== selectedId) return;
    const existing = new Set(messages.value.map((message) => message.id));
    messages.value = [
      ...result.items.filter((message) => !existing.has(message.id)),
      ...messages.value,
    ];
    messagePage.value = nextPage;
    messageTotal.value = result.total;
  } catch (error) {
    actionError.value = errorText(error, '无法加载更早的消息。');
  } finally {
    historyBusy.value = false;
  }
}

async function decideApproval(approval: Approval, decision: 'approve' | 'reject') {
  const id = workspaceId.value;
  if (!id || !canEdit.value || busy.value || approval.status !== 'pending') return;
  busy.value = true;
  actionError.value = '';
  try {
    await apiRequest(
      `/workspaces/${encodeURIComponent(id)}/approvals/${encodeURIComponent(approval.id)}/${decision}`,
      {
        method: 'POST',
        body: JSON.stringify(decision === 'reject' ? { reason: '用户在 Agent 会话中拒绝。' } : {}),
      },
    );
    const page = await listAgentMessages(id, conversationId.value!, 1);
    messages.value = page.items;
    messageTotal.value = page.total;
    const latest = [...page.items].reverse().find((message) => message.runId);
    if (latest) activeRunId.value = latest.runId;
    if (activeRunId.value) await loadRunDetails(id, activeRunId.value, loadVersion, true);
  } catch (error) {
    actionError.value = errorText(error, '审批操作失败。');
  } finally {
    busy.value = false;
  }
}

async function cancelRun() {
  const id = workspaceId.value;
  const runId = activeRunId.value;
  if (!id || !runId || !canCancel.value || busy.value) return;
  busy.value = true;
  try {
    await apiRequest(
      `/workspaces/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/cancel`,
      { method: 'POST' },
    );
  } catch (error) {
    actionError.value = errorText(error, '取消运行失败。');
  } finally {
    busy.value = false;
  }
}

function debugUrl(runId: string) {
  return {
    name: 'run-debug',
    query: { workspaceId: workspaceId.value ?? undefined, runId },
  };
}

function workflowUrl(workflowId: string) {
  return {
    name: 'workflow-editor',
    params: { workflowId },
    query: { workspaceId: workspaceId.value ?? undefined },
  };
}

async function loadMoreConversations() {
  const id = workspaceId.value;
  if (!id || listBusy.value || conversations.value.length >= conversationTotal.value) return;
  listBusy.value = true;
  try {
    const next = conversationPage.value + 1;
    const result = await listAgentConversations(id, next);
    if (id !== workspaceId.value) return;
    conversations.value = [...conversations.value, ...result.items];
    conversationPage.value = next;
    conversationTotal.value = result.total;
  } catch (error) {
    pageError.value = errorText(error, '无法加载更多会话。');
  } finally {
    listBusy.value = false;
  }
}

onBeforeUnmount(() => {
  clearRefreshTimer();
  if (copyResetTimer !== undefined) clearTimeout(copyResetTimer);
  streamController?.abort();
});
</script>

<template>
  <section class="agent-lab" aria-label="Agent 对话实验舱">
    <!-- 左栏：简洁会话栏（w-64 / 256px） -->
    <aside class="agent-sessions" aria-label="会话列表">
      <div class="agent-sessions__head">
        <h1>会话</h1>
        <button
          type="button"
          class="button button--primary sessions-new-btn"
          :disabled="!canEdit"
          @click="startNewConversationView"
        >
          <AppIcon name="plus" :size="14" />
          <span>新建</span>
        </button>
      </div>

      <p v-if="pageError" class="agent-notice agent-notice--error" role="alert">
        {{ pageError }}
      </p>

      <div v-if="!conversations.length && !listBusy" class="agent-sessions__empty">
        <span>暂无历史会话</span>
      </div>

      <nav class="agent-sessions__list" aria-label="历史会话">
        <button
          v-for="item in conversations"
          :key="item.id"
          type="button"
          class="session-card"
          :class="{ 'session-card--active': item.id === conversationId }"
          @click="workspaceId && updateRoute(workspaceId, item.id)"
        >
          <span class="session-card__title">{{ item.title || item.workflow.name }}</span>
          <div class="session-card__meta">
            <span class="session-wf-badge">{{ item.workflow.name }}</span>
            <span class="session-count-pill mono">
              {{
                item.id === conversationId ? `${messageTotal} 条` : formatTime(item.lastMessageAt)
              }}
            </span>
          </div>
        </button>
      </nav>

      <button
        v-if="conversations.length < conversationTotal"
        class="agent-load-more"
        type="button"
        :disabled="listBusy"
        @click="loadMoreConversations"
      >
        {{ listBusy ? '加载中…' : '加载更多' }}
      </button>

      <p v-if="!canEdit" class="agent-readonly-hint">只读成员仅可查看对话与遥测轨迹。</p>
    </aside>

    <!-- 主栏：中央对话舞台（flex-1） -->
    <main class="agent-stage">
      <!-- 顶部轻量栏 -->
      <header class="agent-stage__head">
        <div class="agent-stage__identity">
          <h2>{{ selectedConversation?.title || '新对话' }}</h2>
          <span v-if="selectedConversation || activeWorkflowChoice" class="stage-wf-pill">
            <AppIcon name="canvas" :size="12" />
            <span>{{
              selectedConversation?.workflow.name || activeWorkflowChoice?.workflowName
            }}</span>
          </span>
          <span v-if="activeRunId" class="stage-status-chip" :data-status="activeRunStatus">
            <span class="stage-status-dot" aria-hidden="true" />
            <span>{{ statusLabel(activeRunStatus) }}</span>
          </span>
        </div>

        <button
          type="button"
          class="telemetry-toggle-btn"
          :class="{ 'telemetry-toggle-btn--active': drawerOpen }"
          :aria-expanded="drawerOpen"
          @click="toggleHeaderDrawer"
        >
          <AppIcon name="pulse" :size="14" />
          <span>执行遥测详情</span>
          <span v-if="headerStepCount > 0" class="telemetry-count-badge mono">{{
            headerStepCount
          }}</span>
        </button>
      </header>

      <div v-if="actionError" class="agent-notice agent-notice--error" role="alert">
        {{ actionError }}
      </div>

      <!-- 中央内容：空状态引导 或 对话消息流 -->
      <div v-if="!conversationId" class="agent-empty-stage">
        <!-- 无可用工作流时的引导卡 -->
        <div v-if="!listBusy && !workflowChoices.length" class="agent-no-workflow-card">
          <div class="agent-hero-mascot">
            <span class="agent-hero-mascot__halo" aria-hidden="true" />
            <MascotAvatar :size="60" />
          </div>
          <h3>当前空间尚无可用的 Agent 工作流</h3>
          <p>请先在空间画布中配置包含 Agent 节点的工作流并发布，即可在此开展对话与轨迹测试。</p>
          <button
            type="button"
            class="button button--primary"
            @click="router.push('/')"
          >
            <span>前往画布发布工作流</span>
            <AppIcon name="arrow-right" :size="14" />
          </button>
        </div>

        <!-- 有工作流时的轻量迎宾舞台 -->
        <div v-else class="agent-welcome-hero">
          <div class="agent-hero-mascot">
            <span class="agent-hero-mascot__halo" aria-hidden="true" />
            <MascotAvatar :size="64" />
          </div>
          <h3>准备就绪，开始 Agent 对话实验</h3>
          <p>在下方选择目标工作流并输入测试指令，发送即自动创建会话并呈现推理轨迹</p>
          <div class="quick-prompts" aria-label="快捷测试指令">
            <button
              v-for="prompt in quickPrompts"
              :key="prompt"
              type="button"
              class="quick-prompt-pill"
              :disabled="!canEdit || busy || !selectedWorkflowId"
              @click="applyQuickPrompt(prompt)"
            >
              <AppIcon name="sparkles" :size="13" />
              <span>{{ prompt }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 消息流（内嵌推理与工具调用折叠手风琴） -->
      <div v-else ref="messagesPane" class="agent-messages" @scroll="onMessagesScroll">
        <div class="agent-messages__inner">
          <button
            v-if="moreHistory"
            type="button"
            class="agent-load-more"
            :disabled="historyBusy"
            @click="loadOlderMessages"
          >
            {{ historyBusy ? '加载中…' : '加载更早消息' }}
          </button>

          <div
            v-for="message in messages"
            :key="message.id"
            class="message-turn"
            :class="`message-turn--${message.role}`"
          >
            <!-- AI 回复气泡上方内嵌：Reasoning & Tool Accordion（默认收起，按需点击展开） -->
            <section
              v-if="message.role === 'assistant' && message.runId"
              class="reasoning-accordion"
              :class="{
                'reasoning-accordion--running': getRunSummaryStats(
                  message.runId,
                  messageStatus(message),
                ).running,
              }"
              aria-label="推理与工具调用轨迹"
            >
              <button
                type="button"
                class="reasoning-accordion__head"
                :aria-expanded="isAccordionOpen(message.runId)"
                @click="toggleAccordion(message.runId, isAccordionOpen(message.runId))"
              >
                <span
                  v-if="getRunSummaryStats(message.runId, messageStatus(message)).running"
                  class="reasoning-spinner"
                  aria-hidden="true"
                />
                <AppIcon
                  v-else
                  :name="
                    getRunSummaryStats(message.runId, messageStatus(message)).status === 'failed'
                      ? 'alert'
                      : 'sparkles'
                  "
                  :size="14"
                  class="reasoning-head-icon"
                />
                <span class="reasoning-accordion__summary">
                  {{ getRunSummaryStats(message.runId, messageStatus(message)).liveHeadline }}
                </span>
                <AppIcon
                  name="chevron-down"
                  :size="14"
                  class="reasoning-accordion__chevron"
                  :class="{
                    'reasoning-accordion__chevron--open': isAccordionOpen(message.runId),
                  }"
                />
              </button>

              <Transition name="accordion-drop">
                <div v-if="isAccordionOpen(message.runId)" class="reasoning-accordion__body">
                  <div
                    v-if="getRunSummaryStats(message.runId, messageStatus(message)).steps.length"
                    class="reasoning-timeline"
                  >
                    <div
                      v-for="(step, idx) in getRunSummaryStats(
                        message.runId,
                        messageStatus(message),
                      ).steps"
                      :key="step.id"
                      class="reasoning-step-row"
                      :class="`reasoning-step-row--${step.status}`"
                    >
                      <span class="reasoning-step-node" aria-hidden="true" />
                      <GeometricBadge :icon="step.icon" :tone="step.tone" size="xs" />
                      <div class="reasoning-step-main">
                        <strong>{{ step.title }}</strong>
                        <span class="reasoning-step-chip mono">{{ step.summary }}</span>
                      </div>
                      <span v-if="step.durationMs !== null" class="reasoning-step-latency mono">
                        {{ formatDuration(step.durationMs) }}
                      </span>
                      <button
                        type="button"
                        class="reasoning-json-link"
                        @click="openStepDrawer(message.runId!, idx)"
                      >
                        <span>查看 JSON</span>
                        <AppIcon name="arrow-right" :size="12" />
                      </button>
                    </div>
                  </div>
                  <p v-else class="reasoning-empty-note">
                    {{
                      getRunSummaryStats(message.runId, messageStatus(message)).running
                        ? '正在等待首个执行步骤回报…'
                        : '暂无可展开的步骤明细，点击右上角「执行遥测详情」查看。'
                    }}
                  </p>
                </div>
              </Transition>
            </section>

            <!-- 消息气泡主体 -->
            <article class="agent-bubble" :class="`agent-bubble--${message.role}`">
              <div class="agent-bubble__meta">
                <strong>{{ message.role === 'user' ? '你' : 'Agent' }}</strong>
                <span class="mono">{{ formatTime(message.createdAt) }}</span>
              </div>
              <SafeMarkdown
                v-if="message.role === 'assistant' && message.content"
                :source="message.content"
              />
              <p
                v-else-if="
                  message.role === 'assistant' && messageStatus(message) === 'waiting_approval'
                "
                class="agent-bubble__pending"
              >
                高风险工具调用等待人工审批，请在下方审批卡中确认放行或拒绝。
              </p>
              <p
                v-else-if="
                  message.role === 'assistant' &&
                  ['queued', 'running'].includes(messageStatus(message))
                "
                class="agent-bubble__pending"
              >
                {{
                  messageStatus(message) === 'queued'
                    ? '运行已排队，等待 Worker 调度…'
                    : '正在生成回答…'
                }}
              </p>
              <p
                v-else-if="message.role === 'assistant' && message.errorCode"
                class="agent-bubble__error"
              >
                {{ message.errorCode }}：运行未能生成回答，可查看上方步骤或遥测详情。
              </p>
              <p v-else class="agent-bubble__plain">{{ message.content }}</p>
            </article>
          </div>

          <div v-if="busy && !messages.length" class="agent-loading-note">正在提交运行…</div>
        </div>
      </div>

      <!-- 高风险人工审批卡（仅等待审批时浮现于输入舱上方） -->
      <div v-if="visibleApprovals.length" class="agent-approval-stack">
        <article
          v-for="approval in visibleApprovals"
          :key="approval.id"
          class="agent-approval-card"
        >
          <div class="agent-approval-card__head">
            <div class="agent-approval-card__title">
              <GeometricBadge icon="shield" tone="rose" size="xs" />
              <strong>高风险工具审批 · {{ approval.toolName }}</strong>
            </div>
            <span class="approval-status-pill" :data-status="approval.status">{{
              statusLabel(approval.status)
            }}</span>
          </div>
          <pre class="approval-json mono">{{ safeTraceSummary(approval.parameters) }}</pre>
          <div v-if="approval.status === 'pending' && canEdit" class="agent-approval-card__actions">
            <button
              type="button"
              class="button button--primary button--sm"
              :disabled="busy"
              @click="decideApproval(approval, 'approve')"
            >
              <AppIcon name="check" :size="13" />
              <span>批准放行</span>
            </button>
            <button
              type="button"
              class="button button--danger button--sm"
              :disabled="busy"
              @click="decideApproval(approval, 'reject')"
            >
              <AppIcon name="x" :size="13" />
              <span>拦截拒绝</span>
            </button>
          </div>
        </article>
      </div>

      <!-- 单层悬浮底部输入舱（消除双层套框） -->
      <footer class="unified-composer">
        <!-- 第一行：紧凑型自定义 TactileSelect 工作流选择器（w-48 / h-8 / rounded-lg） -->
        <div class="unified-composer__top">
          <div class="composer-workflow-select">
            <TactileSelect
              id="agent-composer-workflow"
              v-model="composerWorkflowId"
              :options="workflowSelectOptions"
              size="sm"
              variant="surface"
              placement="top"
              :disabled="!canEdit || Boolean(conversationId) || !workflowSelectOptions.length"
              :placeholder="workflowSelectOptions.length ? '选择目标工作流' : '暂无可用工作流'"
              aria-label="选择目标 Agent 工作流"
            />
          </div>
        </div>

        <!-- 第二行：自适应文本输入与蓝色触感发送按钮水平对齐 -->
        <div class="unified-composer__input-row">
          <textarea
            v-model="draft"
            rows="1"
            maxlength="16000"
            class="unified-composer__textarea"
            :disabled="
              !canEdit ||
              busy ||
              (Boolean(conversationId) && isRunActive) ||
              (!conversationId && !selectedWorkflowId)
            "
            :placeholder="
              !canEdit
                ? '只读成员不能发送消息'
                : !conversationId && !selectedWorkflowId
                  ? '请先配置并发布包含 Agent 节点的工作流'
                  : '输入消息并按 Enter 发送（Shift + Enter 换行）…'
            "
            aria-label="输入 Agent 消息"
            @keydown="handleComposerKeydown"
          />

          <div class="unified-composer__actions">
            <button
              v-if="canCancel"
              type="button"
              class="button button--secondary composer-action-btn"
              :disabled="busy"
              @click="cancelRun"
            >
              停止
            </button>
            <button
              type="button"
              class="button button--primary composer-action-btn"
              :disabled="
                !canEdit ||
                busy ||
                !draft.trim() ||
                (Boolean(conversationId) && isRunActive) ||
                (!conversationId && !selectedWorkflowId)
              "
              @click="submitComposer()"
            >
              <AppIcon name="send" :size="14" />
              <span>{{ busy ? '发送中…' : '发送' }}</span>
            </button>
          </div>
        </div>
      </footer>
    </main>

    <!-- 右侧按需滑出遥测抽屉（w-96 / 384px，默认隐藏） -->
    <Transition name="drawer-slide">
      <aside v-if="drawerOpen" class="telemetry-drawer" aria-label="执行遥测详情抽屉">
        <div class="telemetry-drawer__head">
          <div>
            <h3>执行遥测详情</h3>
            <span v-if="currentTelemetryRunId" class="telemetry-drawer__run mono">
              {{ currentTelemetryRunId.slice(0, 12) }}
            </span>
          </div>
          <button
            type="button"
            class="telemetry-drawer__close"
            aria-label="关闭执行遥测详情"
            @click="drawerOpen = false"
          >
            <AppIcon name="x" :size="15" />
          </button>
        </div>

        <div v-if="currentTelemetryRunId" class="telemetry-drawer__links">
          <RouterLink :to="debugUrl(currentTelemetryRunId)">完整运行调试</RouterLink>
          <RouterLink
            v-if="selectedConversation"
            :to="workflowUrl(selectedConversation.workflowId)"
          >
            打开工作流画布
          </RouterLink>
        </div>

        <template v-if="drawerSteps.length && selectedDrawerStep">
          <!-- #1 ~ #N 步骤切换胶囊 -->
          <div class="drawer-step-pills" role="tablist" aria-label="执行步骤切换">
            <button
              v-for="(step, idx) in drawerSteps"
              :key="step.id"
              type="button"
              role="tab"
              class="drawer-step-pill mono"
              :class="{ 'drawer-step-pill--active': idx === drawerStepIndex }"
              :aria-selected="idx === drawerStepIndex"
              @click="drawerStepIndex = idx"
            >
              #{{ step.index }}
            </button>
          </div>

          <!-- 当前步骤标题 -->
          <div class="drawer-step-banner">
            <GeometricBadge
              :icon="selectedDrawerStep.icon"
              :tone="selectedDrawerStep.tone"
              size="sm"
            />
            <div class="drawer-step-banner__copy">
              <strong>{{ selectedDrawerStep.title }}</strong>
              <span class="mono">{{ selectedDrawerStep.summary }}</span>
            </div>
          </div>

          <!-- 3 项紧凑指标条：状态 / 耗时 / 属性 -->
          <div class="drawer-metrics-strip">
            <div class="drawer-metric-cell">
              <span>状态</span>
              <strong :data-status="selectedDrawerStep.status">{{
                statusLabel(selectedDrawerStep.status)
              }}</strong>
            </div>
            <div class="drawer-metric-cell">
              <span>耗时</span>
              <strong class="mono">{{ formatDuration(selectedDrawerStep.durationMs) }}</strong>
            </div>
            <div class="drawer-metric-cell">
              <span>属性</span>
              <strong>{{ selectedDrawerStep.attribute }}</strong>
            </div>
          </div>

          <p v-if="selectedDrawerStep.errorCode" class="agent-notice agent-notice--error">
            {{ selectedDrawerStep.errorCode }}
          </p>

          <!-- INPUT 代码卡片 -->
          <section class="drawer-code-card">
            <div class="drawer-code-card__head">
              <span class="mono">INPUT</span>
              <button
                type="button"
                class="drawer-copy-btn"
                @click="copyJsonBlock('input', selectedDrawerStep.input)"
              >
                <AppIcon :name="copiedBlock === 'input' ? 'check' : 'copy'" :size="12" />
                <span>{{ copiedBlock === 'input' ? '已复制' : '复制' }}</span>
              </button>
            </div>
            <pre class="drawer-code-card__pre mono">{{
              formatJsonBlock(selectedDrawerStep.input)
            }}</pre>
          </section>

          <!-- OUTPUT 代码卡片 -->
          <section class="drawer-code-card">
            <div class="drawer-code-card__head">
              <span class="mono">OUTPUT</span>
              <button
                type="button"
                class="drawer-copy-btn"
                @click="copyJsonBlock('output', selectedDrawerStep.output)"
              >
                <AppIcon :name="copiedBlock === 'output' ? 'check' : 'copy'" :size="12" />
                <span>{{ copiedBlock === 'output' ? '已复制' : '复制' }}</span>
              </button>
            </div>
            <pre class="drawer-code-card__pre mono">{{
              formatJsonBlock(selectedDrawerStep.output)
            }}</pre>
          </section>
        </template>

        <div v-else class="drawer-empty-state">
          <GeometricBadge icon="pulse" tone="neutral" size="md" />
          <p>发送消息后，点击任意推理步骤的「查看 JSON →」即可在此检视输入与输出载荷。</p>
        </div>
      </aside>
    </Transition>
  </section>
</template>

<style scoped lang="scss">
.agent-lab {
  position: relative;
  display: flex;
  gap: 16px;
  height: min(780px, calc(100vh - 196px));
  min-height: 580px;
  color: var(--af-color-text);
}

/* 左栏：会话栏 w-64 (256px) */
.agent-sessions {
  width: 256px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 24px;
  background: #ffffff;
  box-shadow: var(--af-shadow-card);
  overflow: hidden;
}

.agent-sessions__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;

  h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--af-color-text);
  }
}

.sessions-new-btn {
  height: 32px;
  min-height: 32px;
  padding: 0 11px;
  border-radius: 10px;
  font-size: 12.5px;
}

.agent-sessions__empty {
  padding: 24px 12px;
  text-align: center;
  color: var(--af-color-text-subtle);
  font-size: 12.5px;
}

.agent-sessions__list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  padding-right: 2px;
}

.session-card {
  display: grid;
  gap: 6px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    transform 160ms var(--af-ease-spring);

  &:hover {
    background: var(--af-color-surface-muted);
  }
}

.session-card--active {
  border-color: var(--af-color-primary-soft-border);
  background: var(--af-color-primary-soft);
}

.session-card__title {
  color: var(--af-color-text);
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-card__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.session-wf-badge {
  max-width: 138px;
  padding: 2px 7px;
  border-radius: 7px;
  background: rgba(24, 24, 27, 0.05);
  color: var(--af-color-text-muted);
  font-size: 11px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-count-pill {
  color: var(--af-color-text-subtle);
  font-size: 11px;
  white-space: nowrap;
}

.agent-load-more {
  align-self: center;
  padding: 5px 12px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface);
  color: var(--af-color-text-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;

  &:hover:not(:disabled) {
    color: var(--af-color-primary-hover);
    border-color: var(--af-color-primary-soft-border);
  }
}

.agent-readonly-hint {
  margin: 0;
  color: var(--af-color-text-subtle);
  font-size: 11.5px;
}

/* 右侧对话主面板 flex-1：恢复等高白色圆角 Bento 卡片容器（rounded-3xl） */
.agent-stage {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 24px;
  background: #ffffff;
  box-shadow: var(--af-shadow-card);
  overflow: hidden;
}

.agent-stage__head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 22px;
  border-bottom: 1px solid #f4f4f5;
  background: #ffffff;
}

.agent-stage__identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;

  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--af-color-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.stage-wf-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border: 1px solid var(--af-color-border);
  border-radius: var(--af-radius-pill);
  background: var(--af-color-canvas);
  color: var(--af-color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.stage-status-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-muted);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.stage-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
}

.stage-status-chip[data-status='running'],
.stage-status-chip[data-status='queued'] {
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
}

.stage-status-chip[data-status='succeeded'] {
  background: var(--af-color-success-soft);
  color: var(--af-color-success-border);
}

.stage-status-chip[data-status='failed'] {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger-border);
}

.stage-status-chip[data-status='waiting_approval'] {
  background: var(--af-color-warning-soft);
  color: var(--af-color-warning-border);
}

.telemetry-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--af-color-border);
  border-radius: 11px;
  background: var(--af-color-surface);
  color: var(--af-color-text-secondary);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: var(--af-color-surface-muted);
    color: var(--af-color-text);
  }
}

.telemetry-toggle-btn--active {
  border-color: var(--af-color-primary-soft-border);
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
}

.telemetry-count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 19px;
  height: 19px;
  padding: 0 5px;
  border-radius: 6px;
  background: #f4f4f5;
  color: #18181b;
  font-size: 11px;
  font-weight: 700;
}

.agent-notice {
  width: min(768px, calc(100% - 40px));
  margin: 12px auto 0;
  padding: 10px 14px;
  border-radius: 12px;
  font-size: 12.5px;
  font-weight: 500;
}

.agent-notice--error {
  border: 1px solid var(--af-color-danger-soft-border);
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger-border);
}

/* 空状态舞台（直接平铺在点阵背景上，max-w-3xl 居中） */
.agent-empty-stage {
  flex: 1;
  min-height: 0;
  width: 100%;
  max-width: 768px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px 8px;
  background: transparent;
}

.agent-welcome-hero,
.agent-no-workflow-card {
  max-width: 448px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 12px;

  h3 {
    margin: 4px 0 0;
    font-size: 18px;
    font-weight: 700;
    color: var(--af-color-text);
    letter-spacing: -0.02em;
  }

  p {
    margin: 0;
    font-size: 13px;
    color: var(--af-color-text-muted);
    line-height: 1.6;
  }
}

.agent-hero-mascot {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.agent-hero-mascot__halo {
  position: absolute;
  width: 82px;
  height: 82px;
  border-radius: 999px;
  background: radial-gradient(circle, rgba(139, 92, 246, 0.16), transparent 70%);
}

.quick-prompts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}

.quick-prompt-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  border: 1px solid var(--af-color-border);
  border-bottom: 2px solid var(--af-color-border-strong);
  border-radius: var(--af-radius-pill);
  background: #ffffff;
  color: var(--af-color-text-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    transform 160ms var(--af-ease-spring),
    border-color 140ms ease,
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    transform: translateY(-1px);
    border-color: var(--af-color-primary-soft-border);
    background: var(--af-color-primary-soft);
    color: var(--af-color-primary-hover);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

/* 消息流与内嵌推理手风琴（max-w-3xl 居中阅读容器） */
.agent-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 4px 16px;
}

.agent-messages__inner {
  width: 100%;
  max-width: 768px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.message-turn {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 86%;
}

.message-turn--user {
  align-self: flex-end;
  align-items: flex-end;
}

.message-turn--assistant {
  align-self: flex-start;
  width: min(680px, 100%);
}

/* Reasoning & Tool Accordion（纯白轻卡片浮于点阵背景之上） */
.reasoning-accordion {
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 16px;
  background: #ffffff;
  box-shadow: 0 2px 8px -2px rgba(24, 24, 27, 0.04);
  overflow: hidden;
  transition: border-color 160ms ease;
}

.reasoning-accordion--running {
  border-color: rgba(59, 130, 246, 0.35);
  background: linear-gradient(180deg, rgba(239, 246, 255, 0.55) 0%, #faf9f6 100%);
}

.reasoning-accordion__head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 14px;
  border: 0;
  background: transparent;
  color: var(--af-color-text-secondary);
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;

  &:hover {
    color: var(--af-color-text);
  }
}

.reasoning-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid rgba(24, 24, 27, 0.18);
  border-top-color: #18181b;
  border-radius: 999px;
  flex-shrink: 0;
  animation: reasoningSpin 0.85s linear infinite;
}

@keyframes reasoningSpin {
  to {
    transform: rotate(360deg);
  }
}

.reasoning-head-icon {
  color: #7c3aed;
  flex-shrink: 0;
}

.reasoning-accordion__summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reasoning-accordion__chevron {
  color: var(--af-color-text-subtle);
  flex-shrink: 0;
  transition: transform 200ms var(--af-ease-spring);
}

.reasoning-accordion__chevron--open {
  transform: rotate(180deg);
}

.reasoning-accordion__body {
  padding: 4px 14px 12px;
  border-top: 1px solid rgba(228, 226, 221, 0.7);
}

.reasoning-timeline {
  position: relative;
  display: grid;
  gap: 6px;
  padding-left: 16px;
  margin-top: 6px;
}

.reasoning-timeline::before {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 5px;
  width: 2px;
  border-radius: 999px;
  background: #e4e4e7;
}

.reasoning-step-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 11px;
  transition: background-color 140ms ease;

  &:hover {
    background: rgba(255, 255, 255, 0.92);
  }
}

.reasoning-step-node {
  position: absolute;
  left: -14px;
  width: 8px;
  height: 8px;
  border: 2px solid #ffffff;
  border-radius: 999px;
  background: #a1a1aa;
}

.reasoning-step-row--succeeded .reasoning-step-node,
.reasoning-step-row--approved .reasoning-step-node {
  background: #15803d;
}

.reasoning-step-row--running .reasoning-step-node {
  background: #18181b;
  box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.16);
}

.reasoning-step-row--waiting_approval .reasoning-step-node {
  background: #b45309;
}

.reasoning-step-row--failed .reasoning-step-node {
  background: #f43f5e;
}

.reasoning-step-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;

  strong {
    color: var(--af-color-text);
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
  }
}

.reasoning-step-chip {
  padding: 1px 7px;
  border-radius: 6px;
  background: rgba(24, 24, 27, 0.05);
  color: var(--af-color-text-muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reasoning-step-latency {
  color: var(--af-color-text-subtle);
  font-size: 11px;
  white-space: nowrap;
}

.reasoning-json-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--af-color-text-muted);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &:hover {
    border-color: var(--af-color-primary-soft-border);
    background: var(--af-color-primary-soft);
    color: var(--af-color-primary-hover);
  }
}

.reasoning-empty-note {
  margin: 8px 0 0;
  color: var(--af-color-text-subtle);
  font-size: 12px;
}

/* 消息气泡 */
.agent-bubble {
  padding: 13px 16px;
  border-radius: 18px;
  font-size: 13.5px;
  line-height: 1.65;
}

.agent-bubble--user {
  background: #18181b;
  color: #ffffff;
  border-bottom-right-radius: 6px;

  .agent-bubble__meta {
    color: rgba(255, 255, 255, 0.65);
  }
}

.agent-bubble--assistant {
  border: 1px solid var(--af-color-border);
  background: #ffffff;
  color: var(--af-color-text);
  border-bottom-left-radius: 6px;
}

.agent-bubble__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--af-color-text-subtle);
}

.agent-bubble__plain,
.agent-bubble__pending,
.agent-bubble__error {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.agent-bubble__pending {
  color: var(--af-color-text-muted);
}

.agent-bubble__error {
  color: var(--af-color-danger-border);
}

.agent-loading-note {
  color: var(--af-color-text-subtle);
  font-size: 12.5px;
}

/* 审批栈（max-w-3xl 居中） */
.agent-approval-stack {
  width: 100%;
  max-width: 768px;
  margin: 0 auto 10px;
  display: grid;
  gap: 8px;
}

.agent-approval-card {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--af-color-danger-soft-border);
  border-radius: 14px;
  background: #fff1f2;
}

.agent-approval-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.agent-approval-card__title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.approval-status-pill {
  padding: 2px 8px;
  border-radius: var(--af-radius-pill);
  background: #ffffff;
  color: var(--af-color-danger-border);
  font-size: 11px;
  font-weight: 700;
}

.approval-json {
  margin: 0;
  padding: 8px 10px;
  border-radius: 10px;
  background: #ffffff;
  font-size: 11.5px;
  max-height: 110px;
  overflow: auto;
}

.agent-approval-card__actions {
  display: flex;
  gap: 8px;
}

/* 单层圆角底部输入舱（嵌入白色主面板底部，保留简洁留白） */
.unified-composer {
  width: min(768px, calc(100% - 40px));
  margin: 0 auto 18px;
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 16px;
  background: #faf9f6;
  box-shadow: 0 2px 8px -2px rgba(24, 24, 27, 0.04);
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    box-shadow 140ms ease;

  &:focus-within {
    background: #ffffff;
    border-color: #18181b;
    box-shadow: 0 0 0 1px #18181b;
  }
}

.unified-composer__top {
  display: flex;
  align-items: center;
}

.composer-workflow-select {
  width: 192px;
  max-width: 100%;
}

.composer-workflow-select :deep(.tactile-select__trigger) {
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  font-size: 12.5px;
}

.unified-composer__input-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.unified-composer__textarea {
  flex: 1;
  min-width: 0;
  min-height: 36px;
  max-height: 120px;
  padding: 7px 4px;
  border: 0;
  background: transparent;
  color: var(--af-color-text);
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.5;
  resize: none;
  outline: none;

  &::placeholder {
    color: var(--af-color-text-subtle);
  }
}

.unified-composer__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.composer-action-btn {
  height: 36px;
  min-height: 36px;
  padding: 0 14px;
  border-radius: 11px;
  font-size: 13px;
}

/* 右侧按需滑出遥测抽屉（w-96 / 384px） */
.telemetry-drawer {
  width: 384px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  border: 1px solid var(--af-color-border);
  border-radius: 22px;
  background: var(--af-color-surface);
  box-shadow: 0 16px 40px -12px rgba(24, 24, 27, 0.12);
  overflow-y: auto;
}

.telemetry-drawer__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;

  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--af-color-text);
  }
}

.telemetry-drawer__run {
  color: var(--af-color-text-subtle);
  font-size: 11px;
}

.telemetry-drawer__close {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--af-color-text-muted);
  cursor: pointer;

  &:hover {
    background: var(--af-color-surface-muted);
    color: var(--af-color-text);
  }
}

.telemetry-drawer__links {
  display: flex;
  gap: 12px;
  font-size: 12px;

  a {
    color: var(--af-color-primary-hover);
    font-weight: 600;
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }
}

.drawer-step-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.drawer-step-pill {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--af-color-border);
  border-radius: 9px;
  background: var(--af-color-canvas);
  color: var(--af-color-text-secondary);
  font-size: 11.5px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;

  &:hover {
    border-color: #d4d4d8;
    color: var(--af-color-text);
  }
}

.drawer-step-pill--active {
  border-color: #18181b;
  background: #f4f4f5;
  color: #18181b;
}

.drawer-step-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--af-color-border);
  border-radius: 14px;
  background: var(--af-color-canvas);
}

.drawer-step-banner__copy {
  display: grid;
  gap: 2px;
  min-width: 0;

  strong {
    font-size: 13px;
    color: var(--af-color-text);
  }

  span {
    font-size: 11px;
    color: var(--af-color-text-subtle);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.drawer-metrics-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.drawer-metric-cell {
  display: grid;
  gap: 3px;
  padding: 9px 10px;
  border: 1px solid var(--af-color-border);
  border-radius: 12px;
  background: #ffffff;

  span {
    color: var(--af-color-text-subtle);
    font-size: 10.5px;
    font-weight: 600;
  }

  strong {
    color: var(--af-color-text);
    font-size: 12.5px;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.drawer-code-card {
  border: 1px solid var(--af-color-border);
  border-radius: 14px;
  background: #faf9f6;
  overflow: hidden;
}

.drawer-code-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--af-color-border);
  background: #ffffff;

  span {
    color: var(--af-color-text-subtle);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
}

.drawer-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--af-color-border);
  border-radius: 7px;
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-secondary);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;

  &:hover {
    border-color: var(--af-color-primary-soft-border);
    color: var(--af-color-primary-hover);
  }
}

.drawer-code-card__pre {
  margin: 0;
  padding: 12px;
  max-height: 210px;
  overflow: auto;
  font-size: 11.5px;
  line-height: 1.55;
  color: #27272a;
  white-space: pre-wrap;
  word-break: break-word;
}

.drawer-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  padding: 24px 12px;
  color: var(--af-color-text-muted);
  font-size: 12.5px;

  p {
    margin: 0;
  }
}

/* 抽屉与手风琴弹簧过渡 */
.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition:
    opacity 200ms ease,
    transform 240ms var(--af-ease-spring);
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  opacity: 0;
  transform: translateX(18px);
}

.accordion-drop-enter-active,
.accordion-drop-leave-active {
  transition: opacity 160ms ease;
}

.accordion-drop-enter-from,
.accordion-drop-leave-to {
  opacity: 0;
}

@media (max-width: 1080px) {
  .agent-lab {
    flex-direction: column;
    height: auto;
    min-height: 0;
  }

  .agent-sessions {
    width: 100%;
    max-height: 220px;
  }

  .agent-stage {
    min-height: 540px;
  }

  .telemetry-drawer {
    width: 100%;
  }
}
</style>
