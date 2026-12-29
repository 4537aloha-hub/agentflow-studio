<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type {
  PublishedAppAccessMode,
  PublishedAppConfigRecord,
  PublishedAppInputField,
} from '@agentflow/shared-types';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import TactileSwitch from '@/components/ui/TactileSwitch.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import { listWorkflowVersions } from '@/api/content';
import type { WorkflowVersionSummary } from '@/api/content';
import {
  createPublishedAppToken,
  getPublishedAppConfig,
  revokePublishedAppToken,
  upsertPublishedAppConfig,
} from '@/api/published-apps';
import { ApiError } from '@/api/http';

const props = withDefaults(
  defineProps<{
    workspaceId: string;
    workflowId: string;
    workflowName: string;
    canWrite: boolean;
    versionsSignal?: number;
    section?: 'all' | 'publish' | 'security';
  }>(),
  {
    section: 'all',
  },
);

const showPublish = computed(() => props.section === 'all' || props.section === 'publish');
const showSecurity = computed(() => props.section === 'all' || props.section === 'security');
const advancedOpen = ref(false);

function formatAuditStatus(
  statusCode: number,
  outcome: string,
): { label: string; tone: 'ok' | 'bad' | 'muted' } {
  const ok = statusCode >= 200 && statusCode < 300;
  const text = ok
    ? `${statusCode} 成功`
    : statusCode === 401 || statusCode === 403
      ? `${statusCode} 拒绝`
      : statusCode === 429
        ? `${statusCode} 限流`
        : `${statusCode} ${outcome || '失败'}`;
  return { label: text, tone: ok ? 'ok' : statusCode >= 400 ? 'bad' : 'muted' };
}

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
const appIcon = ref('bot');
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

const iconPresets: ReadonlyArray<{ key: AppIconName; label: string }> = [
  { key: 'bot', label: '智能助手' },
  { key: 'sparkles', label: '灵感推荐' },
  { key: 'compass', label: '导览探索' },
  { key: 'knowledge', label: '知识问答' },
  { key: 'bolt', label: '效率工具' },
  { key: 'message-square', label: '对话客服' },
];

const legacyIconMap: Record<string, AppIconName> = {
  cube: 'bot',
  orbit: 'compass',
  agent: 'message-square',
  search: 'compass',
};

function resolveIconName(raw: string): AppIconName {
  const mapped = legacyIconMap[raw] ?? raw;
  const matched = iconPresets.find((entry) => entry.key === mapped);
  return matched ? matched.key : 'bot';
}

const accessModeLabels: Record<PublishedAppAccessMode, string> = {
  private: '私有应用（默认 · 仅工作空间成员或 API Token）',
  token_only: '仅 API Token 调用（后端/脚本集成）',
  public: '公共链接（匿名可访问，仍受限流与输入保护）',
};

const versionSelectOptions = computed<TactileSelectOption[]>(() =>
  versions.value.map((ver) => ({
    value: ver.id,
    label: `v${ver.versionNumber}（Schema ${ver.schemaVersion} · ${ver.definitionHash.slice(0, 8)}）`,
  })),
);

const accessModeOptions: readonly TactileSelectOption[] = [
  { value: 'private', label: accessModeLabels.private },
  { value: 'token_only', label: accessModeLabels.token_only },
  { value: 'public', label: accessModeLabels.public },
];

