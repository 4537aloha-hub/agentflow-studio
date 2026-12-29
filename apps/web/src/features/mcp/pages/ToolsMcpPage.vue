<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  BuiltinToolDescriptor,
  JsonSchema,
  JsonValue,
  McpCallStatus,
  McpServerRecord,
  McpToolCallAuditRecord,
  McpToolRecord,
  McpToolRiskLevel,
  McpWorkspaceOverview,
} from '@agentflow/shared-types';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import ResourceSubHeader from '@/components/layout/ResourceSubHeader.vue';
import ApprovalGuardDrawer from '@/components/ui/ApprovalGuardDrawer.vue';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import {
  approveMcpCall,
  createMcpServer,
  deleteMcpServer,
  getMcpOverview,
  invokeMcpTool,
  rejectMcpCall,
  retryMcpCall,
  syncMcpServerTools,
  updateMcpToolPolicy,
} from '@/api/mcp';
import { ApiError } from '@/api/http';
import { useWorkspaceStore } from '@/stores/workspaces';
import { mcpOverviewCache, useDelayedLoading } from '@/stores/workspace-list-cache';

interface ParamFieldRow {
  name: string;
  type: string;
  required: boolean;
  description: string;
}

const workspaceStore = useWorkspaceStore();
const workspaceId = computed(() => workspaceStore.currentWorkspaceId);
const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspaceStore.currentWorkspace?.role ?? ''),
);

const loading = ref(true);
const loadError = ref('');
const overview = shallowRef<McpWorkspaceOverview | null>(null);

const actionBanner = ref('');
const actionError = ref('');

// Create MCP server modal state
const showServerForm = ref(false);
const serverName = ref('');
const serverDesc = ref('');
const serverEndpoint = ref('');
const serverAuthHeader = ref('Authorization');
const serverAuthSecret = ref('');
const serverTimeoutMs = ref(10_000);
const serverMaxOutputBytes = ref(32_768);
const savingServer = ref(false);
const syncingServerId = ref('');
const approvalDrawerOpen = ref(false);
const deletingServerId = ref('');
const managingServerId = ref<string | null>(null);

// Structured parameter modal state (replaces raw JSON Schema preview)
const paramModalData = shallowRef<{
  title: string;
  subtitle: string;
  fields: ParamFieldRow[];
} | null>(null);

// Tool invoke drawer/panel state
const activeTool = shallowRef<McpToolRecord | null>(null);
const invokeJsonText = ref('{}');
const invoking = ref(false);
const busyCallId = ref('');

// Collapsible audit log bar (collapsed by default)
const auditExpanded = ref(false);
const activityFilter = ref<'all' | 'pending'>('all');

const pendingApprovalCalls = computed(() =>
  (overview.value?.recentCalls ?? []).filter((call) => call.status === 'pending_approval'),
);

const filteredTimelineCalls = computed(() => {
  const list = overview.value?.recentCalls ?? [];
  return activityFilter.value === 'pending'
    ? list.filter((call) => call.status === 'pending_approval')
    : list;
});

const riskLabels: Record<McpToolRiskLevel, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
};

const callStatusLabels: Record<McpCallStatus, string> = {
  pending_approval: '待人工审批',
  approved: '已批准',
  rejected: '已拒绝',
  succeeded: '成功',
  failed: '失败',
  blocked: '已拦截',
};

function builtinTitle(tool: BuiltinToolDescriptor): string {
  if (tool.name.includes('calc')) return '计算器';
  if (tool.name.includes('http')) return 'HTTP GET';
  return tool.title;
}

function builtinDescription(tool: BuiltinToolDescriptor): string {
  if (tool.name.includes('calc')) {
    return '支持加减乘除等基础数学运算，安全无外部副作用。';
  }
  if (tool.name.includes('http')) {
    return '向已授权的外部地址发起只读请求，调用前需人工确认。';
  }
  return tool.description;
}

function extractParamRows(schema: JsonSchema | undefined): ParamFieldRow[] {
  if (!schema || !schema.properties) return [];
  const requiredSet = new Set(schema.required ?? []);
  return Object.entries(schema.properties).map(([name, prop]) => {
    const desc = (prop as { description?: unknown }).description;
    return {
      name,
      type: prop.type ? String(prop.type) : 'any',
      required: requiredSet.has(name),
      description: typeof desc === 'string' ? desc : '',
    };
  });
}

function openBuiltinParams(tool: BuiltinToolDescriptor) {
  paramModalData.value = {
    title: `${tool.title} · 参数说明`,
    subtitle: tool.name,
    fields: extractParamRows(tool.inputSchema),
  };
}

function toolsForServer(serverId: string): McpToolRecord[] {
  return (overview.value?.tools ?? []).filter((t) => t.serverId === serverId);
}

function toggleManageServer(serverId: string) {
  managingServerId.value = managingServerId.value === serverId ? null : serverId;
}

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return `${cause.message}（HTTP ${cause.status} · ${cause.code}）`;
  return cause instanceof Error ? cause.message : fallback;
}

const delayedLoader = useDelayedLoading(150);
let overviewReqSeq = 0;

async function loadOverview() {
  const id = workspaceId.value;
  const req = ++overviewReqSeq;
  if (!id) {
    overview.value = null;
    loading.value = false;
    delayedLoader.stop();
    loadError.value = '请先选择一个工作空间。';
    return;
  }
  const cached = mcpOverviewCache.get(id);
  if (cached?.items[0]) {
    overview.value = cached.items[0] as McpWorkspaceOverview;
    loading.value = false;
    delayedLoader.stop();
  } else {
    loading.value = true;
    delayedLoader.start();
  }
  loadError.value = '';
  try {
    const next = await getMcpOverview(id);
    if (req !== overviewReqSeq) return;
    overview.value = next;
    mcpOverviewCache.set(id, [next], 1);
  } catch (cause) {
    if (req === overviewReqSeq && !overview.value) {
      loadError.value = formatError(cause, '工具与 MCP 目录加载失败。');
    }
  } finally {
    if (req === overviewReqSeq) {
      loading.value = false;
      delayedLoader.stop();
    }
  }
}

watch(
  () => workspaceId.value,
  () => {
    showServerForm.value = false;
    activeTool.value = null;
    paramModalData.value = null;
    managingServerId.value = null;
    actionBanner.value = '';
    actionError.value = '';
    void loadOverview();
  },
  { immediate: true },
);

