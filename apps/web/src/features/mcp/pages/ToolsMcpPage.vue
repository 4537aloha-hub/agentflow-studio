<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  JsonValue,
  McpCallStatus,
  McpServerRecord,
  McpToolCallAuditRecord,
  McpToolRecord,
  McpToolRiskLevel,
  McpWorkspaceOverview,
} from '@agentflow/shared-types';
import PageHeader from '@/components/common/PageHeader.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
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

// Create MCP server form state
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
const deletingServerId = ref('');

// Tool invoke drawer/panel state
const activeTool = shallowRef<McpToolRecord | null>(null);
const invokeJsonText = ref('{}');
const invoking = ref(false);
const busyCallId = ref('');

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

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return `${cause.message}（HTTP ${cause.status} · ${cause.code}）`;
  return cause instanceof Error ? cause.message : fallback;
}

async function loadOverview() {
  const id = workspaceId.value;
  if (!id) {
    loading.value = false;
    loadError.value = '请先选择一个工作空间。';
    return;
  }
  loading.value = true;
  loadError.value = '';
  try {
    overview.value = await getMcpOverview(id);
  } catch (cause) {
    loadError.value = formatError(cause, '工具与 MCP 目录加载失败。');
  } finally {
    loading.value = false;
  }
}

watch(
  () => workspaceId.value,
  () => {
    showServerForm.value = false;
    activeTool.value = null;
    actionBanner.value = '';
    actionError.value = '';
    void loadOverview();
  },
  { immediate: true },
);