const fieldTypeOptions: readonly TactileSelectOption[] = [
  { value: 'string', label: '文本' },
  { value: 'number', label: '数字' },
  { value: 'boolean', label: '布尔' },
  { value: 'json', label: 'JSON' },
];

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
    appIcon.value = 'cube';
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
      icon: appIcon.value.trim() || 'cube',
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
  <div class="webapp-sections">
    <LoadingState v-if="loading" message="正在读取 WebApp 发布配置…" />
    <ErrorState v-else-if="loadError" :description="loadError" @retry="loadAll" />
    <div v-else-if="!versions.length" class="torn-card-wrap">
      <section class="webapp-card torn-card">
        <p class="webapp-empty">
          当前工作流尚无不可变发布版本。请先在「版本快照与
          Diff」中发布首个不可变版本（v1），再配置独立 WebApp。
        </p>
      </section>
    </div>

    <template v-else>
      <!-- 分区 1：WebApp 与 API 发布配置 -->
      <div v-if="showPublish" class="torn-card-wrap">
        <section class="webapp-card torn-card">
          <div v-if="config" class="webapp-status-bar">
            <div class="webapp-status-bar__info">
              <span class="webapp-app-stamp" aria-hidden="true">
                <AppIcon :name="resolveIconName(config.icon)" :size="16" />
              </span>
              <strong class="webapp-status-bar__name">{{ config.name }}</strong>
              <span class="webapp-ver-stamp">v{{ config.versionNumber }}</span>
              <span
                :class="
                  config.available ? 'status-dot status-dot--ok' : 'status-dot status-dot--bad'
                "
              >
                {{ config.available ? '对外服务中' : '已停用' }}
              </span>
              <div class="webapp-status-bar__switch">
                <TactileSwitch v-model="enabled" :disabled="!canWrite || saving" label="对外服务" />
              </div>
            </div>
            <div class="webapp-status-bar__actions">
              <RouterLink
                class="button button--primary button--sm webapp-open-link"
                :to="{ name: 'published-webapp', params: { slug: config.slug } }"
                target="_blank"
              >
                打开 WebApp
              </RouterLink>
              <button
                type="button"
                class="button button--secondary button--sm"
                @click="copyText(webAppUrl)"
              >
                复制链接
              </button>
              <button
                type="button"
                class="button button--secondary button--sm"
                @click="copyText(invokeEndpointUrl)"
              >
                复制 API
              </button>
            </div>
          </div>

          <form class="webapp-form" @submit.prevent="saveConfig">
            <!-- 核心高频 4 项（2 列排布） -->
            <div class="webapp-form__grid">
              <div class="field">
                <span>绑定版本</span>
                <TactileSelect
                  v-model="selectedVersionId"
                  :options="versionSelectOptions"
                  :disabled="!canWrite || saving"
                  aria-label="绑定不可变版本"
                />
              </div>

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
                <span>访问路径 Slug</span>
                <input
                  v-model="appSlug"
                  type="text"
                  maxlength="64"
                  placeholder="留空自动生成"
                  :disabled="!canWrite || saving"
                />
              </label>

              <div class="field">
                <span>访问控制模式</span>
                <TactileSelect
                  :model-value="accessMode"
                  :options="accessModeOptions"
                  :disabled="!canWrite || saving"
                  aria-label="访问控制模式"
                  @update:model-value="accessMode = $event as PublishedAppAccessMode"
                />
              </div>
            </div>

            <label class="field">
              <span>应用简介</span>
              <textarea
                v-model="appDescription"
                rows="2"
                maxlength="1000"
                placeholder="简述应用用途（可选）"
                :disabled="!canWrite || saving"
              />
            </label>

            <!-- 低频技术配置：默认折叠手风琴 -->
            <div class="webapp-advanced">
              <button
                type="button"
                class="webapp-advanced__toggle"
                :aria-expanded="advancedOpen"
                @click="advancedOpen = !advancedOpen"
              >
                <span>高级与入参配置</span>
                <span class="webapp-advanced__caret" :class="{ 'is-open': advancedOpen }">▾</span>
              </button>

              <div v-if="advancedOpen" class="webapp-advanced__body">
                <div class="webapp-form__grid">
                  <div class="field">
                    <span>应用图标</span>
                    <div class="icon-row" role="radiogroup" aria-label="选择应用图标">
                      <button
                        v-for="preset in iconPresets"
                        :key="preset.key"
                        type="button"
                        class="icon-preset"
                        :class="{ 'is-active': resolveIconName(appIcon) === preset.key }"
                        :title="preset.label"
                        :aria-label="preset.label"
                        :aria-checked="resolveIconName(appIcon) === preset.key"
                        role="radio"
                        :disabled="!canWrite || saving"
                        @click="appIcon = preset.key"
                      >
                        <AppIcon :name="preset.key" :size="16" />
                      </button>
                    </div>
                  </div>

                  <label class="field">
                    <span>每分钟调用限流（次/分）</span>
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

                  <div v-if="!config" class="field field--checkbox">
                    <TactileSwitch
                      v-model="enabled"
                      :disabled="!canWrite || saving"
                      label="发布后立即启用对外服务"
                    />
                  </div>
                </div>

                <div class="input-fields-section">
                  <div class="input-fields-section__head">
                    <strong>表单入参配置</strong>
                    <button
                      v-if="canWrite"
                      type="button"
                      class="button button--secondary button--sm"
                      @click="addInputField"
                    >
                      添加字段
                    </button>
                  </div>
                  <div v-if="inputFields.length" class="input-fields-list">
                    <div v-for="(field, idx) in inputFields" :key="idx" class="input-field-row">
                      <input
                        v-model="field.name"
                        type="text"
                        placeholder="字段 key"
                        :disabled="!canWrite"
                      />
                      <input
                        v-model="field.label"
                        type="text"
                        placeholder="表单标题"
                        :disabled="!canWrite"
                      />
                      <TactileSelect
                        :model-value="field.type"
                        :options="fieldTypeOptions"
                        :disabled="!canWrite"
                        size="sm"
                        aria-label="输入字段类型"
                        @update:model-value="field.type = $event as PublishedAppInputField['type']"
                      />
                      <input
                        v-model="field.placeholder"
                        type="text"
                        placeholder="占位提示"
                        :disabled="!canWrite"
                      />
                      <div class="required-check">
                        <TactileSwitch
                          v-model="field.required"
                          :disabled="!canWrite"
                          label="必填"
                        />
                      </div>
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
              </div>
            </div>

            <p v-if="saveError" class="feedback feedback--error" role="alert">{{ saveError }}</p>
            <p v-if="saveMessage" class="feedback feedback--ok" role="status">{{ saveMessage }}</p>

            <div v-if="canWrite" class="webapp-form__actions">
              <button type="submit" class="button button--primary" :disabled="saving">
                {{ saving ? '保存中…' : config ? '保存发布配置' : '发布为独立 WebApp' }}
              </button>
            </div>
          </form>
        </section>
      </div>

      <!-- 分区 2：API Token 管理与审计日志 -->
      <template v-if="showSecurity">
        <div v-if="!config" class="torn-card-wrap">
          <section class="webapp-card torn-card">
            <p class="webapp-empty">
              尚未发布独立 WebApp，请先在「WebApp 与 API 发布」中保存配置。
            </p>
          </section>
        </div>

        <template v-else>
          <div class="torn-card-wrap">
            <section class="webapp-card torn-card">
              <header class="webapp-card__head webapp-card__head--inline">
                <h2>API Token 管理</h2>
                <span
                  class="token-help-tip"
                  :title="`支持通过 Authorization: Bearer af_app_... 或 X-Api-Key 调用 POST /api/published-apps/${config.slug}/runs。明文仅在创建时显示一次。`"
                >
                  ? 调用说明
                </span>
              </header>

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
                  class="button button--primary token-create-btn"
                  :disabled="creatingToken"
                  @click="handleCreateToken"
                >
                  {{ creatingToken ? '生成中…' : '创建 API Token' }}
                </button>
              </div>

              <p v-if="tokenError" class="feedback feedback--error" role="alert">
                {{ tokenError }}
              </p>

              <div v-if="revealedPlainToken" class="plain-token-banner" role="status">
                <strong>请立即保存此 API Token 明文（仅显示一次）：</strong>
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
                    隐藏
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
                        <span
                          :class="
                            token.revokedAt
                              ? 'audit-stamp audit-stamp--bad'
                              : 'audit-stamp audit-stamp--ok'
                          "
                        >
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
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="sub-block__hint">暂未创建 API Token。</p>
            </section>
          </div>

          <div class="torn-card-wrap">
            <section class="webapp-card torn-card">
              <header class="webapp-card__head">
                <h2>最近调用审计日志</h2>
              </header>
              <div v-if="config.recentAudits.length" class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>访问方式</th>
                      <th>状态</th>
                      <th>错误码</th>
                      <th>Trace</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="audit in config.recentAudits" :key="audit.id">
                      <td>{{ formatTime(audit.createdAt) }}</td>
                      <td>
                        <code>{{ audit.accessType }}</code>
                      </td>
                      <td>
                        <span
                          class="audit-stamp"
                          :class="`audit-stamp--${formatAuditStatus(audit.statusCode, audit.outcome).tone}`"
                        >
                          {{ formatAuditStatus(audit.statusCode, audit.outcome).label }}
                        </span>
                      </td>
                      <td>
                        <code v-if="audit.errorCode" class="audit-err-code">{{
                          audit.errorCode
                        }}</code>
                      </td>
                      <td>
                        <code v-if="audit.traceId">{{ audit.traceId.slice(0, 12) }}…</code>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="sub-block__hint">暂无外部调用审计记录。</p>
            </section>
          </div>
        </template>
      </template>
    </template>
  </div>