function openCreateServer(preset?: { name?: string; description?: string }) {
  serverName.value = preset?.name ?? '';
  serverDesc.value = preset?.description ?? '';
  serverEndpoint.value = '';
  serverAuthHeader.value = 'Authorization';
  serverAuthSecret.value = '';
  serverTimeoutMs.value = 10_000;
  serverMaxOutputBytes.value = 32_768;
  actionError.value = '';
  showServerForm.value = true;
}

async function submitServer() {
  const id = workspaceId.value;
  if (!id || !canWrite.value || savingServer.value) return;
  actionError.value = '';
  actionBanner.value = '';
  savingServer.value = true;
  try {
    await createMcpServer(id, {
      name: serverName.value.trim(),
      description: serverDesc.value.trim() || null,
      endpointUrl: serverEndpoint.value.trim(),
      authHeaderName: serverAuthHeader.value.trim() || 'Authorization',
      ...(serverAuthSecret.value.trim() ? { authSecret: serverAuthSecret.value.trim() } : {}),
      timeoutMs: Number(serverTimeoutMs.value) || 10_000,
      maxOutputBytes: Number(serverMaxOutputBytes.value) || 32_768,
    });
    showServerForm.value = false;
    serverAuthSecret.value = '';
    actionBanner.value = `MCP Server「${serverName.value.trim()}」已添加，请点击“同步工具”拉取能力清单。`;
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '添加 MCP Server 失败。');
  } finally {
    savingServer.value = false;
  }
}

async function handleSyncServer(server: McpServerRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || syncingServerId.value) return;
  syncingServerId.value = server.id;
  actionError.value = '';
  actionBanner.value = '';
  try {
    const res = await syncMcpServerTools(id, server.id);
    actionBanner.value = `已从「${server.name}」成功同步 ${res.syncedCount} 个 MCP 工具。`;
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '同步 MCP 工具失败。');
    await loadOverview();
  } finally {
    syncingServerId.value = '';
  }
}

async function handleDeleteServer(server: McpServerRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || deletingServerId.value) return;
  deletingServerId.value = server.id;
  actionError.value = '';
  actionBanner.value = '';
  try {
    await deleteMcpServer(id, server.id);
    if (activeTool.value?.serverId === server.id) activeTool.value = null;
    managingServerId.value = null;
    actionBanner.value = `MCP Server「${server.name}」已删除。`;
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '删除 MCP Server 失败。');
  } finally {
    deletingServerId.value = '';
  }
}

async function toggleToolApproval(tool: McpToolRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value) return;
  actionError.value = '';
  try {
    await updateMcpToolPolicy(id, tool.id, { requireApproval: !tool.requireApproval });
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '更新工具审批策略失败。');
  }
}

function selectToolForInvoke(tool: McpToolRecord) {
  if (activeTool.value?.id === tool.id) {
    activeTool.value = null;
    return;
  }
  activeTool.value = tool;
  const propsObj = tool.inputSchema.properties ?? {};
  const template: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(propsObj)) {
    if (prop.type === 'number' || prop.type === 'integer') template[key] = 0;
    else if (prop.type === 'boolean') template[key] = false;
    else if (prop.type === 'array') template[key] = [];
    else if (prop.type === 'object') template[key] = {};
    else template[key] = '';
  }
  invokeJsonText.value = JSON.stringify(template, null, 2);
  actionError.value = '';
}

async function submitInvoke() {
  const id = workspaceId.value;
  const tool = activeTool.value;
  if (!id || !tool || !canWrite.value || invoking.value) return;
  actionError.value = '';
  actionBanner.value = '';
  let parsed: JsonValue;
  try {
    parsed = JSON.parse(invokeJsonText.value) as JsonValue;
  } catch {
    actionError.value = '调用参数必须是合法的 JSON 对象。';
    return;
  }
  invoking.value = true;
  try {
    const audit = await invokeMcpTool(id, tool.id, parsed);
    if (audit.status === 'pending_approval') {
      actionBanner.value = `高风险工具「${tool.toolName}」已拦截并进入人工审批队列。`;
    } else if (audit.status === 'succeeded') {
      actionBanner.value = `工具「${tool.toolName}」执行成功（${audit.durationMs ?? 0} ms）。`;
    } else {
      actionError.value = `工具「${tool.toolName}」调用失败：${audit.safeErrorMessage ?? audit.errorCode ?? '未知错误'}。`;
    }
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '调用 MCP 工具失败。');
  } finally {
    invoking.value = false;
  }
}

async function handleApproveCall(call: McpToolCallAuditRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || busyCallId.value) return;
  busyCallId.value = call.id;
  actionError.value = '';
  actionBanner.value = '';
  try {
    const updated = await approveMcpCall(id, call.id);
    actionBanner.value =
      updated.status === 'succeeded'
        ? `已批准并成功执行「${call.toolName}」（${updated.durationMs ?? 0} ms）。`
        : `已批准但执行失败：${updated.safeErrorMessage ?? updated.errorCode ?? '未知错误'}。`;
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '审批执行失败。');
  } finally {
    busyCallId.value = '';
  }
}

async function handleRejectCall(call: McpToolCallAuditRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || busyCallId.value) return;
  busyCallId.value = call.id;
  actionError.value = '';
  actionBanner.value = '';
  try {
    await rejectMcpCall(id, call.id, '管理员在工具审批台拒绝执行。');
    actionBanner.value = `已拒绝「${call.toolName}」的执行请求。`;
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '拒绝审批失败。');
  } finally {
    busyCallId.value = '';
  }
}

async function handleRetryCall(call: McpToolCallAuditRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || busyCallId.value) return;
  busyCallId.value = call.id;
  actionError.value = '';
  actionBanner.value = '';
  try {
    const updated = await retryMcpCall(id, call.id);
    if (updated.status === 'succeeded') {
      actionBanner.value = `工具「${call.toolName}」重试成功（${updated.durationMs ?? 0} ms）。`;
    } else {
      actionError.value = `重试仍失败：${updated.safeErrorMessage ?? updated.errorCode ?? '未知错误'}。`;
    }
    await loadOverview();
  } catch (cause) {
    actionError.value = formatError(cause, '重试 MCP 调用失败。');
  } finally {
    busyCallId.value = '';
  }
}

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : timeFormat.format(d);
}
</script>

