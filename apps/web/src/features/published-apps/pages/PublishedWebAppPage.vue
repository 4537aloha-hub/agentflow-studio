<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type {
  JsonValue,
  PublicWebAppDescriptor,
  PublicWebAppRunResponse,
  PublishedAppAccessMode,
  PublishedAppInputField,
} from '@agentflow/shared-types';
import {
  describePublicWebApp,
  getPublicWebAppRunStatus,
  invokePublicWebAppRun,
} from '@/api/published-apps';
import { ApiError } from '@/api/http';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';

const booleanOptions: readonly TactileSelectOption[] = [
  { value: 'true', label: 'true' },
  { value: 'false', label: 'false' },
];

const route = useRoute();
const router = useRouter();

const slug = computed(() => String(route.params.slug ?? ''));
const descriptor = shallowRef<PublicWebAppDescriptor | null>(null);
const loading = ref(true);
const loadError = ref('');

// Held strictly in component memory — never written to localStorage/sessionStorage.
const apiTokenInput = ref('');
const activeApiToken = ref('');

const formValues = ref<Record<string, string>>({});
const rawJsonMode = ref(false);
const rawJsonInput = ref('{}');

const running = ref(false);
const runError = ref('');
const currentRun = shallowRef<PublicWebAppRunResponse | null>(null);

let pollTimer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;

const accessBadgeLabels: Record<PublishedAppAccessMode, string> = {
  private: '私有应用',
  token_only: '仅 API Token',
  public: '公共链接',
};

const runStatusLabels: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  waiting_approval: '等待审批',
  succeeded: '已完成',
  failed: '执行失败',
  canceled: '已取消',
};

const effectiveFields = computed<PublishedAppInputField[]>(() => {
  const desc = descriptor.value;
  if (!desc) return [];
  if (desc.inputConfig.length > 0) return desc.inputConfig;
  const schema = desc.inputsSchema;
  if (!schema || schema.type !== 'object' || !schema.properties) return [];
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties).map(([name, prop]) => ({
    name,
    label: name,
    type:
      prop.type === 'number' || prop.type === 'integer'
        ? 'number'
        : prop.type === 'boolean'
          ? 'boolean'
          : prop.type === 'object' || prop.type === 'array'
            ? 'json'
            : 'string',
    required: required.has(name),
  }));
});

function syncDefaultForm() {
  const next: Record<string, string> = {};
  const sample: Record<string, unknown> = {};
  for (const field of effectiveFields.value) {
    if (field.defaultValue !== undefined) {
      next[field.name] =
        typeof field.defaultValue === 'string'
          ? field.defaultValue
          : JSON.stringify(field.defaultValue);
      sample[field.name] = field.defaultValue;
    } else {
      next[field.name] = field.type === 'boolean' ? 'false' : '';
      sample[field.name] = field.type === 'number' ? 0 : field.type === 'boolean' ? false : '';
    }
  }
  formValues.value = next;
  rawJsonInput.value = JSON.stringify(sample, null, 2);
  rawJsonMode.value = effectiveFields.value.length === 0;
}

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return `${cause.message}（HTTP ${cause.status} · ${cause.code}）`;
  return cause instanceof Error ? cause.message : fallback;
}

async function loadDescriptor() {
  loading.value = true;
  loadError.value = '';
  try {
    const data = await describePublicWebApp(slug.value, activeApiToken.value || undefined);
    descriptor.value = data;
    if (data.authorized) {
      syncDefaultForm();
    }
  } catch (cause) {
    descriptor.value = null;
    loadError.value = formatError(cause, '无法加载该已发布 WebApp。');
  } finally {
    loading.value = false;
  }
}

watch(
  () => slug.value,
  () => {
    clearTimeout(pollTimer);
    currentRun.value = null;
    runError.value = '';
    void loadDescriptor();
  },
  { immediate: true },
);

async function applyApiToken() {
  activeApiToken.value = apiTokenInput.value.trim();
  runError.value = '';
  await loadDescriptor();
}

function buildInputPayload(): JsonValue {
  if (rawJsonMode.value) {
    return JSON.parse(rawJsonInput.value) as JsonValue;
  }
  const result: Record<string, JsonValue> = {};
  for (const field of effectiveFields.value) {
    const raw = (formValues.value[field.name] ?? '').trim();
    if (!raw) {
      if (field.required) {
        throw new Error(`请填写必填项「${field.label}」。`);
      }
      continue;
    }
    if (field.type === 'number') {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error(`「${field.label}」必须是有效数字。`);
      result[field.name] = parsed;
    } else if (field.type === 'boolean') {
      result[field.name] = raw === 'true';
    } else if (field.type === 'json') {
      result[field.name] = JSON.parse(raw) as JsonValue;
    } else {
      result[field.name] = raw;
    }
  }
  return result;
}

function isTerminal(status: string): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'canceled';
}

