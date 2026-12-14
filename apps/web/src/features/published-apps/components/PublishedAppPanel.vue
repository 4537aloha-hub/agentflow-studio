<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  PublishedAppAccessMode,
  PublishedAppConfigRecord,
  PublishedAppInputField,
} from '@agentflow/shared-types';
import SectionCard from '@/components/common/SectionCard.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import { listWorkflowVersions } from '@/api/content';
import type { WorkflowVersionSummary } from '@/api/content';
import {
  createPublishedAppToken,
  getPublishedAppConfig,
  revokePublishedAppToken,
  upsertPublishedAppConfig,
} from '@/api/published-apps';
import { ApiError } from '@/api/http';

const props = defineProps<{
  workspaceId: string;
  workflowId: string;
  workflowName: string;
  canWrite: boolean;
  versionsSignal?: number;
}>();

const loading = ref(true);
const loadError = ref('');
const saving = ref(false);
const saveMessage = ref('');
const saveError = ref('');

interface EditableInputField {
  name: string;
  label: string;
  type: PublishedAppInputField['type'];
  required: boolean;
  placeholder: string;
}

const versions = shallowRef<WorkflowVersionSummary[]>([]);
const config = shallowRef<PublishedAppConfigRecord | null>(null);

const selectedVersionId = ref('');
const appName = ref('');
const appIcon = ref('🚀');
const appDescription = ref('');
const appSlug = ref('');
const accessMode = ref<PublishedAppAccessMode>('private');
const enabled = ref(true);
const rateLimitPerMinute = ref(30);
const maxInputBytes = ref(32_768);
const inputFields = ref<EditableInputField[]>([]);

const newTokenName = ref('');
const creatingToken = ref(false);
const tokenError = ref('');
const revealedPlainToken = ref('');
const revokingTokenId = ref('');

const iconPresets = ['🚀', '🤖', '📚', '⚡', '🔎', '💬'];

const accessModeLabels: Record<PublishedAppAccessMode, string> = {
  private: '私有应用（默认 · 仅工作空间成员或 API Token）',
  token_only: '仅 API Token 调用（后端/脚本集成）',
  public: '公共链接（匿名可访问，仍受限流与输入保护）',
};

const webAppUrl = computed(() => {
  if (!config.value) return '';
  if (typeof window === 'undefined') return `/apps/${config.value.slug}`;
  return `${window.location.origin}/apps/${config.value.slug}`;
});

const invokeEndpointUrl = computed(() => {
  if (!config.value) return '';
  if (typeof window === 'undefined') return `/api/published-apps/${config.value.slug}/runs`;
  return `${window.location.origin}/api/published-apps/${config.value.slug}/runs`;
});

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return `${cause.message}（HTTP ${cause.status} · ${cause.code}）`;
  return cause instanceof Error ? cause.message : fallback;
}

function hydrateForm(
  record: PublishedAppConfigRecord | null,
  versionList: WorkflowVersionSummary[],
) {
  if (record) {
    selectedVersionId.value = record.workflowVersionId;
    appName.value = record.name;
    appIcon.value = record.icon;
    appDescription.value = record.description ?? '';
    appSlug.value = record.slug;
    accessMode.value = record.accessMode;
    enabled.value = record.enabled;
    rateLimitPerMinute.value = record.rateLimitPerMinute;
    maxInputBytes.value = record.maxInputBytes;
    inputFields.value = record.inputConfig.map((field) => ({
      name: field.name,
      label: field.label,
      type: field.type,
      required: field.required,
      placeholder: field.placeholder ?? '',
    }));
  } else {
    selectedVersionId.value = versionList[0]?.id ?? '';
    appName.value = props.workflowName || '已发布 AI 应用';
    appIcon.value = '🚀';
    appDescription.value = '';
    appSlug.value = '';
    accessMode.value = 'private';
    enabled.value = true;
    rateLimitPerMinute.value = 30;
    maxInputBytes.value = 32_768;
    inputFields.value = [];
  }
}