<template>
  <div class="mcp-page">
    <ResourceSubHeader active="tools">
      <template #actions>
        <div class="mcp-toolbar-actions">
          <button type="button" class="mcp-audit-btn" @click="approvalDrawerOpen = true">
            <AppIcon name="shield" :size="14" />
            <span>审批记录</span>
          </button>
          <button
            v-if="canWrite"
            type="button"
            class="toolbar-primary-btn--flat"
            @click="openCreateServer()"
          >
            <AppIcon name="plus" :size="15" />
            <span>添加 MCP</span>
          </button>
        </div>
      </template>
    </ResourceSubHeader>

    <p v-if="actionBanner" class="banner banner--ok" role="status">{{ actionBanner }}</p>
    <p v-if="actionError" class="banner banner--err" role="alert">{{ actionError }}</p>

    <div v-if="!overview && !loadError" class="mcp-boot-gate">
      <LoadingState v-if="delayedLoader.visible.value" message="正在加载工具目录与 MCP 连接…" />
    </div>
    <ErrorState
      v-else-if="loadError"
      title="加载失败"
      :description="loadError"
      @retry="loadOverview"
    />

    <template v-else-if="overview">
      <!-- 按需显示：仅存在待审批调用时浮现暖琥珀色卡片 -->
      <section
        v-if="pendingApprovalCalls.length > 0"
        class="approval-amber-card"
        aria-label="MCP 高风险人工审批队列"
      >
        <div class="approval-amber-card__head">
          <div class="approval-amber-card__title">
            <GeometricBadge icon="shield" tone="amber" size="sm" />
            <strong>高风险人工审批 · {{ pendingApprovalCalls.length }} 项待确认</strong>
          </div>
        </div>
        <div class="approval-queue-grid">
          <article v-for="call in pendingApprovalCalls" :key="call.id" class="approval-ticket">
            <div class="approval-ticket__top">
              <div class="approval-ticket__tool">
                <code class="mono">{{ call.toolName }}</code>
                <span class="sub-text"
                  >{{ call.serverName }} · {{ formatTime(call.createdAt) }}</span
                >
              </div>
              <div class="approval-ticket__badges">
                <span :class="`risk-badge risk-badge--${call.riskLevel}`">
                  {{ riskLabels[call.riskLevel] }}
                </span>
                <span class="call-status call-status--pending_approval">待人工审批</span>
              </div>
            </div>
            <div class="approval-ticket__params">
              <span
                v-for="(val, key) in call.arguments"
                :key="String(key)"
                class="param-kv-pill mono"
              >
                {{ key }}: {{ typeof val === 'string' ? val : JSON.stringify(val) }}
              </span>
            </div>
            <div v-if="canWrite" class="approval-ticket__actions">
              <button
                type="button"
                class="button button--primary button--sm"
                :disabled="busyCallId === call.id"
                @click="handleApproveCall(call)"
              >
                <AppIcon name="check" :size="14" />
                <span>批准并执行</span>
              </button>
              <button
                type="button"
                class="button button--danger button--sm"
                :disabled="busyCallId === call.id"
                @click="handleRejectCall(call)"
              >
                <AppIcon name="x" :size="14" />
                <span>拦截拒绝</span>
              </button>
            </div>
          </article>
        </div>
      </section>

      <!-- 统一 3 列紧凑网格（TRAE 扩展中心结构：左图标 + 中 3 层文字 + 右单按钮） -->
      <div class="mcp-unified-grid" aria-label="全部 MCP 与受控工具">
        <article
          v-for="tool in overview.builtinTools"
          :key="tool.name"
          class="mcp-card"
          role="button"
          tabindex="0"
          @click="openBuiltinParams(tool)"
          @keydown.enter.prevent="openBuiltinParams(tool)"
        >
          <div class="mcp-card__icon" aria-hidden="true">
            <AppIcon :name="tool.name.includes('calc') ? 'calculator' : 'globe'" :size="20" />
          </div>
          <div class="mcp-card__body">
            <h3 class="mcp-card__title">{{ builtinTitle(tool) }}</h3>
            <p class="mcp-card__desc">{{ builtinDescription(tool) }}</p>
            <span class="mcp-card__meta">
              {{
                tool.requireApproval
                  ? '需审批 · GET'
                  : '内置工具 · ' +
                    Object.keys(tool.inputSchema?.properties ?? {}).length +
                    ' 个参数'
              }}
            </span>
          </div>
          <button
            type="button"
            class="mcp-card__action"
            title="查看详情"
            aria-label="查看详情"
            @click.stop="openBuiltinParams(tool)"
          >
            <AppIcon name="arrow-up-right" :size="15" />
          </button>
        </article>

        <article v-for="srv in overview.servers" :key="srv.id" class="mcp-card">
          <div class="mcp-card__icon" aria-hidden="true">
            <AppIcon name="tools" :size="20" />
          </div>
          <div class="mcp-card__body">
            <h3 class="mcp-card__title">{{ srv.name }}</h3>
            <p class="mcp-card__desc">{{ srv.endpointUrl }}</p>
            <span class="mcp-card__meta">
              外部服务 · {{ toolsForServer(srv.id).length }} 个工具
            </span>
          </div>
          <button
            v-if="canWrite"
            type="button"
            class="mcp-card__action"
            title="同步工具"
            aria-label="同步工具"
            @click="handleSyncServer(srv)"
          >
            <AppIcon name="refresh" :size="14" />
          </button>
        </article>

        <template v-if="!overview.servers.length">
          <article
            class="mcp-card"
            role="button"
            tabindex="0"
            @click="
              canWrite &&
              openCreateServer({
                name: '网页与搜索 MCP',
                description: '接入外部检索或网页抓取能力',
              })
            "
          >
            <div class="mcp-card__icon" aria-hidden="true">
              <AppIcon name="search" :size="19" />
            </div>
            <div class="mcp-card__body">
              <h3 class="mcp-card__title">网页与搜索</h3>
              <p class="mcp-card__desc">接入外部检索或网页抓取能力</p>
              <span class="mcp-card__meta">示例服务</span>
            </div>
            <button
              v-if="canWrite"
              type="button"
              class="mcp-card__action"
              title="添加服务"
              aria-label="添加网页与搜索服务"
              @click.stop="
                openCreateServer({
                  name: '网页与搜索 MCP',
                  description: '接入外部检索或网页抓取能力',
                })
              "
            >
              <AppIcon name="plus" :size="15" />
            </button>
          </article>

          <article
            class="mcp-card"
            role="button"
            tabindex="0"
            @click="
              canWrite &&
              openCreateServer({
                name: '内部业务接口 MCP',
                description: '封装企业查询与报表接口',
              })
            "
          >
            <div class="mcp-card__icon" aria-hidden="true">
              <AppIcon name="link" :size="19" />
            </div>
            <div class="mcp-card__body">
              <h3 class="mcp-card__title">内部业务接口</h3>
              <p class="mcp-card__desc">封装企业查询与报表接口</p>
              <span class="mcp-card__meta">示例服务</span>
            </div>
            <button
              v-if="canWrite"
              type="button"
              class="mcp-card__action"
              title="添加服务"
              aria-label="添加内部业务接口服务"
              @click.stop="
                openCreateServer({
                  name: '内部业务接口 MCP',
                  description: '封装企业查询与报表接口',
                })
              "
            >
              <AppIcon name="plus" :size="15" />
            </button>
          </article>
        </template>
      </div>
    </template>

    <ApprovalGuardDrawer v-model:open="approvalDrawerOpen" />

    <!-- 右侧滑出参数抽屉 -->
    <Teleport to="body">
      <Transition name="param-drawer">
        <div
          v-if="paramModalData"
          class="param-drawer-backdrop"
          @click.self="paramModalData = null"
        >
          <aside
            class="param-drawer-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="builtin-param-dialog-title"
          >
            <div class="param-modal-head">
              <div>
                <h2 id="builtin-param-dialog-title">{{ paramModalData.title }}</h2>
                <code class="mono sub-text">{{ paramModalData.subtitle }}</code>
              </div>
              <button
                type="button"
                class="param-modal-close"
                aria-label="关闭参数说明"
                @click="paramModalData = null"
              >
                <AppIcon name="x" :size="15" />
              </button>
            </div>

            <div class="param-drawer-body">
              <div v-if="!paramModalData.fields.length" class="audit-empty-hint">
                该工具无需传入参数
              </div>
              <div v-else class="param-fields-list">
                <div
                  v-for="field in paramModalData.fields"
                  :key="field.name"
                  class="param-field-card"
                >
                  <div class="param-field-card__top">
                    <code class="mono">{{ field.name }}</code>
                    <div class="param-field-card__tags">
                      <span class="param-type-pill mono">{{ field.type }}</span>
                      <span
                        class="param-req-pill"
                        :class="field.required ? 'param-req-pill--yes' : 'param-req-pill--no'"
                      >
                        {{ field.required ? '必填' : '可选' }}
                      </span>
                    </div>
                  </div>
                  <p v-if="field.description" class="param-field-card__desc">
                    {{ field.description }}
                  </p>
                </div>
              </div>

              <p v-if="paramModalData.subtitle.includes('http')" class="param-env-hint">
                目标域名白名单通过服务端环境变量
                <code>MCP_ALLOWED_ORIGINS</code> 维护；未配置时默认仅允许公网 HTTPS。
              </p>
            </div>
          </aside>
        </div>
      </Transition>
    </Teleport>

    <!-- 新增 MCP Server 弹簧模态弹窗 -->
    <dialog
      v-if="showServerForm && canWrite && overview"
      open
      class="content-dialog"
      aria-labelledby="mcp-server-dialog-title"
    >
      <form class="content-dialog__panel mcp-modal-panel" @submit.prevent="submitServer">
        <div class="mcp-modal-head">
          <GeometricBadge icon="globe" tone="amber" size="md" />
          <div>
            <h2 id="mcp-server-dialog-title">新增受控 MCP Server 连接</h2>
            <p class="sub-text">
              {{
                overview.allowedOriginsConfigured.length
                  ? `白名单仅允许：${overview.allowedOriginsConfigured.join('、')}`
                  : '仅允许公网 HTTPS Endpoint'
              }}
            </p>
          </div>
        </div>

        <div class="mcp-form__grid">
          <label class="field">
            <span>Server 名称</span>
            <input
              v-model="serverName"
              type="text"
              required
              maxlength="160"
              placeholder="例如：订单与运维 MCP 服务"
              :disabled="savingServer"
            />
          </label>
          <label class="field">
            <span>Endpoint URL（JSON-RPC HTTP）</span>
            <input
              v-model="serverEndpoint"
              type="url"
              required
              maxlength="500"
              placeholder="https://mcp.example.com/mcp"
              :disabled="savingServer"
            />
          </label>
          <label class="field">
            <span>认证请求头名</span>
            <input
              v-model="serverAuthHeader"
              type="text"
              maxlength="64"
              placeholder="Authorization"
              :disabled="savingServer"
            />
          </label>
          <label class="field">
            <span>认证凭据（服务端加密存储）</span>
            <input
              v-model="serverAuthSecret"
              type="password"
              autocomplete="new-password"
              maxlength="500"
              placeholder="可选，留空表示无认证头"
              :disabled="savingServer"
            />
          </label>
        </div>
        <label class="field">
          <span>用途说明</span>
          <input
            v-model="serverDesc"
            type="text"
            maxlength="1000"
            placeholder="简要描述该 MCP Server 提供的能力"
            :disabled="savingServer"
          />
        </label>

        <details class="mcp-advanced-accordion">
          <summary class="mcp-advanced-accordion__summary">
            <span>高级参数</span>
            <AppIcon name="chevron-down" :size="14" class="mcp-advanced-caret" />
          </summary>
          <div class="mcp-form__grid mcp-advanced-accordion__body">
            <label class="field">
              <span>调用超时（ms，1000–30000）</span>
              <input
                v-model.number="serverTimeoutMs"
                type="number"
                min="1000"
                max="30000"
                :disabled="savingServer"
              />
            </label>
            <label class="field">
              <span>输出上限（字节，1024–131072）</span>
              <input
                v-model.number="serverMaxOutputBytes"
                type="number"
                min="1024"
                max="131072"
                :disabled="savingServer"
              />
            </label>
          </div>
        </details>

        <div class="dialog-actions">
          <button
            type="button"
            class="button button--secondary"
            :disabled="savingServer"
            @click="showServerForm = false"
          >
            取消
          </button>
          <button type="submit" class="button button--primary" :disabled="savingServer">
            {{ savingServer ? '保存中…' : '保存 MCP Server' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.mcp-page {
  max-width: 1180px;
  width: 100%;
  margin: 0 auto;
  padding: 18px 24px 48px;
  box-sizing: border-box;
  display: grid;
  gap: 0;
  overflow-x: clip;
}

.mcp-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mcp-audit-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 13px;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  background: #ffffff;
  color: #27272a;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;
}

.mcp-audit-btn:hover {
  background: #f4f4f5;
  border-color: #d4d4d8;
}

.mcp-unified-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  align-items: stretch;
  filter: var(--paper-drop-md);
}

