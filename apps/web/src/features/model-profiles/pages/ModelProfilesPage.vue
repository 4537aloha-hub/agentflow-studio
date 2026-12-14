<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  ModelProfileRecord,
  ModelProviderType,
  RuntimeEnvModelSummary,
} from '@agentflow/shared-types';
import PageHeader from '@/components/common/PageHeader.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
import {
  createModelProfile,
  deleteModelProfile,
  listModelProfiles,
  testModelProfile,
  updateModelProfile,
} from '@/api/model-profiles';
import { ApiError } from '@/api/http';
import { useWorkspaceStore } from '@/stores/workspaces';

const workspaceStore = useWorkspaceStore();
const workspaceId = computed(() => workspaceStore.currentWorkspaceId);
const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspaceStore.currentWorkspace?.role ?? ''),
);

const loading = ref(true);
const loadError = ref('');
const items = shallowRef<ModelProfileRecord[]>([]);
const runtimeEnv = shallowRef<RuntimeEnvModelSummary | null>(null);

const editorOpen = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const formError = ref('');
const actionMessage = ref('');
const testingId = ref('');
const deletingId = ref('');

const profileKey = ref('');
const name = ref('');
const provider = ref<ModelProviderType>('openai_compatible');
const model = ref('');
const baseUrl = ref('https://api.openai.com/v1');
const apiKey = ref('');
const clearApiKey = ref(false);
const temperatureMode = ref<'send' | 'omit'>('send');
const tokenParameter = ref<'max_completion_tokens' | 'max_tokens'>('max_completion_tokens');
const timeoutMs = ref(15_000);
const toolCallingSupported = ref(true);
const inputPriceText = ref('');
const outputPriceText = ref('');
const isDefault = ref(false);
const enabled = ref(true);

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return `${cause.message}（HTTP ${cause.status} · ${cause.code}）`;
  return cause instanceof Error ? cause.message : fallback;
}

async function loadProfiles() {
  const id = workspaceId.value;
  if (!id) {
    loading.value = false;
    loadError.value = '请先选择一个工作空间。';
    return;
  }
  loading.value = true;
  loadError.value = '';
  try {
    const res = await listModelProfiles(id);
    items.value = res.items;
    runtimeEnv.value = res.runtimeEnvProfile;
  } catch (cause) {
    loadError.value = formatError(cause, '模型配置列表加载失败。');
  } finally {
    loading.value = false;
  }
}

watch(
  () => workspaceId.value,
  () => {
    editorOpen.value = false;
    actionMessage.value = '';
    void loadProfiles();
  },
  { immediate: true },
);

function openCreate() {
  editingId.value = null;
  profileKey.value = '';
  name.value = '';
  provider.value = 'openai_compatible';
  model.value = 'gpt-4o-mini';
  baseUrl.value = 'https://api.openai.com/v1';
  apiKey.value = '';
  clearApiKey.value = false;
  temperatureMode.value = 'send';
  tokenParameter.value = 'max_completion_tokens';
  timeoutMs.value = 15_000;
  toolCallingSupported.value = true;
  inputPriceText.value = '';
  outputPriceText.value = '';
  isDefault.value = items.value.length === 0;
  enabled.value = true;
  formError.value = '';
  editorOpen.value = true;
}

function openEdit(record: ModelProfileRecord) {
  editingId.value = record.id;
  profileKey.value = record.profileKey;
  name.value = record.name;
  provider.value = record.provider;
  model.value = record.model;
  baseUrl.value = record.baseUrl ?? '';
  apiKey.value = '';
  clearApiKey.value = false;
  temperatureMode.value = record.temperatureMode;
  tokenParameter.value = record.tokenParameter;
  timeoutMs.value = record.timeoutMs;
  toolCallingSupported.value = record.toolCallingSupported;
  inputPriceText.value =
    record.inputPricePerMillionUsd !== null ? String(record.inputPricePerMillionUsd) : '';
  outputPriceText.value =
    record.outputPricePerMillionUsd !== null ? String(record.outputPricePerMillionUsd) : '';
  isDefault.value = record.isDefault;
  enabled.value = record.enabled;
  formError.value = '';
  editorOpen.value = true;
}

function parseOptionalPrice(raw: string, label: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 10_000) {
    throw new Error(`${label}必须为 0 至 10000 之间的数字。`);
  }
  return num;
}