</template>

<style scoped lang="scss">
.webapp-sections {
  display: grid;
  gap: 20px;
}

.webapp-card {
  display: grid;
  gap: 18px;
  padding: 22px 24px;
}

.webapp-card__head {
  display: grid;
  gap: 4px;

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    color: var(--paper-ink, #23211e);
  }

  p {
    margin: 0;
    font-size: 13px;
    color: var(--paper-ink-muted, #6c665d);
    line-height: 1.5;
  }
}

.webapp-empty {
  margin: 0;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
}

.webapp-status-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
  border: 0;
}

.webapp-status-bar__info {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.webapp-status-bar__meta {
  font-size: 13px;
  color: var(--paper-ink-muted, #6c665d);
  margin-top: 2px;
}

.webapp-status-bar__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.webapp-form {
  display: grid;
  gap: 16px;
}

.webapp-form__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;

  @media (max-width: 760px) {
    grid-template-columns: 1fr;
  }
}

.field {
  display: grid;
  gap: 6px;
  font-size: 13px;
  color: var(--paper-ink-secondary, #4a4640);

  input[type='text'],
  input[type='number'],
  select,
  textarea {
    padding: 8px 11px;
    border: 0;
    border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
    border-radius: 0;
    background: var(--paper-sheet-muted, #f0ece3);
    color: var(--paper-ink, #23211e);
    font: inherit;
    outline: none;
    transition:
      background-color 140ms ease,
      border-color 140ms ease;

    &:focus {
      background: var(--paper-sheet-bright, #fcfaf6);
      border-bottom-style: solid;
      border-bottom-color: rgba(35, 33, 30, 0.42);
    }
  }
}

.field--checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  align-self: end;
  padding-bottom: 6px;
}

.webapp-app-stamp {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  clip-path: var(--clip-torn-btn);
  background: #e9e4da;
  color: var(--paper-ink, #23211e);
}

.webapp-open-link,
.webapp-open-link:hover,
.webapp-open-link:focus,
.webapp-open-link:visited {
  text-decoration: none !important;
}

.icon-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.icon-preset {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease,
    transform 140ms ease;

  &:hover:not(:disabled):not(.is-active) {
    background: #ebe5d9;
    transform: translateY(-1px);
  }

  &.is-active {
    background: #23211e;
    color: #faf8f3;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.input-fields-section {
  display: grid;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  border: 0;
}

.input-fields-section__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--paper-ink, #23211e);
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
    padding: 6px 8px;
    border: 0;
    border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
    border-radius: 0;
    background: var(--paper-sheet-bg, #faf8f3);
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

.sub-block__hint {
  margin: 0;
  font-size: 13px;
  color: var(--paper-ink-muted, #6c665d);
}

.token-create-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: nowrap;

  input {
    flex: 1 1 auto;
    min-width: 0;
    height: 36px;
    padding: 0 12px;
    border: 0;
    border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
    border-radius: 0;
    background: var(--paper-sheet-muted, #f0ece3);
    color: var(--paper-ink, #23211e);
    font-size: 13px;
    outline: none;

    &:focus {
      background: var(--paper-sheet-bright, #fcfaf6);
      border-bottom-style: solid;
      border-bottom-color: rgba(35, 33, 30, 0.42);
    }
  }
}

.token-create-btn {
  width: auto;
  flex-shrink: 0;
  white-space: nowrap;
}

.plain-token-banner {
  padding: 12px 14px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f7f0e1;
  color: #8c621d;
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
    border-radius: 0;
    background: var(--paper-sheet-bg, #faf8f3);
    color: var(--paper-ink, #23211e);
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
    padding: 9px 10px;
    border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
    text-align: left;
  }

  th {
    background: #f2efe8;
    color: var(--paper-ink-secondary, #4a4640);
    font-weight: 600;
  }
}

.status-ok {
  color: #2f5d50;
  font-weight: 600;
}

.status-bad {
  color: #9e3a33;
  font-weight: 600;
}

.feedback {
  margin: 0;
  font-size: 13px;
}

.feedback--error {
  color: #9e3a33;
}

.feedback--ok {
  color: #2f5d50;
}

.webapp-card__head--inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.token-help-tip {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 11.5px;
  font-weight: 600;
  cursor: help;
}

.webapp-status-bar__name {
  font-size: 14.5px;
  color: var(--paper-ink, #23211e);
}

.webapp-ver-stamp {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  clip-path: var(--clip-torn-btn);
  background: #e4ece9;
  color: #2f5d50;
  font-size: 11px;
  font-weight: 700;
}

.status-dot {
  font-size: 12px;
  font-weight: 600;

  &--ok {
    color: #2f5d50;
  }

  &--bad {
    color: #9e3a33;
  }
}

.webapp-status-bar__switch {
  margin-left: 6px;
  padding-left: 10px;
  border-left: 1px dashed rgba(35, 33, 30, 0.16);
}

.webapp-advanced {
  display: grid;
  gap: 12px;
  padding-top: 4px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.webapp-advanced__toggle {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-secondary, #4a4640);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;

  &:hover {
    background: #e6e0d4;
    color: var(--paper-ink, #23211e);
  }
}

.webapp-advanced__caret {
  display: inline-block;
  transition: transform 160ms ease;

  &.is-open {
    transform: rotate(180deg);
  }
}

.webapp-advanced__body {
  display: grid;
  gap: 16px;
  padding: 14px 16px;
  clip-path: var(--clip-torn-note);
  background: #f5f1e8;
}

.audit-stamp {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  clip-path: var(--clip-torn-btn);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;

  &--ok {
    background: #e4ece9;
    color: #2f5d50;
  }

  &--bad {
    background: #f4e5e2;
    color: #9e3a33;
  }

  &--muted {
    background: #e9e4da;
    color: #6c665d;
  }
}

.audit-err-code {
  font-size: 11.5px;
  color: #9e3a33;
}

.button--sm {
  padding: 4px 10px;
  font-size: 12px;
}
</style>