@media (max-width: 1024px) {
  .mcp-unified-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 680px) {
  .mcp-unified-grid {
    grid-template-columns: 1fr;
  }
}

.mcp-card {
  position: relative;
  isolation: isolate;
  height: 100%;
  min-height: 112px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 18px 20px;
  box-sizing: border-box;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-card);
  background-color: var(--paper-sheet-bg, #faf8f3);
  cursor: pointer;
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms ease;
}

.mcp-card::before {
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

.mcp-card > * {
  position: relative;
  z-index: 1;
}

.mcp-card:hover {
  background-color: var(--paper-sheet-bright, #fcfaf6);
  transform: translateY(-2px) rotate(-0.3deg);
}

.mcp-card__icon {
  align-self: center;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: #f4f4f5;
  color: #18181b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.mcp-card__body {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 3px;
}

.mcp-card__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #18181b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mcp-card__desc {
  margin: 0;
  font-size: 12.5px;
  color: #71717a;
  line-height: 1.5;
  min-height: 36px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.mcp-card__meta {
  font-size: 11.5px;
  color: #a1a1aa;
  margin-top: 2px;
}

.mcp-card__action {
  appearance: none;
  align-self: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.mcp-card__action:hover {
  background: #f4f4f5;
  color: #18181b;
}

.mcp-workbench-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}

.mcp-workbench-aside,
.mcp-activity-panel {
  display: none !important;
}

@media (max-width: 1024px) {
  .mcp-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .mcp-audit-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 36px;
    padding: 0 13px;
    border: 1px solid #e4e4e7;
    border-radius: 10px;
    background: #ffffff;
    color: #27272a;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition:
      background-color 140ms ease,
      border-color 140ms ease;
  }

  .mcp-audit-btn:hover {
    background: #f4f4f5;
    border-color: #d4d4d8;
  }

  .mcp-unified-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
  }

  @media (max-width: 1024px) {
    .mcp-unified-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 680px) {
    .mcp-unified-grid {
      grid-template-columns: 1fr;
    }
  }

  .mcp-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px;
    border-radius: 12px;
    border: 1px solid #e4e4e7;
    background: #ffffff;
    cursor: pointer;
    transition:
      border-color 150ms ease,
      box-shadow 150ms ease;
  }

  .mcp-card:hover {
    border-color: #d4d4d8;
    box-shadow: 0 4px 14px -6px rgba(24, 24, 27, 0.08);
  }

  .mcp-card__icon {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: #f4f4f5;
    color: #18181b;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .mcp-card__body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .mcp-card__title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: #18181b;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mcp-card__desc {
    margin: 0;
    font-size: 12.5px;
    color: #71717a;
    line-height: 1.5;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .mcp-card__meta {
    font-size: 11.5px;
    color: #a1a1aa;
    margin-top: 2px;
  }

  .mcp-card__action {
    appearance: none;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: #71717a;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition:
      background-color 140ms ease,
      color 140ms ease;
  }

  .mcp-card__action:hover {
    background: #f4f4f5;
    color: #18181b;
  }

  .mcp-workbench-grid {
    grid-template-columns: 1fr;
  }
}