async function submitForm() {
  const id = workspaceId.value;
  if (!id || !canWrite.value || saving.value) return;
  formError.value = '';
  actionMessage.value = '';

  let inputPrice: number | null;
  let outputPrice: number | null;
  try {
    inputPrice = parseOptionalPrice(inputPriceText.value, '输入单价');
    outputPrice = parseOptionalPrice(outputPriceText.value, '输出单价');
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '单价格式无效。';
    return;
  }

  saving.value = true;
  try {
    if (editingId.value) {
      await updateModelProfile(id, editingId.value, {
        name: name.value.trim(),
        provider: provider.value,
        model: model.value.trim(),
        baseUrl: provider.value === 'openai_compatible' ? baseUrl.value.trim() : null,
        ...(apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}),
        ...(clearApiKey.value ? { clearApiKey: true } : {}),
        temperatureMode: temperatureMode.value,
        tokenParameter: tokenParameter.value,
        timeoutMs: Number(timeoutMs.value) || 15_000,
        toolCallingSupported: toolCallingSupported.value,
        inputPricePerMillionUsd: inputPrice,
        outputPricePerMillionUsd: outputPrice,
        isDefault: isDefault.value,
        enabled: enabled.value,
      });
      actionMessage.value = `模型配置「${name.value.trim()}」已更新。`;
    } else {
      await createModelProfile(id, {
        profileKey: profileKey.value.trim(),
        name: name.value.trim(),
        provider: provider.value,
        model: model.value.trim(),
        baseUrl: provider.value === 'openai_compatible' ? baseUrl.value.trim() : null,
        ...(apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}),
        temperatureMode: temperatureMode.value,
        tokenParameter: tokenParameter.value,
        timeoutMs: Number(timeoutMs.value) || 15_000,
        toolCallingSupported: toolCallingSupported.value,
        inputPricePerMillionUsd: inputPrice,
        outputPricePerMillionUsd: outputPrice,
        isDefault: isDefault.value,
        enabled: enabled.value,
      });
      actionMessage.value = `模型配置「${name.value.trim()}」已创建。`;
    }
    editorOpen.value = false;
    apiKey.value = '';
    await loadProfiles();
  } catch (cause) {
    formError.value = formatError(cause, '保存模型配置失败。');
  } finally {
    saving.value = false;
  }
}

async function handleTest(record: ModelProfileRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || testingId.value) return;
  testingId.value = record.id;
  actionMessage.value = '';
  try {
    const res = await testModelProfile(id, record.id);
    actionMessage.value = `「${record.name}」连通性测试：${res.ok ? '成功' : '失败'}（${res.latencyMs} ms）— ${res.message}`;
    await loadProfiles();
  } catch (cause) {
    actionMessage.value = formatError(cause, '连通性测试失败。');
  } finally {
    testingId.value = '';
  }
}

async function handleDelete(record: ModelProfileRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || deletingId.value) return;
  deletingId.value = record.id;
  actionMessage.value = '';
  try {
    await deleteModelProfile(id, record.id);
    actionMessage.value = `模型配置「${record.name}」已删除。`;
    await loadProfiles();
  } catch (cause) {
    actionMessage.value = formatError(cause, '删除模型配置失败。');
  } finally {
    deletingId.value = '';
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
  if (!iso) return '从未测试';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : timeFormat.format(d);
}
</script>