function schedulePoll(runId: string) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (disposed) return;
    try {
      const latest = await getPublicWebAppRunStatus(
        slug.value,
        runId,
        activeApiToken.value || undefined,
      );
      currentRun.value = latest;
      if (isTerminal(latest.status)) {
        running.value = false;
      } else {
        schedulePoll(runId);
      }
    } catch (cause) {
      running.value = false;
      runError.value = formatError(cause, '查询运行状态失败。');
    }
  }, 800);
}

async function submitRun() {
  if (!descriptor.value || !descriptor.value.available || running.value) return;
  runError.value = '';
  let input: JsonValue;
  try {
    input = buildInputPayload();
  } catch (cause) {
    runError.value = cause instanceof Error ? cause.message : '输入参数格式无效。';
    return;
  }
  running.value = true;
  currentRun.value = null;
  try {
    const created = await invokePublicWebAppRun(slug.value, input, {
      ...(activeApiToken.value ? { apiToken: activeApiToken.value } : {}),
      idempotencyKey: crypto.randomUUID(),
    });
    currentRun.value = created;
    if (isTerminal(created.status)) {
      running.value = false;
    } else {
      schedulePoll(created.runId);
    }
  } catch (cause) {
    running.value = false;
    runError.value = formatError(cause, '调用发布版本失败。');
  }
}

function goToLogin() {
  void router.push({ name: 'login', query: { redirect: route.fullPath } });
}

onUnmounted(() => {
  disposed = true;
  clearTimeout(pollTimer);
});
</script>

<template>
  <div class="webapp-shell">
    <main class="webapp-container">
      <div v-if="loading" class="webapp-card">正在加载已发布 WebApp…</div>

      <div v-else-if="loadError" class="webapp-card webapp-card--error" role="alert">
        <h1>无法访问此 WebApp</h1>
        <p>{{ loadError }}</p>
      </div>

      <template v-else-if="descriptor">
        <header class="webapp-header webapp-card">
          <div class="webapp-header__title">
            <span class="webapp-header__icon" aria-hidden="true">{{ descriptor.icon }}</span>
            <div>
              <h1>{{ descriptor.name }}</h1>
              <p v-if="descriptor.description">{{ descriptor.description }}</p>
            </div>
          </div>
          <div class="webapp-header__badges">
            <span class="badge badge--mode">{{ accessBadgeLabels[descriptor.accessMode] }}</span>
            <span v-if="descriptor.version" class="badge badge--version">
              不可变版本 v{{ descriptor.version.versionNumber }} · Schema
              {{ descriptor.version.schemaVersion }} · Hash
              {{ descriptor.version.definitionHashPrefix }}
            </span>
            <span class="badge">
              限流 {{ descriptor.rateLimitPerMinute }} 次/分 · 输入上限
              {{ Math.round(descriptor.maxInputBytes / 1024) }} KB
            </span>
          </div>
        </header>

        <section v-if="!descriptor.available" class="webapp-card webapp-card--warn" role="alert">
          <h2>当前发布版本不可用</h2>
          <p>{{ descriptor.unavailableReason || '此已发布版本已停用或归档，暂无法调用。' }}</p>
        </section>

        <section
          v-else-if="!descriptor.authorized"
          class="webapp-card webapp-auth-gate"
          aria-label="访问授权"
        >
          <h2>受控访问验证</h2>
          <p>
            <template v-if="descriptor.accessMode === 'token_only'">
              此已发布应用配置为「仅 API Token」模式，请输入有效的 API Token 后继续调用。
            </template>
            <template v-else>
              此应用默认受私有权限保护，请登录所属工作空间账号，或提供有效的 API Token。
            </template>
          </p>
          <div class="auth-gate__row">
            <input
              v-model="apiTokenInput"
              type="password"
              placeholder="输入 API Token（af_app_...）"
              aria-label="API Token"
              @keyup.enter="applyApiToken"
            />
            <button type="button" class="button button--primary" @click="applyApiToken">
              验证 API Token
            </button>
            <button
              v-if="descriptor.accessMode === 'private'"
              type="button"
              class="button button--secondary"
              @click="goToLogin"
            >
              登录工作空间账号
            </button>
          </div>
        </section>

        <template v-else>
          <section class="webapp-card">
            <div class="form-head">
              <h2>运行输入</h2>
              <button
                v-if="effectiveFields.length"
                type="button"
                class="button button--secondary button--sm"
                @click="rawJsonMode = !rawJsonMode"
              >
                {{ rawJsonMode ? '切换为表单模式' : '切换为 JSON 模式' }}
              </button>
            </div>

            <form class="invoke-form" @submit.prevent="submitRun">
              <template v-if="!rawJsonMode && effectiveFields.length">
                <label v-for="field in effectiveFields" :key="field.name" class="field">
                  <span>
                    {{ field.label }}
                    <em v-if="field.required" class="req">*</em>
                  </span>
                  <TactileSelect
                    v-if="field.type === 'boolean'"
                    :model-value="formValues[field.name] ?? 'false'"
                    :options="booleanOptions"
                    :disabled="running"
                    :aria-label="field.label"
                    @update:model-value="formValues[field.name] = $event"
                  />
                  <textarea
                    v-else-if="field.type === 'json'"
                    v-model="formValues[field.name]"
                    rows="3"
                    :placeholder="field.placeholder || '请输入合法 JSON'"
                    :disabled="running"
                  />
                  <input
                    v-else
                    v-model="formValues[field.name]"
                    :type="field.type === 'number' ? 'number' : 'text'"
                    :placeholder="field.placeholder || `请输入 ${field.label}`"
                    :disabled="running"
                  />
                </label>
              </template>
              <label v-else class="field">
                <span>输入 JSON</span>
                <textarea v-model="rawJsonInput" rows="5" spellcheck="false" :disabled="running" />
              </label>

              <p v-if="runError" class="error-text" role="alert">{{ runError }}</p>

              <div class="invoke-form__actions">
                <button type="submit" class="button button--primary" :disabled="running">
                  {{ running ? '正在执行发布版本…' : '执行已发布版本' }}
                </button>
              </div>
            </form>
          </section>

          <section v-if="currentRun" class="webapp-card" aria-live="polite">
            <div class="result-header">
              <h2>执行结果</h2>
              <span class="badge">
                状态：{{ runStatusLabels[currentRun.status] ?? currentRun.status }}
              </span>
            </div>
            <div class="result-meta">
              <span
                >Run ID：<code>{{ currentRun.runId }}</code></span
              >
              <span
                >Trace ID：<code>{{ currentRun.traceId }}</code></span
              >
              <span v-if="currentRun.versionNumber">
                运行版本：<code>v{{ currentRun.versionNumber }}</code>
              </span>
            </div>
            <p v-if="currentRun.error" class="error-text" role="alert">
              {{ currentRun.error.code }}：{{ currentRun.error.message }}
            </p>
            <pre v-else-if="currentRun.result !== null" class="result-output">{{
              JSON.stringify(currentRun.result, null, 2)
            }}</pre>
            <p v-else class="muted">等待独立 Worker 执行完成并回传结果…</p>
          </section>
        </template>
      </template>
    </main>
  </div>