.mcp-workbench-main {
  display: grid;
  gap: 26px;
  min-width: 0;
}

.builtin-watermark {
  display: none;
}

/* 3 列磁吸连接槽 */
.mcp-slot-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 680px) {
  .mcp-slot-grid {
    grid-template-columns: 1fr;
  }
}

.mcp-slot-dashed {
  appearance: none;
  position: relative;
  isolation: isolate;
  min-height: 152px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-card);
  background-color: var(--paper-sheet-muted, #f0ece3);
  padding: 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-align: center;
  cursor: pointer;
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 180ms ease;
}

.mcp-slot-dashed:hover:not(:disabled) {
  background-color: var(--paper-sheet-bg, #faf8f3);
  transform: translateY(-2px) rotate(-0.3deg);
}

.mcp-slot-dashed strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--paper-ink, #23211e);
}

.mcp-slot-preset {
  appearance: none;
  position: relative;
  isolation: isolate;
  min-height: 152px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-card);
  background-color: var(--paper-sheet-bg, #faf8f3);
  padding: 18px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  text-align: left;
  cursor: pointer;
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 180ms ease;
}

.mcp-slot-preset::before {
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

.mcp-slot-preset > * {
  position: relative;
  z-index: 1;
}

.mcp-slot-preset:hover:not(:disabled) {
  background-color: var(--paper-sheet-bright, #fcfaf6);
  transform: translateY(-2px) rotate(-0.3deg);
}

.mcp-slot-preset.is-sky:hover:not(:disabled) {
  border-color: #bae6fd;
}

.mcp-slot-preset.is-lavender:hover:not(:disabled) {
  border-color: #ddd6fe;
}

.mcp-slot-preset strong {
  margin-top: 6px;
  font-size: 13.5px;
  font-weight: 600;
  color: #18181b;
}

.mcp-slot-preset__top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mcp-slot-badge {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #18181b;
  transition: border-color 160ms ease;
}

.mcp-slot-dashed:hover:not(:disabled) .mcp-slot-badge,
.mcp-slot-preset:hover:not(:disabled) .mcp-slot-badge {
  border-color: #d4d4d8;
}

.mcp-sample-pill {
  padding: 2px 7px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #52525b;
  font-size: 10.5px;
  font-weight: 500;
}

.mcp-slot-desc {
  font-size: 12px;
  color: #71717a;
  line-height: 1.45;
}

/* 右侧粘性「动态与审批」时间轴手撕档案纸卡片 */
.mcp-activity-panel {
  position: sticky;
  top: 88px;
  isolation: isolate;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-panel);
  box-shadow: none;
  padding: 20px 22px;
  min-height: 406px;
  display: flex;
  flex-direction: column;
}

.mcp-activity-panel::before {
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

.mcp-activity-panel > * {
  position: relative;
  z-index: 1;
}

.mcp-activity-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 14px;
  border-bottom: 1px solid #f4f4f5;
}

.mcp-activity-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #52525b;
}