async function loadAll() {
  loading.value = true;
  loadError.value = '';
  try {
    const [versionPage, appConfig] = await Promise.all([
      listWorkflowVersions(props.workspaceId, props.workflowId, 1, 50),
      getPublishedAppConfig(props.workspaceId, props.workflowId),
    ]);
    versions.value = versionPage.items;
    config.value = appConfig;
    hydrateForm(appConfig, versionPage.items);
  } catch (cause) {
    loadError.value = formatError(cause, 'WebApp 发布配置加载失败。');
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.workspaceId, props.workflowId, props.versionsSignal ?? 0] as const,
  () => void loadAll(),
  { immediate: true },
);

function addInputField() {
  inputFields.value.push({
    name: `field_${inputFields.value.length + 1}`,
    label: `输入项 ${inputFields.value.length + 1}`,
    type: 'string',
    required: true,
    placeholder: '',
  });
}

function removeInputField(index: number) {
  inputFields.value.splice(index, 1);
}

async function saveConfig() {
  if (!props.canWrite || saving.value) return;
  saveError.value = '';
  saveMessage.value = '';
  if (!selectedVersionId.value) {
    saveError.value = '请先至少发布一个不可变版本，再配置对外 WebApp。';
    return;
  }
  if (!appName.value.trim()) {
    saveError.value = '请输入 WebApp 名称。';
    return;
  }
  saving.value = true;
  try {
    const cleanedFields = inputFields.value
      .filter((f) => f.name.trim() && f.label.trim())
      .map((f) => ({
        name: f.name.trim(),
        label: f.label.trim(),
        type: f.type,
        required: f.required,
        ...(f.placeholder?.trim() ? { placeholder: f.placeholder.trim() } : {}),
      }));
    const saved = await upsertPublishedAppConfig(props.workspaceId, props.workflowId, {
      workflowVersionId: selectedVersionId.value,
      name: appName.value.trim(),
      description: appDescription.value.trim() || null,
      icon: appIcon.value.trim() || '🚀',
      ...(appSlug.value.trim() ? { slug: appSlug.value.trim().toLowerCase() } : {}),
      uiMode: 'form',
      accessMode: accessMode.value,
      enabled: enabled.value,
      ...(cleanedFields.length ? { inputConfig: cleanedFields } : {}),
      rateLimitPerMinute: Number(rateLimitPerMinute.value) || 30,
      maxInputBytes: Number(maxInputBytes.value) || 32_768,
    });
    config.value = saved;
    hydrateForm(saved, versions.value);
    saveMessage.value = `WebApp 发布配置已保存（绑定版本 v${saved.versionNumber} · 访问模式：${saved.accessMode}）。`;
  } catch (cause) {
    saveError.value = formatError(cause, '保存 WebApp 发布配置失败。');
  } finally {
    saving.value = false;
  }
}

async function handleCreateToken() {
  if (!props.canWrite || !config.value || creatingToken.value) return;
  tokenError.value = '';
  revealedPlainToken.value = '';
  const name = newTokenName.value.trim();
  if (!name) {
    tokenError.value = '请输入 Token 名称。';
    return;
  }
  creatingToken.value = true;
  try {
    const created = await createPublishedAppToken(props.workspaceId, props.workflowId, { name });
    revealedPlainToken.value = created.plainToken;
    newTokenName.value = '';
    await loadAll();
  } catch (cause) {
    tokenError.value = formatError(cause, '创建 API Token 失败。');
  } finally {
    creatingToken.value = false;
  }
}

