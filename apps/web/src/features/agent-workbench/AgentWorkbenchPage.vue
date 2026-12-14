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
import type { AgentTraceApproval, AgentTraceNodeRun, AgentTraceStep } from './agent-trace';

interface Approval extends AgentTraceApproval {
  toolName: string;
  riskCategory: string;
  parameters: unknown;
  expiresAt: string;
  decidedAt: string | null;
}

const route = useRoute();
const router = useRouter();
const workspaces = useWorkspaceStore();
const routeWorkspace = computed(() =>
  typeof route.query.workspaceId === 'string' ? route.query.workspaceId : null,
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
const traceNodes = ref<AgentTraceNodeRun[]>([]);
const approvals = ref<Approval[]>([]);
const selectedWorkflowId = ref('');
const draft = ref('');
const busy = ref(false);
const listBusy = ref(false);
const historyBusy = ref(false);
const createDialogOpen = ref(false);
const sidePanelOpen = ref(true);
const connection = ref('ended');
const activeRunId = ref<string | null>(null);
const activeRunStatus = ref('queued');
const pageError = ref('');
const actionError = ref('');
const messagesPane = ref<HTMLElement | null>(null);
const moreHistory = computed(() => messages.value.length < messageTotal.value);
const selectedConversation = computed(
  () => conversations.value.find((entry) => entry.id === conversationId.value) ?? null,
);
const canCancel = computed(
  () =>
    canEdit.value &&
    Boolean(activeRunId.value) &&
    ['queued', 'running', 'waiting_approval'].includes(activeRunStatus.value),
);
const visibleApprovals = computed(() =>
  approvals.value.filter((approval) => approval.runId === activeRunId.value),
);
const traceSteps = computed(() =>
  projectAgentTrace(activeRunId.value, traceNodes.value, approvals.value),
);

let loadVersion = 0;
let streamController: AbortController | null = null;
let streamKey = '';
let nearBottom = true;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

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

function stepProgress(step: AgentTraceStep): string {
  if (step.durationMs !== null) return `${step.durationMs} ms`;
  if (step.status === 'running') return '执行中';
  if (step.status === 'waiting_approval') return '等待审批';
  if (step.status === 'approved') return '审批通过';
  return '—';
}

function messageStatus(message: AgentConversationMessage): string {
  if (message.role === 'assistant' && message.runId === activeRunId.value)
    return activeRunStatus.value;
  return message.status;
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  );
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

async function loadConversationPage(id: string, version: number) {
  const result = await listAgentMessages(id, conversationId.value!, 1);
  if (version !== loadVersion) return;
  messages.value = result.items;
  messageTotal.value = result.total;
  messagePage.value = 1;
  const latestRun = [...result.items].reverse().find((message) => message.runId)?.runId ?? null;
  activeRunId.value = latestRun;
  scrollToBottom(true);
  if (latestRun) await loadRunDetails(id, latestRun, version);
  else {
    activeRunStatus.value = 'succeeded';
    traceNodes.value = [];
    approvals.value = [];
  }
}

async function loadRunDetails(id: string, runId: string, version: number) {
  try {
    const detail = await apiRequest<{ status: string; workflowId: string }>(
      `/workspaces/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`,
    );
    if (version !== loadVersion || activeRunId.value !== runId) return;
    activeRunStatus.value = detail.status;
    const [nodes, approvalPage] = await Promise.all([
      apiRequest<{ items: AgentTraceNodeRun[] }>(
        `/workspaces/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/nodes?view=full&pageSize=50`,
      ),
      apiRequest<{ items: Approval[] }>(
        `/workspaces/${encodeURIComponent(id)}/approvals?runId=${encodeURIComponent(runId)}&pageSize=50`,
      ),
    ]);
    if (version !== loadVersion || activeRunId.value !== runId) return;
    traceNodes.value = nodes.items;
    approvals.value = approvalPage.items;
    if (!['succeeded', 'failed', 'canceled'].includes(detail.status)) {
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
    if (version === loadVersion && activeRunId.value === runId) {
      traceNodes.value = nodes.items;
      approvals.value = approvalPage.items;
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
    traceNodes.value = [];
    approvals.value = [];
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

async function openCreateDialog() {
  actionError.value = '';
  const id = workspaceId.value;
  if (!id || !canEdit.value) return;
  try {
    workflowChoices.value = (await listAgentWorkflows(id)).items;
    selectedWorkflowId.value = workflowChoices.value[0]?.workflowId ?? '';
    createDialogOpen.value = true;
  } catch (error) {
    actionError.value = errorText(error, '无法读取可运行的 Agent 工作流。');
  }
}

async function createConversation() {
  const id = workspaceId.value;
  if (!id || !selectedWorkflowId.value || busy.value) return;
  busy.value = true;
  actionError.value = '';
  try {
    const created = await createAgentConversation(id, selectedWorkflowId.value);
    createDialogOpen.value = false;
    await router.push({
      name: 'agent-workbench',
      query: { workspaceId: id, conversationId: created.id },
    });
  } catch (error) {
    actionError.value = errorText(error, '无法创建会话。');
  } finally {
    busy.value = false;
  }
}

async function sendMessage() {
  const id = workspaceId.value;
  const selectedId = conversationId.value;
  const content = draft.value;
  if (!id || !selectedId || !content.trim() || !canEdit.value || busy.value) return;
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
    await loadRunDetails(id, result.run.runId, loadVersion);
  } catch (error) {
    actionError.value = errorText(error, '消息发送失败；输入内容仍保留，可以重试。');
  } finally {
    busy.value = false;
  }
}

function handleComposerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void sendMessage();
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
    await listAgentMessages(id, conversationId.value!, 1).then((page) => {
      messages.value = page.items;
      messageTotal.value = page.total;
      const latest = [...page.items].reverse().find((message) => message.runId);
      if (latest) activeRunId.value = latest.runId;
    });
    if (activeRunId.value) await loadRunDetails(id, activeRunId.value, loadVersion);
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
      {
        method: 'POST',
      },
    );
    await loadRunDetails(id, runId, loadVersion);
  } catch (error) {
    actionError.value = errorText(error, '取消请求未能提交。');
  } finally {
    busy.value = false;
  }
}

function debugUrl(runId: string) {
  return { name: 'run-debug', query: { workspaceId: workspaceId.value ?? '', runId } };
}

function workflowUrl(workflowId: string) {
  return {
    name: 'workflow-editor',
    params: { workflowId },
    query: { workspaceId: workspaceId.value ?? '' },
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
  streamController?.abort();
});
</script>

<template>
  <section class="agent-workbench" aria-label="Agent 会话工作台">
    <aside class="agent-workbench__sessions">
      <div class="agent-workbench__sessions-head">
        <div>
          <p class="eyebrow">Agent Workspace</p>
          <h1>会话</h1>
        </div>
        <button type="button" class="button-primary" :disabled="!canEdit" @click="openCreateDialog">
          新建
        </button>
      </div>
      <p v-if="workspace" class="agent-workbench__workspace">
        {{ workspace.name }} · {{ workspace.role }}
      </p>
      <p v-if="pageError" class="agent-workbench__notice agent-workbench__notice--error">
        {{ pageError }}
      </p>
      <div v-if="!conversations.length && !listBusy" class="agent-workbench__empty-list">
        <p>还没有会话</p>
        <button v-if="canEdit" type="button" class="button-link" @click="openCreateDialog">
          选择 Agent 工作流开始
        </button>
        <p v-else>此工作空间暂无可查看的会话。</p>
      </div>
      <nav class="agent-workbench__conversation-list" aria-label="历史会话">
        <button
          v-for="item in conversations"
          :key="item.id"
          type="button"
          class="agent-conversation-row"
          :class="{ 'agent-conversation-row--active': item.id === conversationId }"
          @click="workspaceId && updateRoute(workspaceId, item.id)"
        >
          <span class="agent-conversation-row__title">{{ item.title || item.workflow.name }}</span>
          <span class="agent-conversation-row__preview">{{
            item.latestMessage?.content || item.workflow.name
          }}</span>
          <span class="agent-conversation-row__time">{{ formatTime(item.lastMessageAt) }}</span>
        </button>
      </nav>
      <button
        v-if="conversations.length < conversationTotal"
        class="button-link agent-workbench__load-more"
        type="button"
        :disabled="listBusy"
        @click="loadMoreConversations"
      >
        {{ listBusy ? '加载中…' : '加载更多会话' }}
      </button>
      <p v-if="!canEdit" class="agent-workbench__readonly">只读成员可以查看消息与执行轨迹。</p>
    </aside>

    <main class="agent-workbench__chat">
      <header class="agent-workbench__chat-head">
        <div>
          <h2>{{ selectedConversation?.title || 'Agent 对话' }}</h2>
          <p>{{ selectedConversation?.workflow.name || '选择一个会话，查看其消息与运行' }}</p>
        </div>
        <div v-if="activeRunId" class="agent-workbench__run-state">
          <span class="status-dot" :class="`status-dot--${activeRunStatus}`" />
          <span>{{ statusLabel(activeRunStatus) }}</span>
          <span class="agent-workbench__connection">{{
            connection === 'connected'
              ? '实时连接'
              : connection === 'reconnecting'
                ? '正在重连'
                : ''
          }}</span>
        </div>
      </header>

      <div
        v-if="actionError"
        class="agent-workbench__notice agent-workbench__notice--error"
        role="alert"
      >
        {{ actionError }}
      </div>
      <div v-if="!conversationId" class="agent-workbench__welcome">
        <h3>从已配置的 Agent 工作流开始</h3>
        <p>消息会作为 Start 输入提交到现有工作流运行链路，并保留运行与工具轨迹。</p>
        <button v-if="canEdit" type="button" class="button-primary" @click="openCreateDialog">
          创建会话
        </button>
      </div>

      <div v-else ref="messagesPane" class="agent-workbench__messages" @scroll="onMessagesScroll">
        <button
          v-if="moreHistory"
          type="button"
          class="button-link"
          :disabled="historyBusy"
          @click="loadOlderMessages"
        >
          {{ historyBusy ? '加载中…' : '加载更早消息' }}
        </button>
        <article
          v-for="message in messages"
          :key="message.id"
          class="agent-message"
          :class="`agent-message--${message.role}`"
        >
          <div class="agent-message__meta">
            <strong>{{ message.role === 'user' ? '你' : 'Agent' }}</strong>
            <span>{{ formatTime(message.createdAt) }}</span>
            <span v-if="message.role === 'assistant'" class="agent-message__status">{{
              statusLabel(messageStatus(message))
            }}</span>
          </div>
          <SafeMarkdown
            v-if="message.role === 'assistant' && message.content"
            :source="message.content"
          />
          <p
            v-else-if="
              message.role === 'assistant' && messageStatus(message) === 'waiting_approval'
            "
            class="agent-message__pending"
          >
            Agent 已暂停，等待工具审批。请查看审批卡片并作出决定。
          </p>
          <p
            v-else-if="
              message.role === 'assistant' && ['queued', 'running'].includes(messageStatus(message))
            "
            class="agent-message__pending"
          >
            {{
              messageStatus(message) === 'queued'
                ? '运行已排队，等待 Worker。'
                : '工作流正在执行，回答会在 Agent 完成后显示。'
            }}
          </p>
          <p
            v-else-if="message.role === 'assistant' && message.errorCode"
            class="agent-message__failure"
          >
            {{ message.errorCode }}：运行没有生成回答。可查看右侧轨迹与运行详情。
          </p>
          <p v-else class="agent-message__body agent-message__body--plain">{{ message.content }}</p>
        </article>
        <div v-if="busy && !messages.length" class="agent-workbench__loading">正在提交…</div>
      </div>

      <footer v-if="conversationId" class="agent-workbench__composer-wrap">
        <div v-if="visibleApprovals.length" class="agent-approval-list">
          <article
            v-for="approval in visibleApprovals"
            :key="approval.id"
            class="agent-approval-card"
          >
            <div class="agent-approval-card__head">
              <strong>工具审批 · {{ approval.toolName }}</strong>
              <span class="agent-tag" :class="`agent-tag--${approval.status}`">{{
                statusLabel(approval.status)
              }}</span>
            </div>
            <p>
              风险级别：{{ approval.riskCategory }} · 有效至
              {{ new Date(approval.expiresAt).toLocaleString('zh-CN') }}
            </p>
            <pre>{{ safeTraceSummary(approval.parameters) }}</pre>
            <div
              v-if="approval.status === 'pending' && canEdit"
              class="agent-approval-card__actions"
            >
              <button
                type="button"
                class="button-primary"
                :disabled="busy"
                @click="decideApproval(approval, 'approve')"
              >
                批准并继续
              </button>
              <button
                type="button"
                class="button-secondary"
                :disabled="busy"
                @click="decideApproval(approval, 'reject')"
              >
                拒绝
              </button>
            </div>
            <p v-else-if="approval.status === 'pending'" class="agent-workbench__readonly">
              当前角色只能查看审批，不能决定。
            </p>
            <p v-else-if="approval.decidedAt" class="agent-workbench__muted">
              决定时间：{{ new Date(approval.decidedAt).toLocaleString('zh-CN') }}
            </p>
          </article>
        </div>
        <div class="agent-workbench__composer">
          <textarea
            v-model="draft"
            rows="3"
            maxlength="16000"
            :disabled="
              !canEdit ||
              busy ||
              ['queued', 'running', 'waiting_approval'].includes(activeRunStatus)
            "
            :placeholder="
              canEdit ? '输入消息…（Enter 发送，Shift + Enter 换行）' : '只读成员不能发送消息。'
            "
            aria-label="输入 Agent 消息"
            @keydown="handleComposerKeydown"
          />
          <div class="agent-workbench__composer-actions">
            <span>{{ draft.length.toLocaleString() }} / 16,000</span>
            <button
              v-if="canCancel"
              type="button"
              class="button-secondary"
              :disabled="busy"
              @click="cancelRun"
            >
              请求取消
            </button>
            <button
              type="button"
              class="button-primary"
              :disabled="
                !canEdit ||
                busy ||
                !draft.trim() ||
                ['queued', 'running', 'waiting_approval'].includes(activeRunStatus)
              "
              @click="sendMessage"
            >
              {{ busy ? '处理中…' : '发送' }}
            </button>
          </div>
        </div>
      </footer>
    </main>

    <aside v-if="sidePanelOpen" class="agent-workbench__trace">
      <div class="agent-workbench__trace-head">
        <div>
          <p class="eyebrow">Execution</p>
          <h2>执行轨迹</h2>
        </div>
        <button
          type="button"
          class="icon-button"
          aria-label="折叠执行轨迹"
          @click="sidePanelOpen = false"
        >
          ×
        </button>
      </div>
      <template v-if="activeRunId">
        <p class="agent-workbench__run-id">Run · {{ activeRunId }}</p>
        <div class="agent-workbench__trace-links">
          <RouterLink :to="debugUrl(activeRunId)">运行调试详情</RouterLink>
          <RouterLink v-if="selectedConversation" :to="workflowUrl(selectedConversation.workflowId)"
            >打开工作流画布</RouterLink
          >
        </div>
        <p v-if="!traceSteps.length" class="agent-workbench__muted">尚无已持久化的 Agent Step。</p>
        <ol v-else class="agent-trace-list">
          <li v-for="step in traceSteps" :key="step.id" class="agent-trace-step">
            <div class="agent-trace-step__head">
              <span class="agent-trace-step__index">{{ step.stepIndex + 1 }}</span>
              <strong>{{ step.kind === 'tool' ? step.toolName || '工具调用' : '模型调用' }}</strong>
              <span class="agent-tag" :class="`agent-tag--${step.status}`">{{
                statusLabel(step.status)
              }}</span>
            </div>
            <p v-if="step.kind === 'tool'" class="agent-trace-step__label">输入</p>
            <pre v-if="step.kind === 'tool'">{{ safeTraceSummary(step.input) }}</pre>
            <p v-if="step.kind === 'tool'" class="agent-trace-step__label">结果</p>
            <pre v-if="step.kind === 'tool' && step.output !== null">{{
              safeTraceSummary(step.output)
            }}</pre>
            <p v-if="step.kind === 'model'" class="agent-workbench__muted">
              模型响应已由运行账本保留；不在此处展开 Prompt 内容。
            </p>
            <p v-if="step.errorCode" class="agent-message__failure">{{ step.errorCode }}</p>
            <small
              >第 {{ step.attempt }} 次执行 · {{ stepProgress(step) }} ·
              {{ formatTime(step.startedAt) }}</small
            >
          </li>
        </ol>
      </template>
      <p v-else class="agent-workbench__muted">发送消息后，这里会显示真实的模型步骤和工具调用。</p>
    </aside>
    <button v-else class="agent-workbench__show-trace" type="button" @click="sidePanelOpen = true">
      显示执行轨迹
    </button>

    <div
      v-if="createDialogOpen"
      class="agent-dialog-backdrop"
      @click.self="createDialogOpen = false"
    >
      <section
        class="agent-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-dialog-title"
      >
        <h2 id="agent-dialog-title">新建 Agent 会话</h2>
        <label for="agent-workflow-choice">选择已配置 Agent 节点的工作流</label>
        <select id="agent-workflow-choice" v-model="selectedWorkflowId">
          <option v-for="item in workflowChoices" :key="item.workflowId" :value="item.workflowId">
            {{ item.applicationName }} / {{ item.workflowName }}
          </option>
        </select>
        <p v-if="!workflowChoices.length" class="agent-workbench__muted">
          当前工作空间没有可用于对话的工作流。工作流需包含 Agent 节点，且 Start 需要一个字符串输入。
        </p>
        <div class="agent-dialog__actions">
          <button type="button" class="button-secondary" @click="createDialogOpen = false">
            取消
          </button>
          <button
            type="button"
            class="button-primary"
            :disabled="busy || !selectedWorkflowId"
            @click="createConversation"
          >
            创建会话
          </button>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped lang="scss">
.agent-workbench {
  display: grid;
  grid-template-columns: minmax(210px, 250px) minmax(360px, 1fr) minmax(260px, 320px);
  min-height: min(760px, calc(100vh - 190px));
  overflow: hidden;
  border: 1px solid var(--af-color-border);
  border-radius: 12px;
  background: var(--af-color-surface);
  color: var(--af-color-text);
}
.agent-workbench__sessions,
.agent-workbench__trace {
  min-width: 0;
  padding: 18px;
  background: var(--af-color-surface);
}
.agent-workbench__sessions {
  border-right: 1px solid var(--af-color-border);
}
.agent-workbench__trace {
  border-left: 1px solid var(--af-color-border);
  overflow-y: auto;
}
.agent-workbench__sessions-head,
.agent-workbench__trace-head,
.agent-workbench__chat-head,
.agent-workbench__composer-actions,
.agent-approval-card__head,
.agent-approval-card__actions,
.agent-trace-step__head,
.agent-workbench__trace-links {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.agent-workbench h1,
.agent-workbench h2,
.agent-workbench h3,
.agent-workbench p {
  margin-top: 0;
}
.agent-workbench__sessions h1,
.agent-workbench__trace h2 {
  margin-bottom: 0;
  font-size: 19px;
}
.eyebrow {
  margin-bottom: 5px;
  color: var(--af-color-text-subtle);
  font-size: 10px;
  letter-spacing: 0.09em;
  text-transform: uppercase;
}
.agent-workbench__workspace,
.agent-workbench__muted,
.agent-workbench__readonly,
.agent-workbench__connection {
  color: var(--af-color-text-subtle);
  font-size: 12px;
}
.agent-workbench__workspace {
  margin: 16px 0 10px;
}
.agent-workbench__conversation-list {
  display: grid;
  gap: 5px;
  max-height: 58vh;
  overflow-y: auto;
}
.agent-conversation-row {
  position: relative;
  display: grid;
  gap: 5px;
  width: 100%;
  padding: 11px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.agent-conversation-row:hover,
.agent-conversation-row--active {
  background: var(--af-color-surface-muted);
}
.agent-conversation-row__title {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-conversation-row__preview {
  overflow: hidden;
  color: var(--af-color-text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-conversation-row__time {
  color: var(--af-color-text-subtle);
  font-size: 10px;
}
.agent-workbench__empty-list,
.agent-workbench__welcome {
  margin: auto;
  padding: 24px;
  color: var(--af-color-text-subtle);
  text-align: center;
}
.agent-workbench__chat {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
}
.agent-workbench__chat-head {
  min-height: 76px;
  padding: 15px 20px;
  border-bottom: 1px solid var(--af-color-border);
}
.agent-workbench__chat-head h2 {
  margin-bottom: 4px;
  font-size: 16px;
}
.agent-workbench__chat-head p {
  margin-bottom: 0;
  color: var(--af-color-text-subtle);
  font-size: 12px;
}
.agent-workbench__run-state {
  display: flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  font-size: 12px;
}
.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #94a3b8;
}
.status-dot--running {
  background: #3b82f6;
}
.status-dot--succeeded {
  background: #22a06b;
}
.status-dot--failed {
  background: #dc4c4c;
}
.status-dot--waiting_approval {
  background: #d99819;
}
.status-dot--queued {
  background: #818cf8;
}
.agent-workbench__messages {
  display: flex;
  min-height: 220px;
  flex: 1;
  flex-direction: column;
  gap: 18px;
  overflow-y: auto;
  padding: 20px clamp(14px, 3vw, 34px);
}
.agent-message {
  max-width: min(88%, 760px);
}
.agent-message--user {
  align-self: flex-end;
}
.agent-message--assistant {
  align-self: flex-start;
}
.agent-message__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  color: var(--af-color-text-subtle);
  font-size: 11px;
}
.agent-message__meta strong {
  color: var(--af-color-text);
}
.agent-message__body {
  padding: 12px 15px;
  border: 1px solid var(--af-color-border);
  border-radius: 10px;
  background: var(--af-color-surface);
  overflow-wrap: anywhere;
}
.agent-message--user .agent-message__body {
  background: var(--af-color-surface-muted);
}
.agent-message__body--plain {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.agent-message__pending,
.agent-message__failure {
  padding: 11px 13px;
  border-radius: 8px;
  background: var(--af-color-surface-muted);
  font-size: 13px;
}
.agent-message__failure {
  color: #b42318;
}
.agent-workbench__composer-wrap {
  display: grid;
  gap: 10px;
  padding: 12px 18px 18px;
  border-top: 1px solid var(--af-color-border);
}
.agent-workbench__composer {
  padding: 10px;
  border: 1px solid var(--af-color-border-strong);
  border-radius: 10px;
}
.agent-workbench__composer textarea {
  display: block;
  width: 100%;
  resize: vertical;
  border: 0;
  outline: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: 1.5;
}
.agent-workbench__composer-actions {
  justify-content: flex-end;
}
.agent-workbench__composer-actions span {
  margin-right: auto;
  color: var(--af-color-text-subtle);
  font-size: 11px;
}
.agent-approval-list {
  display: grid;
  gap: 9px;
}
.agent-approval-card {
  padding: 12px;
  border: 1px solid #e8cc8c;
  border-radius: 9px;
  background: #fffcf3;
}
.agent-approval-card p {
  margin: 8px 0;
  color: #68552c;
  font-size: 12px;
}
.agent-approval-card pre,
.agent-trace-step pre {
  max-height: 180px;
  overflow: auto;
  padding: 9px;
  border-radius: 7px;
  background: #f4f5f7;
  color: #334155;
  font-size: 10px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.agent-approval-card__actions {
  justify-content: flex-start;
  margin-top: 10px;
}
.agent-tag {
  padding: 3px 7px;
  border-radius: 999px;
  background: #edf0f4;
  color: #485568;
  font-size: 10px;
  white-space: nowrap;
}
.agent-tag--succeeded,
.agent-tag--approved {
  background: #e6f5ed;
  color: #176b45;
}
.agent-tag--failed,
.agent-tag--rejected,
.agent-tag--expired {
  background: #fbe9e7;
  color: #a52c25;
}
.agent-tag--waiting_approval,
.agent-tag--pending {
  background: #fff3d4;
  color: #885e04;
}
.agent-workbench__run-id {
  margin: 18px 0 8px;
  color: var(--af-color-text-subtle);
  font-size: 10px;
  overflow-wrap: anywhere;
}
.agent-workbench__trace-links {
  justify-content: flex-start;
  flex-wrap: wrap;
  font-size: 11px;
}
.agent-workbench__trace-links a {
  color: var(--af-color-primary);
  text-decoration: none;
}
.agent-trace-list {
  display: grid;
  gap: 10px;
  margin: 14px 0;
  padding: 0;
  list-style: none;
}
.agent-trace-step {
  padding: 10px;
  border: 1px solid var(--af-color-border);
  border-radius: 8px;
}
.agent-trace-step__head {
  align-items: flex-start;
}
.agent-trace-step__head strong {
  flex: 1;
  font-size: 12px;
}
.agent-trace-step__index {
  display: inline-grid;
  width: 19px;
  height: 19px;
  place-items: center;
  border-radius: 50%;
  background: var(--af-color-surface-muted);
  font-size: 10px;
}
.agent-trace-step__label {
  margin: 9px 0 4px;
  color: var(--af-color-text-subtle);
  font-size: 10px;
}
.agent-trace-step small {
  color: var(--af-color-text-subtle);
  font-size: 10px;
}
.agent-workbench__notice {
  margin: 10px 18px 0;
  padding: 9px 11px;
  border-radius: 7px;
  font-size: 12px;
}
.agent-workbench__notice--error {
  background: #fff0ee;
  color: #9c271d;
}
.agent-workbench__load-more {
  margin-top: 12px;
}
.button-primary,
.button-secondary,
.button-link,
.icon-button {
  border: 0;
  border-radius: 7px;
  cursor: pointer;
  font: inherit;
}
.button-primary {
  padding: 8px 12px;
  background: var(--af-color-primary);
  color: #fff;
  font-size: 12px;
}
.button-secondary {
  padding: 8px 11px;
  border: 1px solid var(--af-color-border);
  background: var(--af-color-surface);
  color: inherit;
  font-size: 12px;
}
.button-link {
  padding: 5px;
  background: transparent;
  color: var(--af-color-primary);
  font-size: 12px;
}
.icon-button {
  width: 28px;
  height: 28px;
  background: transparent;
  font-size: 20px;
}
.button-primary:disabled,
.button-secondary:disabled,
.button-link:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.agent-dialog-backdrop {
  position: fixed;
  z-index: 20;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: #0f172a66;
}
.agent-dialog {
  display: grid;
  width: min(100%, 440px);
  gap: 12px;
  padding: 22px;
  border-radius: 12px;
  background: var(--af-color-surface);
  box-shadow: 0 18px 45px #0f172a2b;
}
.agent-dialog h2 {
  margin-bottom: 0;
  font-size: 18px;
}
.agent-dialog label {
  font-size: 12px;
}
.agent-dialog select {
  min-height: 38px;
  padding: 7px 9px;
  border: 1px solid var(--af-color-border);
  border-radius: 7px;
  background: var(--af-color-surface);
  color: inherit;
}
.agent-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.agent-workbench__show-trace {
  position: absolute;
  right: 18px;
  bottom: 62px;
  padding: 8px;
  border: 1px solid var(--af-color-border);
  border-radius: 8px;
  background: var(--af-color-surface);
  color: inherit;
  cursor: pointer;
}
.markdown-body :deep(p) {
  margin: 0 0 9px;
  line-height: 1.6;
}
.markdown-body :deep(p:last-child) {
  margin-bottom: 0;
}
.markdown-body :deep(pre) {
  max-width: 100%;
  overflow: auto;
  padding: 10px;
  border-radius: 7px;
  background: #f4f5f7;
}
.markdown-body :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  overflow-wrap: anywhere;
}
.markdown-body :deep(a) {
  color: var(--af-color-primary);
}
@media (max-width: 1080px) {
  .agent-workbench {
    grid-template-columns: 215px minmax(330px, 1fr);
  }
  .agent-workbench__trace {
    display: none;
  }
}
@media (max-width: 700px) {
  .agent-workbench {
    display: flex;
    min-height: calc(100vh - 170px);
    flex-direction: column;
  }
  .agent-workbench__sessions {
    max-height: 210px;
    border-right: 0;
    border-bottom: 1px solid var(--af-color-border);
  }
  .agent-workbench__conversation-list {
    max-height: 105px;
  }
  .agent-workbench__trace {
    display: block;
    max-height: 35vh;
    border-top: 1px solid var(--af-color-border);
    border-left: 0;
  }
  .agent-workbench__messages {
    min-height: 280px;
  }
  .agent-message {
    max-width: 96%;
  }
}
</style>