</template>

<style scoped lang="scss">
.webapp-shell {
  min-height: 100vh;
  background-color: #faf9f6;
  background-image: radial-gradient(#e4e2dd 1.25px, transparent 1.25px);
  background-size: 22px 22px;
  background-attachment: fixed;
  color: #18181b;
  padding: 40px 20px;
}

.webapp-container {
  max-width: 780px;
  margin: 0 auto;
  display: grid;
  gap: 16px;
}

.webapp-card {
  background: #ffffff;
  border: 1px solid #e4e4e7;
  border-radius: 14px;
  padding: 22px 24px;
  box-shadow: 0 2px 10px -4px rgba(24, 24, 27, 0.05);
}

.webapp-card--error {
  border-color: #fca5a5;
  background: #fef2f2;
  color: #991b1b;
}

.webapp-card--warn {
  border-color: #fcd34d;
  background: #fffbeb;
  color: #92400e;
}

.webapp-header {
  display: grid;
  gap: 14px;
}

.webapp-header__title {
  display: flex;
  align-items: center;
  gap: 14px;

  h1 {
    margin: 0;
    font-size: 22px;
  }

  p {
    margin: 4px 0 0;
    color: #475569;
    font-size: 14px;
  }
}

.webapp-header__icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 12px;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #18181b;
  font-size: 24px;
}

.webapp-header__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #52525b;
}

.badge--mode {
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #18181b;
  font-weight: 600;
}

.badge--version {
  background: #ffffff;
  border: 1px solid #e4e4e7;
  color: #52525b;
  font-weight: 500;
}

.auth-gate__row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;

  input {
    flex: 1 1 260px;
    padding: 8px 12px;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
  }
}

.form-head,
.result-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;

  h2 {
    margin: 0;
    font-size: 17px;
  }
}

.invoke-form {
  display: grid;
  gap: 14px;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 14px;

  input,
  select,
  textarea {
    padding: 9px 12px;
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    background: #ffffff;
    color: #18181b;
    font: inherit;
    outline: none;
    transition:
      border-color 140ms ease,
      box-shadow 140ms ease;
  }

  input:focus,
  select:focus,
  textarea:focus {
    border-color: #18181b;
    box-shadow: 0 0 0 1px #18181b;
  }
}

.req {
  color: #dc2626;
  font-style: normal;
}

.error-text {
  margin: 0;
  color: #b91c1c;
  font-size: 13px;
}

.result-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 18px;
  font-size: 13px;
  color: #475569;
  margin-bottom: 12px;
}

.result-output {
  margin: 0;
  padding: 14px;
  border-radius: 8px;
  background: #0f172a;
  color: #e2e8f0;
  font-size: 13px;
  overflow-x: auto;
  white-space: pre-wrap;
}

.muted {
  margin: 0;
  color: #64748b;
  font-size: 13px;
}

.button--sm {
  padding: 4px 10px;
  font-size: 12px;
}
</style>