async function handleRevokeToken(tokenId: string) {
  if (!props.canWrite || revokingTokenId.value) return;
  revokingTokenId.value = tokenId;
  tokenError.value = '';
  try {
    await revokePublishedAppToken(props.workspaceId, props.workflowId, tokenId);
    await loadAll();
  } catch (cause) {
    tokenError.value = formatError(cause, '吊销 API Token 失败。');
  } finally {
    revokingTokenId.value = '';
  }
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    saveMessage.value = '已复制到剪贴板。';
  } catch {
    saveMessage.value = '请手动选中复制。';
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
  <SectionCard
    title="WebApp 发布与受控调用 API"
    subtitle="基于已发布的不可变版本生成独立表单 WebApp 与受控调用端点。默认私有访问，API Token 明文仅在创建时展示一次。"
  >
    <LoadingState v-if="loading" message="正在读取 WebApp 发布配置…" />
    <ErrorState v-else-if="loadError" :description="loadError" @retry="loadAll" />
    <div v-else-if="!versions.length" class="webapp-empty">
      <p>当前工作流尚无不可变发布版本。请先在上方发布一个不可变版本（v1），再配置独立 WebApp。</p>
    </div>

    <div v-else class="webapp-panel">
      <div v-if="config" class="webapp-status-bar">
        <div class="webapp-status-bar__info">
          <span class="webapp-icon-badge">{{ config.icon }}</span>
          <div>
            <strong>{{ config.name }}</strong>
            <div class="webapp-status-bar__meta">
              绑定不可变版本 <code>v{{ config.versionNumber }}</code
              >（Hash <code>{{ config.definitionHashPrefix }}</code>） · 状态：
              <span :class="config.available ? 'status-ok' : 'status-bad'">
                {{ config.available ? '可用' : `不可用（${config.unavailableReason}）` }}
              </span>
            </div>
          </div>
        </div>
        <div class="webapp-status-bar__actions">
          <RouterLink
            class="button button--primary"
            :to="{ name: 'published-webapp', params: { slug: config.slug } }"
            target="_blank"
          >
            打开独立 WebApp
          </RouterLink>
          <button type="button" class="button button--secondary" @click="copyText(webAppUrl)">
            复制应用链接
          </button>
          <button
            type="button"
            class="button button--secondary"
            @click="copyText(invokeEndpointUrl)"
          >
            复制调用 API
          </button>
        </div>
      </div>

      <form class="webapp-form" @submit.prevent="saveConfig">
        <div class="webapp-form__grid">
          <label class="field">
            <span>绑定不可变版本</span>
            <select v-model="selectedVersionId" :disabled="!canWrite || saving">
              <option v-for="ver in versions" :key="ver.id" :value="ver.id">
                v{{ ver.versionNumber }}（Schema {{ ver.schemaVersion }} ·
                {{ ver.definitionHash.slice(0, 8) }}）
              </option>
            </select>
          </label>

          <label class="field">
            <span>WebApp 名称</span>
            <input
              v-model="appName"
              type="text"
              maxlength="160"
              placeholder="例如：企业知识库问答助手"
              :disabled="!canWrite || saving"
            />
          </label>

          <label class="field">
            <span>应用图标</span>
            <div class="icon-row">
              <input
                v-model="appIcon"
                type="text"
                maxlength="16"
                class="icon-input"
                :disabled="!canWrite || saving"
              />
              <button
                v-for="preset in iconPresets"
                :key="preset"
                type="button"
                class="icon-preset"
                :disabled="!canWrite || saving"
                @click="appIcon = preset"
              >
                {{ preset }}
              </button>
            </div>
          </label>

          <label class="field">
            <span>访问路径 Slug（可选，留空自动生成）</span>
            <input
              v-model="appSlug"
              type="text"
              maxlength="64"
              placeholder="例如：enterprise-rag-demo"
              :disabled="!canWrite || saving"
            />
          </label>

          <label class="field">
            <span>访问控制模式</span>
            <select v-model="accessMode" :disabled="!canWrite || saving">
              <option value="private">{{ accessModeLabels.private }}</option>
              <option value="token_only">{{ accessModeLabels.token_only }}</option>
              <option value="public">{{ accessModeLabels.public }}</option>
            </select>
          </label>

          <label class="field">
            <span>每分钟调用限流（次/分钟）</span>
            <input
              v-model.number="rateLimitPerMinute"
              type="number"
              min="1"
              max="600"
              :disabled="!canWrite || saving"
            />
          </label>

          <label class="field">
            <span>单次入参上限（字节）</span>
            <input
              v-model.number="maxInputBytes"
              type="number"
              min="512"
              max="64000"
              :disabled="!canWrite || saving"
            />
          </label>

          <label class="field field--checkbox">
            <input v-model="enabled" type="checkbox" :disabled="!canWrite || saving" />
            <span>启用对外服务（关闭后访问者将看到明确“版本不可用”提示）</span>
          </label>
        </div>

        <label class="field">
          <span>应用简介</span>
          <textarea
            v-model="appDescription"
            rows="2"
            maxlength="1000"
            placeholder="说明该独立 WebApp 的用途与输入格式"
            :disabled="!canWrite || saving"
          />
        </label>

        <div class="input-fields-section">
          <div class="input-fields-section__head">
            <strong>表单入参配置（留空则自动根据工作流 Start Input Schema 推导）</strong>
            <button
              v-if="canWrite"
              type="button"
              class="button button--secondary button--sm"
              @click="addInputField"
            >
              添加入参字段
            </button>
          </div>
          <div v-if="inputFields.length" class="input-fields-list">
            <div v-for="(field, idx) in inputFields" :key="idx" class="input-field-row">
              <input
                v-model="field.name"
                type="text"
                placeholder="字段 key（如 question）"
                :disabled="!canWrite"
              />
              <input
                v-model="field.label"
                type="text"
                placeholder="表单标题"
                :disabled="!canWrite"
              />
              <select v-model="field.type" :disabled="!canWrite">
                <option value="string">文本</option>
                <option value="number">数字</option>
                <option value="boolean">布尔</option>
                <option value="json">JSON</option>
              </select>
              <input
                v-model="field.placeholder"
                type="text"
                placeholder="占位提示"
                :disabled="!canWrite"
              />
              <label class="required-check">
                <input v-model="field.required" type="checkbox" :disabled="!canWrite" />
                必填
              </label>
              <button
                v-if="canWrite"
                type="button"
                class="button button--secondary button--sm"
                @click="removeInputField(idx)"
              >
                移除
              </button>
            </div>
          </div>
        </div>

        <p v-if="saveError" class="feedback feedback--error" role="alert">{{ saveError }}</p>
        <p v-if="saveMessage" class="feedback feedback--ok" role="status">{{ saveMessage }}</p>

        <div v-if="canWrite" class="webapp-form__actions">
          <button type="submit" class="button button--primary" :disabled="saving">
            {{ saving ? '保存中…' : config ? '更新 WebApp 发布配置' : '发布为独立 WebApp' }}
          </button>
        </div>
      </form>

      <div v-if="config" class="sub-block">
        <h3>API Token 管理</h3>
        <p class="sub-block__hint">
          支持通过 <code>Authorization: Bearer af_app_...</code> 或 <code>X-Api-Key</code> 调用
          <code>POST /api/published-apps/{{ config.slug }}/runs</code>。明文仅在创建时显示一次。
        </p>

        <div v-if="canWrite" class="token-create-row">
          <input
            v-model="newTokenName"
            type="text"
            maxlength="120"
            placeholder="输入 Token 名称（如 生产集成密钥）"
            aria-label="新 API Token 名称"
            :disabled="creatingToken"
          />
          <button
            type="button"
            class="button button--primary"
            :disabled="creatingToken"
            @click="handleCreateToken"
          >
            {{ creatingToken ? '生成中…' : '创建 API Token' }}
          </button>
        </div>

        <p v-if="tokenError" class="feedback feedback--error" role="alert">{{ tokenError }}</p>

        <div v-if="revealedPlainToken" class="plain-token-banner" role="status">
          <strong>请立即保存此 API Token 明文（仅显示这一次，刷新或关闭后无法再次查看）：</strong>
          <div class="plain-token-banner__value">
            <code>{{ revealedPlainToken }}</code>
            <button
              type="button"
              class="button button--secondary button--sm"
              @click="copyText(revealedPlainToken)"
            >
              复制明文
            </button>
            <button
              type="button"
              class="button button--secondary button--sm"
              @click="revealedPlainToken = ''"
            >
              我已保存，隐藏
            </button>
          </div>
        </div>

        <div v-if="config.tokens.length" class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>前缀</th>
                <th>状态</th>
                <th>最近使用</th>
                <th>创建时间</th>
                <th v-if="canWrite">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="token in config.tokens" :key="token.id">
                <td>{{ token.name }}</td>
                <td>
                  <code>{{ token.tokenPrefix }}…</code>
                </td>
                <td>
                  <span :class="token.revokedAt ? 'status-bad' : 'status-ok'">
                    {{ token.revokedAt ? '已吊销' : '有效' }}
                  </span>
                </td>
                <td>{{ formatTime(token.lastUsedAt) }}</td>
                <td>{{ formatTime(token.createdAt) }}</td>
                <td v-if="canWrite">
                  <button
                    v-if="!token.revokedAt"
                    type="button"
                    class="button button--secondary button--sm"
                    :disabled="revokingTokenId === token.id"
                    @click="handleRevokeToken(token.id)"
                  >
                    吊销
                  </button>
                  <span v-else>—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="sub-block__hint">暂未创建 API Token。</p>
      </div>

      <div v-if="config" class="sub-block">
        <h3>最近调用审计日志（最新 20 条）</h3>
        <div v-if="config.recentAudits.length" class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>访问方式</th>
                <th>结果</th>
                <th>HTTP</th>
                <th>错误码</th>
                <th>Run / Trace</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="audit in config.recentAudits" :key="audit.id">
                <td>{{ formatTime(audit.createdAt) }}</td>
                <td>
                  <code>{{ audit.accessType }}</code>
                </td>
                <td>
                  <code>{{ audit.outcome }}</code>
                </td>
                <td>{{ audit.statusCode }}</td>
                <td>{{ audit.errorCode ?? '—' }}</td>
                <td>
                  <code v-if="audit.traceId">{{ audit.traceId.slice(0, 16) }}…</code>
                  <span v-else>—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="sub-block__hint">暂无外部调用审计记录。</p>
      </div>
    </div>
  </SectionCard>
</template>

<style scoped lang="scss">
.webapp-panel {
  display: grid;
  gap: 20px;
}

.webapp-empty {
  color: var(--af-color-muted, #64748b);
  font-size: 13px;
}

.webapp-status-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.webapp-status-bar__info {
  display: flex;
  align-items: center;
  gap: 12px;
}

.webapp-icon-badge {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: #eff6ff;
  font-size: 22px;
}

.webapp-status-bar__meta {
  font-size: 13px;
  color: #475569;
  margin-top: 2px;
}

.webapp-status-bar__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.webapp-form {
  display: grid;
  gap: 14px;
}

.webapp-form__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px 16px;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 13px;

  input[type='text'],
  input[type='number'],
  select,
  textarea {
    padding: 7px 10px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 6px;
    background: var(--af-color-surface, #fff);
    font: inherit;
  }
}

.field--checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  align-self: end;
  padding-bottom: 6px;
}

.icon-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.icon-input {
  width: 64px;
  text-align: center;
}

.icon-preset {
  padding: 4px 8px;
  border: 1px solid #d8dee9;
  border-radius: 6px;
  background: #fff;
  cursor: pointer;
}

.input-fields-section {
  display: grid;
  gap: 10px;
  padding: 12px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.input-fields-section__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.input-fields-list {
  display: grid;
  gap: 8px;
}

.input-field-row {
  display: grid;
  grid-template-columns: 1fr 1fr 100px 1fr auto auto;
  gap: 8px;
  align-items: center;

  input,
  select {
    padding: 5px 8px;
    border: 1px solid #d8dee9;
    border-radius: 4px;
    font-size: 12px;
  }
}

.required-check {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  white-space: nowrap;
}

.sub-block {
  display: grid;
  gap: 10px;
  padding-top: 16px;
  border-top: 1px solid #e2e8f0;

  h3 {
    margin: 0;
    font-size: 15px;
  }
}

.sub-block__hint {
  margin: 0;
  font-size: 13px;
  color: #64748b;
}

.token-create-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  input {
    flex: 1 1 260px;
    padding: 7px 10px;
    border: 1px solid #d8dee9;
    border-radius: 6px;
  }
}

.plain-token-banner {
  padding: 12px 14px;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #92400e;
  display: grid;
  gap: 8px;
  font-size: 13px;
}

.plain-token-banner__value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;

  code {
    padding: 4px 8px;
    border-radius: 4px;
    background: #fff;
    border: 1px solid #fcd34d;
    word-break: break-all;
  }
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
    padding: 8px 10px;
    border-bottom: 1px solid #e2e8f0;
    text-align: left;
  }

  th {
    background: #f8fafc;
    color: #475569;
    font-weight: 600;
  }
}

.status-ok {
  color: #15803d;
  font-weight: 600;
}

.status-bad {
  color: #b91c1c;
  font-weight: 600;
}

.feedback {
  margin: 0;
  font-size: 13px;
}

.feedback--error {
  color: #b91c1c;
}

.feedback--ok {
  color: #15803d;
}

.button--sm {
  padding: 4px 10px;
  font-size: 12px;
}
</style>