.mcp-activity-title h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #18181b;
}

.mcp-activity-tabs {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: rgba(24, 24, 27, 0.05);
}

.mcp-activity-tab {
  appearance: none;
  border: 0;
  border-radius: 7px;
  padding: 3px 9px;
  background: transparent;
  color: #71717a;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.mcp-activity-tab.is-active {
  background: #ffffff;
  color: #18181b;
  box-shadow: 0 1px 4px rgba(24, 24, 27, 0.08);
}

.mcp-activity-dot {
  padding: 0 5px;
  min-width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
  font-size: 10.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.mcp-activity-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px 12px;
  gap: 8px;
}

.mcp-activity-empty strong {
  margin-top: 8px;
  font-size: 13px;
  font-weight: 600;
  color: #27272a;
}

.mcp-activity-empty p {
  margin: 0;
  font-size: 12px;
  color: #71717a;
  line-height: 1.5;
  max-width: 220px;
  text-wrap: balance;
}

.mcp-mini-stack {
  position: relative;
  width: 112px;
  height: 68px;
}

.mcp-mini-card {
  position: absolute;
  left: 10px;
  right: 10px;
  height: 36px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid rgba(228, 228, 231, 0.85);
  box-shadow: 0 6px 16px -6px rgba(24, 24, 27, 0.08);
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.mcp-mini-card.is-back {
  top: 4px;
  transform: rotate(-3deg);
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 5px;
}

.mcp-mini-card.is-front {
  bottom: 4px;
  transform: rotate(2deg);
}

.mcp-mini-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #3b5244;
  flex-shrink: 0;
}

.mcp-mini-line {
  height: 6px;
  border-radius: 999px;
  background: #f4f4f5;
}

.mcp-mini-line.is-w40 {
  width: 40%;
}

.mcp-mini-line.is-w60 {
  width: 60%;
}

.mcp-mini-line.is-w70 {
  flex: 1;
}

.mcp-mini-shield {
  color: #3b5368;
  flex-shrink: 0;
}

.mcp-timeline {
  list-style: none;
  margin: 12px 0 0;
  padding: 0 0 0 14px;
  border-left: 1px solid #e4e4e7;
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 520px;
  overflow-y: auto;
}

.mcp-timeline-item {
  position: relative;
}

.mcp-timeline-dot {
  position: absolute;
  left: -19px;
  top: 5px;
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: #a1a1aa;
  border: 2px solid #ffffff;
}

.mcp-timeline-dot.is-succeeded {
  background: #3b5244;
}

.mcp-timeline-dot.is-pending_approval {
  background: #7c5d38;
}

.mcp-timeline-dot.is-failed,
.mcp-timeline-dot.is-rejected,
.mcp-timeline-dot.is-blocked {
  background: #9a4d38;
}

.mcp-timeline-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mcp-timeline-top strong {
  font-size: 12px;
  color: #18181b;
}

.mcp-timeline-time {
  font-size: 11px;
  color: #a1a1aa;
}

.mcp-timeline-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}

.mcp-timeline-ms {
  font-size: 11px;
  color: #a1a1aa;
}

.mcp-timeline-msg {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: #e11d48;
  line-height: 1.4;
}

.mcp-timeline-actions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.mcp-tl-btn {
  appearance: none;
  height: 26px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid #e4e4e7;
  background: #ffffff;
  color: #52525b;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.mcp-tl-btn.is-approve {
  border-color: transparent;
  background: #ecfdf5;
  color: #047857;
}

.mcp-tl-btn.is-reject {
  border-color: transparent;
  background: #fff1f2;
  color: #e11d48;
}

/* 右侧滑出参数抽屉（暖白皱纸 + 左侧微幅手撕边） */
.param-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(24, 24, 27, 0.18);
  backdrop-filter: blur(2px);
  display: flex;
  justify-content: flex-end;
  filter: drop-shadow(-8px 0 20px rgba(35, 33, 30, 0.14));
}

.param-drawer-panel {
  position: relative;
  isolation: isolate;
  width: min(448px, 92vw);
  height: 100%;
  background-color: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-drawer-left);
  box-shadow: none;
  display: flex;
  flex-direction: column;
  padding: 22px 22px 24px 26px;
  gap: 16px;
}