<template>
  <div class="models-page">
    <PageHeader
      title="模型管理"
      description="集中管理工作空间级模型供应商配置、服务端 AES-256-GCM 加密密钥、Token 单价（联动运行分析成本核算）与连通性测试。"
    >
      <template #actions>
        <button v-if="canWrite" type="button" class="button button--primary" @click="openCreate">
          新建模型配置
        </button>
      </template>
    </PageHeader>

    <SectionCard
      v-if="runtimeEnv"
      title="Worker 运行时环境变量默认配置（只读）"
      subtitle="当工作流节点引用环境变量兜底 Profile 时生效；服务端环境变量密钥永不向浏览器暴露。"
    >
      <div class="env-strip">
        <span
          >Profile ID：<code>{{ runtimeEnv.profileKey }}</code></span
        >
        <span
          >供应商：<code>{{ runtimeEnv.provider }}</code></span
        >
        <span
          >模型：<code>{{ runtimeEnv.model ?? '未配置' }}</code></span
        >
        <span>Tool Calling：{{ runtimeEnv.toolCallingSupported ? '已启用' : '未启用' }}</span>
        <span :class="runtimeEnv.configured ? 'badge-ok' : 'badge-warn'">
          {{ runtimeEnv.configured ? '运行时已就绪' : '未配置' }}
        </span>
      </div>
    </SectionCard>

    <p v-if="actionMessage" class="action-banner" role="status">{{ actionMessage }}</p>

    <SectionCard v-if="editorOpen && canWrite" :title="editingId ? '编辑模型配置' : '新建模型配置'">
      <form class="model-form" @submit.prevent="submitForm">
        <div class="model-form__grid">
          <label class="field">
            <span>配置标识（profileKey，供 LLM/Agent 节点引用）</span>
            <input
              v-model="profileKey"
              type="text"
              required
              maxlength="80"
              placeholder="例如：gpt-4o-mini 或 mock-local"
              :disabled="Boolean(editingId) || saving"
            />
          </label>

          <label class="field">
            <span>展示名称</span>
            <input
              v-model="name"
              type="text"
              required
              maxlength="160"
              placeholder="例如：OpenAI GPT-4o Mini"
              :disabled="saving"
            />
          </label>

          <label class="field">
            <span>供应商类型</span>
            <select v-model="provider" :disabled="saving">
              <option value="openai_compatible">OpenAI-compatible（HTTPS 外部 API）</option>
              <option value="mock">Mock（受控本地模拟，无外部调用）</option>
            </select>
          </label>

          <label class="field">
            <span>模型名称（model）</span>
            <input
              v-model="model"
              type="text"
              required
              maxlength="160"
              placeholder="例如：gpt-4o-mini / mock-model"
              :disabled="saving"
            />
          </label>

          <label v-if="provider === 'openai_compatible'" class="field">
            <span>Base URL（仅允许公网 HTTPS，防止 SSRF）</span>
            <input
              v-model="baseUrl"
              type="url"
              required
              maxlength="500"
              placeholder="https://api.openai.com/v1"
              :disabled="saving"
            />
          </label>

          <label v-if="provider === 'openai_compatible'" class="field">
            <span>
              API Key（服务端 AES-256-GCM 加密保存，{{
                editingId ? '留空保持原密钥不变' : '绝不回显'
              }}）
            </span>
            <input
              v-model="apiKey"
              type="password"
              autocomplete="new-password"
              maxlength="500"
              placeholder="sk-..."
              :disabled="saving || clearApiKey"
            />
          </label>

          <label class="field">
            <span>请求超时（ms，1000–45000）</span>
            <input
              v-model.number="timeoutMs"
              type="number"
              min="1000"
              max="45000"
              :disabled="saving"
            />
          </label>

          <label class="field">
            <span>Token 上限参数名</span>
            <select v-model="tokenParameter" :disabled="saving">
              <option value="max_completion_tokens">max_completion_tokens（推荐）</option>
              <option value="max_tokens">max_tokens（兼容旧接口）</option>
            </select>
          </label>

          <label class="field">
            <span>输入单价（USD / 1M Tokens，可选）</span>
            <input
              v-model="inputPriceText"
              type="text"
              placeholder="留空则按系统默认或不可计算"
              :disabled="saving"
            />
          </label>

          <label class="field">
            <span>输出单价（USD / 1M Tokens，可选）</span>
            <input
              v-model="outputPriceText"
              type="text"
              placeholder="留空则按系统默认或不可计算"
              :disabled="saving"
            />
          </label>
        </div>

        <div class="checkbox-row">
          <label>
            <input v-model="toolCallingSupported" type="checkbox" :disabled="saving" />
            支持 Tool Calling（Agent 节点）
          </label>
          <label>
            <input v-model="isDefault" type="checkbox" :disabled="saving" />
            设为工作空间默认模型
          </label>
          <label>
            <input v-model="enabled" type="checkbox" :disabled="saving" />
            启用此配置
          </label>
          <label v-if="editingId && provider === 'openai_compatible'">
            <input v-model="clearApiKey" type="checkbox" :disabled="saving" />
            清除已保存的 API Key
          </label>
        </div>

        <p v-if="formError" class="error-text" role="alert">{{ formError }}</p>

        <div class="form-actions">
          <button type="submit" class="button button--primary" :disabled="saving">
            {{ saving ? '保存中…' : '保存模型配置' }}
          </button>
          <button
            type="button"
            class="button button--secondary"
            :disabled="saving"
            @click="editorOpen = false"
          >
            取消
          </button>
        </div>
      </form>
    </SectionCard>

    <SectionCard
      title="工作空间模型配置列表"
      subtitle="API Key 仅以 AES-256-GCM 密文落盘，界面只展示脱敏掩码。"
    >
      <LoadingState v-if="loading" message="正在读取模型配置…" />
      <ErrorState v-else-if="loadError" :description="loadError" @retry="loadProfiles" />
      <EmptyState
        v-else-if="!items.length"
        title="暂未添加工作空间模型配置"
        description="您可以点击右上角“新建模型配置”添加 OpenAI-compatible 供应商或受控 Mock 配置，也可继续使用 Worker 运行时默认环境变量配置。"
      />
      <div v-else class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>名称 / 标识</th>
              <th>供应商 / 模型</th>
              <th>密钥状态</th>
              <th>单价（$/1M）</th>
              <th>最近测试</th>
              <th v-if="canWrite">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.id">
              <td>
                <div class="name-cell">
                  <strong>{{ item.name }}</strong>
                  <span v-if="item.isDefault" class="badge-default">默认</span>
                  <span v-if="!item.enabled" class="badge-warn">已停用</span>
                </div>
                <div class="sub-text">
                  <code>{{ item.profileKey }}</code>
                </div>
              </td>
              <td>
                <div>
                  <code>{{ item.provider }}</code> · <code>{{ item.model }}</code>
                </div>
                <div v-if="item.baseUrl" class="sub-text">{{ item.baseUrl }}</div>
              </td>
              <td>
                <span v-if="item.provider === 'mock'" class="sub-text">无需密钥（Mock）</span>
                <span v-else-if="item.hasApiKey" class="badge-ok">
                  已加密 · <code>{{ item.apiKeyMasked ?? '••••' }}</code>
                </span>
                <span v-else class="badge-warn">未配置密钥</span>
              </td>
              <td>
                <template
                  v-if="
                    item.inputPricePerMillionUsd !== null && item.outputPricePerMillionUsd !== null
                  "
                >
                  入 ${{ item.inputPricePerMillionUsd }} / 出 ${{ item.outputPricePerMillionUsd }}
                </template>
                <span v-else class="sub-text">未配置单价</span>
              </td>
              <td>
                <div v-if="item.lastTestStatus">
                  <span :class="item.lastTestStatus === 'ok' ? 'badge-ok' : 'badge-err'">
                    {{ item.lastTestStatus === 'ok' ? '通过' : '失败' }}
                  </span>
                  <span class="sub-text"> · {{ formatTime(item.lastTestedAt) }}</span>
                </div>
                <div v-if="item.lastTestMessage" class="sub-text">{{ item.lastTestMessage }}</div>
                <span v-else class="sub-text">从未测试</span>
              </td>
              <td v-if="canWrite" class="actions-cell">
                <button
                  type="button"
                  class="button button--secondary button--sm"
                  :disabled="testingId === item.id"
                  @click="handleTest(item)"
                >
                  {{ testingId === item.id ? '测试中…' : '测试连通' }}
                </button>
                <button
                  type="button"
                  class="button button--secondary button--sm"
                  @click="openEdit(item)"
                >
                  编辑
                </button>
                <button
                  type="button"
                  class="button button--secondary button--sm"
                  :disabled="deletingId === item.id"
                  @click="handleDelete(item)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </SectionCard>
  </div>
</template>

<style scoped lang="scss">
.models-page {
  display: grid;
  gap: 18px;
}

.env-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 20px;
  align-items: center;
  font-size: 13px;
}

.action-banner {
  margin: 0;
  padding: 10px 14px;
  border-radius: 8px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e3a8a;
  font-size: 13px;
}

.model-form {
  display: grid;
  gap: 14px;
}

.model-form__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px 16px;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 13px;

  input,
  select {
    padding: 7px 10px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 6px;
    background: var(--af-color-surface, #fff);
    font: inherit;
  }
}

.checkbox-row {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;

  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
}

.form-actions {
  display: flex;
  gap: 8px;
}

.error-text {
  margin: 0;
  color: #b91c1c;
  font-size: 13px;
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

.name-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sub-text {
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}

.badge-default,
.badge-ok,
.badge-warn,
.badge-err {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
}

.badge-default {
  background: #dbeafe;
  color: #1d4ed8;
}

.badge-ok {
  background: #dcfce7;
  color: #15803d;
}

.badge-warn {
  background: #fef3c7;
  color: #92400e;
}

.badge-err {
  background: #fee2e2;
  color: #991b1b;
}

.actions-cell {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.button--sm {
  padding: 4px 10px;
  font-size: 12px;
}
</style>