function openCreateServer() {
  serverName.value = '';
  serverDesc.value = '';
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
    actionBanner.value = `已从「${server.name}」成功同步 ${res.syncedCount} 个真实 MCP 工具与参数 Schema。`;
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
  activeTool.value = tool;
  const props = tool.inputSchema.properties ?? {};
  const template: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(props)) {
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
      actionBanner.value = `高风险工具「${tool.toolName}」已拦截并进入人工审批队列（审计 ID：${audit.id.slice(0, 8)}）。`;
    } else if (audit.status === 'succeeded') {
      actionBanner.value = `工具「${tool.toolName}」执行成功（${audit.durationMs ?? 0} ms）。`;
    } else {
      actionError.value = `工具「${tool.toolName}」调用失败：${audit.safeErrorMessage ?? audit.errorCode ?? '未知错误'}（可在下方审计记录点击重试）。`;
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
        ? `已批准并成功执行高风险工具「${call.toolName}」（${updated.durationMs ?? 0} ms）。`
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
    actionBanner.value = `已拒绝高风险工具「${call.toolName}」的执行请求。`;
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
      actionBanner.value = `工具「${call.toolName}」重试成功（累计重试 ${updated.retryCount} 次，耗时 ${updated.durationMs ?? 0} ms）。`;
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
    <PageHeader
      title="工具与 MCP 管理"
      description="仅由后端受控连接经授权的 MCP Server：支持 JSON-RPC 工具能力同步、参数 Schema 校验、高风险人工审批拦截、失败重试与全量审计。"
    >
      <template #actions>
        <button
          v-if="canWrite"
          type="button"
          class="button button--primary"
          @click="openCreateServer"
        >
          添加 MCP Server
        </button>
      </template>
    </PageHeader>

    <p v-if="actionBanner" class="banner banner--ok" role="status">{{ actionBanner }}</p>
    <p v-if="actionError" class="banner banner--err" role="alert">{{ actionError }}</p>

    <LoadingState v-if="loading && !overview" message="正在加载工具目录与 MCP 连接…" />
    <ErrorState
      v-else-if="loadError"
      title="加载失败"
      :description="loadError"
      @retry="loadOverview"
    />

    <template v-else-if="overview">
      <SectionCard
        v-if="showServerForm && canWrite"
        title="新增受控 MCP Server 连接"
        :subtitle="
          overview.allowedOriginsConfigured.length
            ? `服务端当前白名单仅允许：${overview.allowedOriginsConfigured.join('、')}`
            : '未配置 MCP_ALLOWED_ORIGINS 时，仅允许公网 HTTPS Endpoint（禁止内网 SSRF）。'
        "
      >
        <form class="mcp-form" @submit.prevent="submitServer">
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
              <span>认证凭据（AES-256-GCM 加密存储，绝不回显）</span>
              <input
                v-model="serverAuthSecret"
                type="password"
                autocomplete="new-password"
                maxlength="500"
                placeholder="可选，留空表示无认证头"
                :disabled="savingServer"
              />
            </label>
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
          <label class="field">
            <span>用途说明</span>
            <input
              v-model="serverDesc"
              type="text"
              maxlength="1000"
              placeholder="简要描述该 MCP Server 提供的受控能力"
              :disabled="savingServer"
            />
          </label>
          <div class="form-actions">
            <button type="submit" class="button button--primary" :disabled="savingServer">
              {{ savingServer ? '保存中…' : '保存 MCP Server' }}
            </button>
            <button
              type="button"
              class="button button--secondary"
              :disabled="savingServer"
              @click="showServerForm = false"
            >
              取消
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard
        title="内置受控工具目录（Agent 节点原生）"
        subtitle="由 Worker ToolRegistry 强类型注册与沙箱化执行，禁止任意脚本执行。"
      >
        <div class="builtin-grid">
          <article v-for="tool in overview.builtinTools" :key="tool.name" class="builtin-card">
            <div class="builtin-card__head">
              <strong>{{ tool.title }}</strong>
              <code>{{ tool.name }}</code>
              <span :class="`risk-badge risk-badge--${tool.riskLevel}`">
                {{ riskLabels[tool.riskLevel] }}
              </span>
              <span v-if="tool.requireApproval" class="approval-tag">需人工审批</span>
            </div>
            <p>{{ tool.description }}</p>
          </article>
        </div>
      </SectionCard>

      <SectionCard
        title="已授权 MCP Server 连接"
        :subtitle="
          overview.allowedOriginsConfigured.length
            ? `服务端白名单：${overview.allowedOriginsConfigured.join('、')}`
            : '安全策略：仅允许公网 HTTPS（可通过服务端 MCP_ALLOWED_ORIGINS 显式授权特定端点）'
        "
      >
        <EmptyState
          v-if="!overview.servers.length"
          title="尚未连接 MCP Server"
          description="点击右上角“添加 MCP Server”接入经白名单授权的外部 MCP 服务，然后点击“同步工具”拉取真实工具清单。"
        />
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>名称 / Endpoint</th>
                <th>凭据状态</th>
                <th>限制策略</th>
                <th>工具同步状态</th>
                <th v-if="canWrite">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="srv in overview.servers" :key="srv.id">
                <td>
                  <strong>{{ srv.name }}</strong>
                  <div class="sub-text">
                    <code>{{ srv.endpointUrl }}</code>
                  </div>
                </td>
                <td>
                  <span v-if="srv.hasAuthSecret" class="status-ok">
                    {{ srv.authHeaderName }} · <code>{{ srv.authSecretMasked ?? '••••' }}</code>
                  </span>
                  <span v-else class="sub-text">无认证头</span>
                </td>
                <td>
                  <div>超时 {{ srv.timeoutMs }} ms</div>
                  <div class="sub-text">输出 ≤ {{ Math.round(srv.maxOutputBytes / 1024) }} KB</div>
                </td>
                <td>
                  <div>已同步 {{ srv.toolCount }} 个工具</div>
                  <div v-if="srv.lastSyncStatus === 'ok'" class="sub-text">
                    最近同步：{{ formatTime(srv.lastSyncedAt) }}
                  </div>
                  <div v-else-if="srv.lastSyncStatus === 'failed'" class="error-inline">
                    同步失败：{{ srv.lastSyncError }}
                  </div>
                </td>
                <td v-if="canWrite" class="actions-cell">
                  <button
                    type="button"
                    class="button button--primary button--sm"
                    :disabled="syncingServerId === srv.id"
                    @click="handleSyncServer(srv)"
                  >
                    {{ syncingServerId === srv.id ? '同步中…' : '同步工具' }}
                  </button>
                  <button
                    type="button"
                    class="button button--secondary button--sm"
                    :disabled="deletingServerId === srv.id"
                    @click="handleDeleteServer(srv)"
                  >
                    删除
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard
        title="已同步 MCP 工具目录与受控调用"
        subtitle="工具参数依据真实同步的 JSON Schema 校验；标记为高风险或需审批的工具调用将先拦截进入审批队列。"
      >
        <EmptyState
          v-if="!overview.tools.length"
          title="暂无已同步的 MCP 工具"
          description="请先在上方添加 MCP Server 并点击“同步工具”。"
        />
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>工具名 / 所属 Server</th>
                <th>功能描述</th>
                <th>风险与审批策略</th>
                <th>参数 Schema</th>
                <th v-if="canWrite">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="tool in overview.tools" :key="tool.id">
                <td>
                  <code>{{ tool.toolName }}</code>
                  <div class="sub-text">{{ tool.serverName }}</div>
                </td>
                <td>{{ tool.description ?? '—' }}</td>
                <td>
                  <span :class="`risk-badge risk-badge--${tool.riskLevel}`">
                    {{ riskLabels[tool.riskLevel] }}
                  </span>
                  <span v-if="tool.requireApproval" class="approval-tag">需人工审批</span>
                </td>
                <td>
                  <code class="schema-preview">
                    {{ Object.keys(tool.inputSchema.properties ?? {}).join(', ') || '无参数' }}
                  </code>
                </td>
                <td v-if="canWrite" class="actions-cell">
                  <button
                    type="button"
                    class="button button--primary button--sm"
                    @click="selectToolForInvoke(tool)"
                  >
                    测试调用
                  </button>
                  <button
                    type="button"
                    class="button button--secondary button--sm"
                    @click="toggleToolApproval(tool)"
                  >
                    {{ tool.requireApproval ? '关闭审批' : '强制审批' }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="activeTool && canWrite" class="invoke-panel">
          <div class="invoke-panel__head">
            <h3>
              受控调用：<code>{{ activeTool.toolName }}</code>
              <span :class="`risk-badge risk-badge--${activeTool.riskLevel}`">
                {{ riskLabels[activeTool.riskLevel] }}
              </span>
            </h3>
            <button
              type="button"
              class="button button--secondary button--sm"
              @click="activeTool = null"
            >
              关闭
            </button>
          </div>
          <p class="sub-text">
            必填字段：{{ (activeTool.inputSchema.required ?? []).join('、') || '无' }}
            <template v-if="activeTool.requireApproval || activeTool.riskLevel === 'high'">
              · 本工具受高风险审批策略保护，提交后将进入待审批队列。
            </template>
          </p>
          <textarea
            v-model="invokeJsonText"
            class="invoke-textarea"
            rows="5"
            spellcheck="false"
            aria-label="MCP 工具调用参数 JSON"
          />
          <div class="form-actions">
            <button
              type="button"
              class="button button--primary"
              :disabled="invoking"
              @click="submitInvoke"
            >
              {{ invoking ? '执行中…' : '提交受控调用' }}
            </button>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="MCP 高风险审批队列与调用审计日志"
        subtitle="所有审批决策、失败原因、重试次数与脱敏输出均持久化留痕。"
      >
        <EmptyState
          v-if="!overview.recentCalls.length"
          title="暂无 MCP 工具调用记录"
          description="发起一次受控 MCP 工具调用后，审计与审批记录将显示在此处。"
        />
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>时间 / 工具</th>
                <th>状态</th>
                <th>参数（已脱敏）</th>
                <th>结果 / 错误信息</th>
                <th>重试 / 耗时</th>
                <th v-if="canWrite">审批 / 重试</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="call in overview.recentCalls" :key="call.id">
                <td>
                  <div>
                    <code>{{ call.toolName }}</code>
                  </div>
                  <div class="sub-text">
                    {{ call.serverName }} · {{ formatTime(call.createdAt) }}
                  </div>
                </td>
                <td>
                  <span :class="`call-status call-status--${call.status}`">
                    {{ callStatusLabels[call.status] }}
                  </span>
                </td>
                <td>
                  <pre class="mini-json">{{ JSON.stringify(call.arguments) }}</pre>
                </td>
                <td>
                  <div v-if="call.errorCode" class="error-inline">
                    <code>{{ call.errorCode }}</code>：{{ call.safeErrorMessage }}
                  </div>
                  <pre v-else-if="call.output !== null" class="mini-json">{{
                    JSON.stringify(call.output)
                  }}</pre>
                  <span v-else class="sub-text">
                    {{ call.decisionReason ?? '等待执行' }}
                  </span>
                </td>
                <td>
                  <div>重试 {{ call.retryCount }} 次</div>
                  <div class="sub-text">
                    {{ call.durationMs !== null ? `${call.durationMs} ms` : '—' }}
                  </div>
                </td>
                <td v-if="canWrite" class="actions-cell">
                  <template v-if="call.status === 'pending_approval'">
                    <button
                      type="button"
                      class="button button--primary button--sm"
                      :disabled="busyCallId === call.id"
                      @click="handleApproveCall(call)"
                    >
                      批准并执行
                    </button>
                    <button
                      type="button"
                      class="button button--secondary button--sm"
                      :disabled="busyCallId === call.id"
                      @click="handleRejectCall(call)"
                    >
                      拒绝
                    </button>
                  </template>
                  <button
                    v-else-if="call.status === 'failed'"
                    type="button"
                    class="button button--secondary button--sm"
                    :disabled="busyCallId === call.id"
                    @click="handleRetryCall(call)"
                  >
                    重试
                  </button>
                  <span v-else class="sub-text">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SectionCard>
    </template>
  </div>
</template>

<style scoped lang="scss">
.mcp-page {
  display: grid;
  gap: 18px;
}

.banner {
  margin: 0;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 13px;
}

.banner--ok {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e3a8a;
}

.banner--err {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}

.mcp-form {
  display: grid;
  gap: 12px;
}

.mcp-form__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px 16px;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 13px;

  input {
    padding: 7px 10px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 6px;
    background: var(--af-color-surface, #fff);
    font: inherit;
  }
}

.builtin-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 12px;
}

.builtin-card {
  padding: 14px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;

  p {
    margin: 8px 0 0;
    font-size: 13px;
    color: #475569;
  }
}

.builtin-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.risk-badge,
.approval-tag,
.call-status {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
}

.risk-badge--low {
  background: #dcfce7;
  color: #166534;
}

.risk-badge--medium {
  background: #fef3c7;
  color: #92400e;
}

.risk-badge--high {
  background: #fee2e2;
  color: #991b1b;
}

.approval-tag {
  margin-left: 4px;
  background: #e0e7ff;
  color: #3730a3;
}

.call-status--pending_approval {
  background: #fef3c7;
  color: #92400e;
}

.call-status--succeeded {
  background: #dcfce7;
  color: #166534;
}

.call-status--failed,
.call-status--rejected,
.call-status--blocked {
  background: #fee2e2;
  color: #991b1b;
}

.call-status--approved {
  background: #dbeafe;
  color: #1d4ed8;
}

.table-wrap {
  overflow-x: auto;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;

  th,
  td {
    padding: 10px 12px;
    border-bottom: 1px solid #e2e8f0;
    text-align: left;
    vertical-align: top;
  }

  th {
    background: #f8fafc;
    color: #475569;
    font-weight: 600;
  }
}

.sub-text {
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}

.status-ok {
  color: #15803d;
  font-weight: 500;
}

.error-inline {
  color: #b91c1c;
  font-size: 12px;
}

.actions-cell {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.invoke-panel {
  margin-top: 16px;
  padding: 14px 16px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  display: grid;
  gap: 10px;
}

.invoke-panel__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;

  h3 {
    margin: 0;
    font-size: 15px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
}

.invoke-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
}

.mini-json {
  margin: 0;
  max-width: 280px;
  max-height: 96px;
  overflow: auto;
  font-size: 11px;
  background: #f1f5f9;
  padding: 4px 6px;
  border-radius: 4px;
  white-space: pre-wrap;
  word-break: break-all;
}

.schema-preview {
  font-size: 12px;
}

.form-actions {
  display: flex;
  gap: 8px;
}

.button--sm {
  padding: 4px 10px;
  font-size: 12px;
}
</style>