.param-drawer-panel::before {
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

.param-drawer-panel > * {
  position: relative;
  z-index: 1;
}

.param-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.param-env-hint {
  margin: 4px 0 0;
  padding: 11px 13px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  border: 0;
  font-size: 12px;
  color: var(--paper-ink-muted, #6c665d);
  line-height: 1.55;
}

.param-drawer-enter-active,
.param-drawer-leave-active {
  transition: opacity 200ms ease;
}

.param-drawer-enter-from,
.param-drawer-leave-to {
  opacity: 0;
}

.param-drawer-enter-active .param-drawer-panel,
.param-drawer-leave-active .param-drawer-panel {
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.param-drawer-enter-from .param-drawer-panel,
.param-drawer-leave-to .param-drawer-panel {
  transform: translateX(100%);
}

.compact-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.toolbar-primary-btn {
  height: 40px;
  min-height: 40px;
  padding: 0 16px;
}

.banner {
  margin: 0;
  padding: 10px 14px;
  border-radius: 14px;
  font-size: 13px;
}

.banner--ok {
  border: 1px solid #a7f3d0;
  background: #ecfdf5;
  color: #065f46;
}

.banner--err {
  border: 1px solid #fecdd3;
  background: #fff1f2;
  color: #be123c;
}

/* 按需显示的暖琥珀色人工审批队列 */
.approval-amber-card {
  display: grid;
  gap: 12px;
  padding: 16px 20px;
  border: 1px solid #fde68a;
  border-radius: 24px;
  background: rgba(255, 251, 235, 0.92);
  box-shadow: 0 4px 16px -4px rgba(245, 158, 11, 0.12);
}

.approval-amber-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.approval-amber-card__title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  color: #92400e;
}

.approval-queue-grid {
  display: grid;
  gap: 10px;
}

.approval-ticket {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid #fde68a;
  border-radius: 16px;
  background: #ffffff;
}

.approval-ticket__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.approval-ticket__tool {
  display: flex;
  align-items: center;
  gap: 10px;
}

.approval-ticket__badges,
.approval-ticket__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.approval-ticket__params {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.param-kv-pill {
  padding: 3px 9px;
  border-radius: 8px;
  background: #fafaf9;
  border: 1px solid #e7e5e4;
  font-size: 11.5px;
  color: #3f3f46;
}

.flat-bento-section {
  display: grid;
  gap: 12px;
}

.flat-section-head {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  padding: 0 2px;
}

.flat-section-head h2 {
  margin: 0;
  font-size: 14.5px;
  font-weight: 700;
  color: var(--af-color-text);
}

.section-count-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11.5px;
  font-weight: 600;
}

/* 内置受控工具三列紧凑卡片 */
.builtin-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 1024px) {
  .builtin-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 680px) {
  .builtin-grid {
    grid-template-columns: 1fr;
  }
}

.builtin-card {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 16px;
  border: 1px solid rgba(24, 24, 27, 0.08);
  border-radius: 12px;
  background: #ffffff;
  box-shadow: none;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    box-shadow 160ms ease;
}

.builtin-card--low {
  background: #ffffff;
}

.builtin-card--high {
  background: #ffffff;
}

.builtin-card:hover {
  box-shadow:
    0 2px 0 rgba(24, 24, 27, 0.03),
    0 14px 30px -14px rgba(24, 24, 27, 0.14);
}

.builtin-card--low:hover {
  border-color: rgba(24, 24, 27, 0.16);
}

.builtin-card--high:hover {
  border-color: rgba(24, 24, 27, 0.16);
}

.builtin-card__head {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
}

.builtin-card__desc {
  position: relative;
  z-index: 1;
}

.builtin-card__footer {
  position: relative;
  z-index: 1;
  margin-top: auto;
}

.builtin-card__badge-box {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #18181b;
}

.builtin-card__badge-box--low,
.builtin-card__badge-box--high {
  background: #f4f4f5;
  color: #18181b;
}

.builtin-card__title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.builtin-card__title strong {
  font-size: 14px;
  font-weight: 700;
  color: #18181b;
}

.builtin-card__title code {
  font-size: 11px;
  color: #a1a1aa;
}

.builtin-card__badges {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.builtin-card__desc {
  margin: 0;
  font-size: 12.5px;
  color: #52525b;
  line-height: 1.55;
}

.builtin-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid #f4f4f5;
}

.builtin-param-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}

.param-key-pill {
  padding: 2px 8px;
  border-radius: 8px;
  background: #f4f4f5;
  color: #52525b;
  font-size: 11px;
  font-weight: 500;
}

.view-params-btn {
  flex-shrink: 0;
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  background: #ffffff;
  color: #52525b;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.view-params-btn:hover {
  background: #f4f4f5;
  color: #18181b;
}

.toolbar-primary-btn--flat {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 12px;
  background: #18181b;
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  box-shadow: none;
  transition:
    background-color 140ms ease,
    transform 120ms ease;
}

.toolbar-primary-btn--flat:hover {
  background: #27272a;
}

.toolbar-primary-btn--flat:active {
  transform: scale(0.98);
}

.mcp-boot-gate {
  min-height: 120px;
}

/* 外部 MCP 服务紧凑横向 Bento 引导卡 */
.mcp-single-empty-card {
  padding: 20px 24px;
  border-radius: 20px;
  border: 1px solid rgba(228, 228, 231, 0.85);
  background: #ffffff;
  box-shadow: 0 6px 24px -14px rgba(24, 24, 27, 0.06);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

@media (max-width: 640px) {
  .mcp-single-empty-card {
    flex-direction: column;
    align-items: flex-start;
  }
}

.mcp-empty-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.mcp-empty-badge {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: #eef2ff;
  color: #4f46e5;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.mcp-empty-copy {
  min-width: 0;
  text-align: left;
}

.mcp-empty-copy strong {
  display: inline-block;
  font-size: 14px;
  font-weight: 600;
  color: #18181b;
  vertical-align: middle;
}

.mcp-empty-copy p {
  margin: 3px 0 0;
  font-size: 12px;
  color: #71717a;
}

.mcp-protocol-pills {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: 8px;
  vertical-align: middle;
}

.mcp-protocol-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  background: #f4f4f5;
  border: 1px solid rgba(228, 228, 231, 0.7);
  color: #71717a;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  font-family: var(--af-font-mono, ui-monospace, monospace);
}

.mcp-empty-cta {
  appearance: none;
  height: 34px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid #e4e4e7;
  background: #ffffff;
  color: #3f3f46;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.mcp-empty-cta:hover {
  border-color: #c7d2fe;
  background: #f5f3ff;
  color: #4338ca;
}

/* 已接入 MCP Server 卡片 */
.server-list {
  display: grid;
  gap: 14px;
}

.server-card {
  display: grid;
  gap: 12px;
  padding: 18px 20px;
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 24px;
  background: #ffffff;
  box-shadow: 0 2px 8px -2px rgba(24, 24, 27, 0.04);
}

.server-card__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.server-card__identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.server-card__copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.server-card__name-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.server-card__name-row strong {
  font-size: 14.5px;
  font-weight: 700;
  color: #18181b;
}

.server-card__copy code {
  font-size: 11.5px;
  color: #71717a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.server-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.server-status-dot--ok {
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
}

.server-status-dot--off {
  background: #d4d4d8;
}

.server-card__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.server-tools-inline {
  padding-top: 10px;
  border-top: 1px solid #f4f4f5;
}

.server-tools-empty {
  font-size: 12px;
  color: #a1a1aa;
}

.server-tool-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.server-tool-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 10px;
  border: 1px solid #e4e4e7;
  border-radius: 12px;
  background: #fafaf9;
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}

.server-tool-chip--active {
  border-color: #818cf8;
  background: #eef2ff;
}

.server-tool-chip__main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.server-tool-chip__main code {
  font-size: 12px;
  font-weight: 600;
  color: #18181b;
}

.server-tool-chip__ops {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-left: 6px;
  border-left: 1px solid #e4e4e7;
}

.chip-op-btn {
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: #ffffff;
  color: #52525b;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.chip-op-btn:hover {
  background: #f4f4f5;
  color: #18181b;
}

/* 默认折叠的调用与审批记录栏（低调轻薄风格，对齐内置兜底模型） */
.audit-collapse-card {
  margin-top: 10px;
  border: 1px solid rgba(228, 228, 231, 0.85);
  border-radius: 18px;
  background: rgba(250, 250, 250, 0.9);
  overflow: hidden;
}

.audit-pending-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #fffbeb;
  color: #b45309;
  border: 1px solid rgba(253, 230, 138, 0.85);
  font-size: 11px;
  font-weight: 500;
}

.audit-collapse-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background-color 140ms ease;
}

.audit-collapse-bar:hover {
  background: rgba(244, 244, 245, 0.7);
}

.audit-collapse-bar__left {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #52525b;
}

.audit-collapse-bar__left strong {
  font-size: 13.5px;
  font-weight: 700;
  color: #18181b;
}

.audit-collapse-bar__right {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: #71717a;
}

.audit-collapse-caret {
  transition: transform 180ms var(--af-ease-spring);
}

.audit-collapse-caret--open {
  transform: rotate(180deg);
}

.audit-collapse-body {
  padding: 14px 20px 18px;
  border-top: 1px solid #f4f4f5;
}

.audit-empty-hint {
  margin: 0;
  padding: 12px 0;
  text-align: center;
  font-size: 12.5px;
  color: #a1a1aa;
}

/* 参数说明弹窗 */
.param-modal-panel {
  width: min(460px, 100%);
  display: grid;
  gap: 14px;
}

.param-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
}

.param-modal-head h2 {
  margin: 0 0 2px;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
}

.param-modal-close {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  cursor: pointer;
}

.param-modal-close:hover {
  background: rgba(35, 33, 30, 0.07);
  color: var(--paper-ink, #23211e);
}

.param-fields-list {
  display: grid;
  gap: 10px;
}

.param-field-card {
  display: grid;
  gap: 5px;
  padding: 11px 13px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  border: 0;
}

.param-field-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.param-field-card__top code {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
}

.param-field-card__tags {
  display: flex;
  align-items: center;
  gap: 6px;
}

.param-type-pill,
.param-req-pill {
  padding: 2px 8px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  font-size: 10.5px;
  font-weight: 600;
}

.param-type-pill {
  background: #e5e0d6;
  color: #4a4640;
}

.param-req-pill--yes {
  background: #f4e5e2;
  color: #9e3a33;
}

.param-req-pill--no {
  background: #e9e4da;
  color: #6c665d;
}

.param-field-card__desc {
  margin: 0;
  font-size: 12px;
  color: var(--paper-ink-muted, #6c665d);
  line-height: 1.5;
}

/* 共享弹窗与徽章样式 */
.mcp-modal-panel {
  width: min(620px, 100%);
  display: grid;
  gap: 14px;
}

.mcp-modal-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.mcp-modal-head h2 {
  margin: 0 0 2px;
  font-size: 16px;
}

.mcp-form__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.mcp-advanced-accordion {
  border: 1px solid var(--af-color-border);
  border-radius: 14px;
  background: #faf9f6;
  overflow: hidden;
}

.mcp-advanced-accordion__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--af-color-text-secondary);
  cursor: pointer;
  list-style: none;
}

.mcp-advanced-accordion[open] .mcp-advanced-caret {
  transform: rotate(180deg);
}

.mcp-advanced-caret {
  transition: transform 160ms ease;
}

.mcp-advanced-accordion__body {
  padding: 0 14px 14px;
}

.field {
  display: grid;
  gap: 5px;
}

.field span {
  font-size: 12px;
  font-weight: 600;
  color: #52525b;
}

.field input {
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--af-color-border-strong);
  border-radius: 12px;
  background: #faf9f6;
  font-size: 13px;
}

.field input:focus {
  background: #ffffff;
  border-color: var(--af-color-primary);
  outline: none;
}

.risk-badge,
.approval-tag,
.call-status {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.risk-badge--low {
  background: #ecfdf5;
  color: #059669;
}

.risk-badge--medium {
  background: #fef3c7;
  color: #b45309;
}

.risk-badge--high {
  background: #ffe4e6;
  color: #e11d48;
}

.approval-tag {
  background: #fef3c7;
  color: #b45309;
}

.call-status--pending_approval {
  background: #fef3c7;
  color: #b45309;
}

.call-status--succeeded,
.call-status--approved {
  background: #ecfdf5;
  color: #059669;
}

.call-status--failed,
.call-status--rejected,
.call-status--blocked {
  background: #ffe4e6;
  color: #e11d48;
}

.table-wrap {
  overflow-x: auto;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.data-table th,
.data-table td {
  padding: 10px 8px;
  border-bottom: 1px solid #f4f4f5;
  text-align: left;
  vertical-align: top;
}

.actions-cell {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.invoke-panel {
  padding: 14px;
  border: 1px solid #e4e4e7;
  border-radius: 16px;
  background: #fafaf9;
  display: grid;
  gap: 10px;
}

.invoke-panel__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.invoke-panel__head h3 {
  margin: 0;
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.invoke-textarea {
  width: 100%;
  padding: 10px;
  border: 1px solid #e4e4e7;
  border-radius: 12px;
  background: #ffffff;
  font-size: 12px;
  resize: none;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
}

.sub-text {
  font-size: 12px;
  color: #71717a;
}

.error-inline {
  margin: 0;
  color: #e11d48;
  font-size: 12px;
}

@media (max-width: 760px) {
  .builtin-grid,
  .mcp-form__grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .builtin-card,
  .builtin-watermark,
  .mcp-slot-dashed,
  .mcp-slot-preset {
    transition: none;
  }
}
</style>
