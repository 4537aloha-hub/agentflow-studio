<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { ModelProfileRecord } from '@agentflow/shared-types';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import ResourceSubHeader from '@/components/layout/ResourceSubHeader.vue';
import ModelProviderIcon from '../components/ModelProviderIcon.vue';
import ModelProfileEditorDialog from '../components/ModelProfileEditorDialog.vue';
import type { ModelVendorPresetId } from '../model-presets';
import {
  deleteModelProfile,
  listModelProfiles,
  testModelProfile,
  updateModelProfile,
} from '@/api/model-profiles';
import { ApiError } from '@/api/http';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';
import { modelListCache, useDelayedLoading } from '@/stores/workspace-list-cache';

const workspaceStore = useWorkspaceStore();
const { confirm } = useConfirm();
const workspaceId = computed(() => workspaceStore.currentWorkspaceId);
const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspaceStore.currentWorkspace?.role ?? ''),
);

const loading = ref(true);
const hasLoaded = ref(false);
const delayedLoader = useDelayedLoading(150);
let loadSequence = 0;
const loadError = ref('');
const items = shallowRef<ModelProfileRecord[]>([]);

const editorOpen = ref(false);
const editingRecord = shallowRef<ModelProfileRecord | null>(null);
const initialVendor = ref<ModelVendorPresetId>('openai');
const focusApiKey = ref(false);
const actionToast = ref<{ id: number; message: string; tone: 'success' | 'error' | 'info' } | null>(
  null,
);
let toastTimer: number | undefined;
let toastId = 0;

function showToast(message: string, tone: 'success' | 'error' | 'info' = 'success') {
  actionToast.value = { id: ++toastId, message, tone };
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => {
      actionToast.value = null;
    },
    tone === 'error' ? 3600 : 2600,
  );
}
const testingId = ref('');
const deletingId = ref('');
const quickTogglingId = ref('');
const testLatencies = ref<Record<string, number>>({});

function hasPricing(item: ModelProfileRecord): boolean {
  return item.inputPricePerMillionUsd !== null && item.outputPricePerMillionUsd !== null;
}

function formatProviderLabel(type: ModelProfileRecord['provider']): string {
  return type === 'openai_compatible' ? 'OpenAI 兼容' : 'Mock 模拟';
}

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return `${cause.message}（HTTP ${cause.status} · ${cause.code}）`;
  return cause instanceof Error ? cause.message : fallback;
}

async function loadProfiles() {
  const id = workspaceId.value;
  const req = ++loadSequence;
  if (!id) {
    items.value = [];
    hasLoaded.value = false;
    loading.value = false;
    delayedLoader.stop();
    loadError.value = '请先选择一个工作空间。';
    return;
  }
  const cached = modelListCache.get(id);
  if (cached) {
    items.value = cached.items as ModelProfileRecord[];
    hasLoaded.value = true;
    loading.value = false;
    delayedLoader.stop();
  } else if (!hasLoaded.value) {
    loading.value = true;
    delayedLoader.start();
  }
  loadError.value = '';
  try {
    const res = await listModelProfiles(id);
    if (req !== loadSequence) return;
    items.value = res.items;
    modelListCache.set(id, res.items, res.items.length);
    hasLoaded.value = true;
  } catch (cause) {
    if (req === loadSequence && !hasLoaded.value) {
      loadError.value = formatError(cause, '模型配置列表加载失败。');
    }
  } finally {
    if (req === loadSequence) {
      loading.value = false;
      delayedLoader.stop();
    }
  }
}

watch(
  () => workspaceId.value,
  () => {
    editorOpen.value = false;
    actionToast.value = null;
    void loadProfiles();
  },
  { immediate: true },
);

function openCreate(preset: ModelVendorPresetId = 'openai') {
  editingRecord.value = null;
  initialVendor.value = preset;
  focusApiKey.value = false;
  editorOpen.value = true;
}

function openEdit(record: ModelProfileRecord, focusKey = false) {
  editingRecord.value = record;
  focusApiKey.value = focusKey;
  editorOpen.value = true;
}

async function handleEditorSaved(_record: ModelProfileRecord, message: string, keepOpen: boolean) {
  showToast(message, 'success');
  if (!keepOpen) editorOpen.value = false;
  await loadProfiles();
}

async function handleQuickToggle(
  record: ModelProfileRecord,
  patch: Partial<Pick<ModelProfileRecord, 'isDefault' | 'toolCallingSupported'>>,
) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || quickTogglingId.value) return;
  quickTogglingId.value = record.id;
  try {
    await updateModelProfile(id, record.id, patch);
    showToast(`模型「${record.name}」策略已更新`, 'success');
    await loadProfiles();
  } catch (cause) {
    showToast(formatError(cause, '更新模型策略失败。'), 'error');
  } finally {
    quickTogglingId.value = '';
  }
}

async function handleTest(record: ModelProfileRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || testingId.value) return;
  if (record.provider === 'openai_compatible' && !record.hasApiKey) {
    ElMessage.info('请先填写 API Key');
    openEdit(record, true);
    return;
  }
  testingId.value = record.id;
  try {
    const res = await testModelProfile(id, record.id);
    testLatencies.value = { ...testLatencies.value, [record.id]: res.latencyMs };
    showToast(
      `「${record.name}」连通性测试：${res.ok ? '成功' : '失败'}（${res.latencyMs} ms）— ${res.message}`,
      res.ok ? 'success' : 'error',
    );
    await loadProfiles();
  } catch (cause) {
    showToast(formatError(cause, '连通性测试失败。'), 'error');
  } finally {
    testingId.value = '';
  }
}

async function handleDelete(record: ModelProfileRecord) {
  const id = workspaceId.value;
  if (!id || !canWrite.value || deletingId.value) return;
  const confirmed = await confirm({
    title: '删除模型配置',
    message: `确定要删除模型配置「${record.name}」吗？删除后关联该模型的工作流节点将回退至默认模型。`,
    confirmText: '确认删除',
    cancelText: '取消',
    type: 'danger',
  });
  if (!confirmed) return;

  deletingId.value = record.id;
  try {
    await deleteModelProfile(id, record.id);
    showToast(`模型配置「${record.name}」已删除`, 'success');
    await loadProfiles();
  } catch (cause) {
    showToast(formatError(cause, '删除模型配置失败。'), 'error');
  } finally {
    deletingId.value = '';
  }
}

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function formatTime(iso: string | null): string {
  if (!iso) return '未测试';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '未测试' : timeFormat.format(d);
}
</script>

<template>
  <div class="models-page">
    <ResourceSubHeader active="models">
      <template #actions>
        <button
          v-if="canWrite && hasLoaded && !loadError && items.length > 0"
          type="button"
          class="button button--primary toolbar-primary-btn"
          @click="openCreate()"
        >
          <AppIcon name="plus" :size="15" />
          <span>新建模型配置</span>
        </button>
      </template>
    </ResourceSubHeader>

    <!-- 工作空间模型配置（单行横向 Bento 卡片列表） -->
    <section class="models-section" aria-label="工作空间模型配置">
      <div v-if="hasLoaded && !loadError && items.length > 0" class="section-head">
        <h2>工作空间模型配置</h2>
        <span class="count-pill mono">{{ items.length }}</span>
      </div>

      <div v-if="!hasLoaded && !loadError" class="models-boot-gate">
        <LoadingState v-if="delayedLoader.visible.value" message="正在读取模型配置…" />
      </div>
      <ErrorState
        v-else-if="loadError && !hasLoaded"
        :description="loadError"
        @retry="loadProfiles"
      />
      <!-- 真 0 条数据：开放式 3 列 Bento 引导区（对齐工作室/知识库） -->
      <section v-else-if="!items.length" class="models-bento-empty">
        <h2 class="models-bento-empty__title">从这里接入你的第一个模型</h2>
        <p class="models-bento-empty__desc">选一个常用预设填入配置，或接入任意 OpenAI 兼容接口</p>

        <div class="models-bento-empty__grid">
          <button
            type="button"
            class="model-tpl-card"
            :disabled="!canWrite"
            @click="openCreate('custom')"
          >
            <div class="model-tpl-card__top">
              <span class="model-tpl-card__badge is-custom" aria-hidden="true">
                <AppIcon name="cpu" :size="20" />
              </span>
            </div>
            <strong class="model-tpl-card__title">自定义兼容</strong>
            <span class="model-tpl-card__desc">接入聚合网关、私有接口或兼容服务</span>
            <div class="model-tpl-chain is-plain">+ 手动填写地址与模型</div>
          </button>

          <button
            type="button"
            class="model-tpl-card is-recommended"
            :disabled="!canWrite"
            @click="openCreate('openai')"
          >
            <div class="model-tpl-card__top">
              <ModelProviderIcon provider="openai" size="md" />
              <span class="model-tpl-card__pill">推荐</span>
            </div>
            <strong class="model-tpl-card__title">OpenAI</strong>
            <span class="model-tpl-card__desc">旗舰与推理系列，工具调用稳定</span>
            <div class="model-tpl-chain">
              <span class="tpl-dot is-emerald" />官方 API
              <span class="tpl-sep">·</span>
              <span class="tpl-dot is-violet" />工具调用
              <span class="tpl-sep">·</span>
              <span class="tpl-dot is-muted" />HTTPS
            </div>
          </button>

          <button
            type="button"
            class="model-tpl-card"
            :disabled="!canWrite"
            @click="openCreate('deepseek')"
          >
            <div class="model-tpl-card__top">
              <ModelProviderIcon provider="deepseek" size="md" />
            </div>
            <strong class="model-tpl-card__title">DeepSeek</strong>
            <span class="model-tpl-card__desc">性价比高，适合日常对话与推理</span>
            <div class="model-tpl-chain">
              <span class="tpl-dot is-sky" />对话 / 推理
              <span class="tpl-sep">·</span>
              <span class="tpl-dot is-emerald" />兼容协议
              <span class="tpl-sep">·</span>
              <span class="tpl-dot is-violet" />工具调用
            </div>
          </button>
        </div>
      </section>

      <div v-else class="model-list">
        <div
          v-for="item in items"
          :key="item.id"
          class="model-row-shell torn-card-wrap torn-card-wrap--interactive"
        >
          <article class="model-row-card torn-bar">
            <!-- 列 1：图标与名称 -->
            <div class="model-row__left">
              <ModelProviderIcon
                :key="`${item.id}-${item.provider}-${item.model}-${item.baseUrl ?? ''}`"
                :provider="item.provider"
                :model="item.model"
                :name="item.name"
                :base-url="item.baseUrl"
              />
              <div class="model-card__identity">
                <div class="model-card__title-row">
                  <strong class="model-card__name" :title="item.name">{{ item.name }}</strong>
                  <span v-if="item.isDefault" class="pill-default">默认</span>
                  <span v-if="!item.enabled" class="pill-disabled">已停用</span>
                </div>
                <code class="model-card__model mono" :title="item.model">{{ item.model }}</code>
              </div>
            </div>

            <!-- 列 2：协议标签 -->
            <div class="model-row__col-protocol">
              <span class="tag-pill tag-provider">{{ formatProviderLabel(item.provider) }}</span>
            </div>

            <!-- 列 3：能力标签 -->
            <div class="model-row__mid">
              <button
                v-if="canWrite"
                type="button"
                class="tag-pill tag-tool"
                :class="{ 'is-active': item.toolCallingSupported }"
                :disabled="quickTogglingId === item.id"
                title="点击切换工具调用支持"
                @click="
                  handleQuickToggle(item, { toolCallingSupported: !item.toolCallingSupported })
                "
              >
                <AppIcon name="tools" :size="11" />
                <span>{{ item.toolCallingSupported ? '工具调用' : '纯文本' }}</span>
              </button>
              <span
                v-else
                class="tag-pill tag-tool"
                :class="{ 'is-active': item.toolCallingSupported }"
              >
                <AppIcon name="tools" :size="11" />
                <span>{{ item.toolCallingSupported ? '工具调用' : '纯文本' }}</span>
              </span>

              <span v-if="item.provider === 'mock'" class="tag-pill tag-neutral">无需密钥</span>
              <span v-if="hasPricing(item)" class="model-row__price mono">
                ${{ item.inputPricePerMillionUsd }} / ${{ item.outputPricePerMillionUsd }} 每 1M
              </span>
            </div>

            <!-- 列 4：连通状态 -->
            <div class="model-row__col-status">
              <div class="conn-indicator" :title="item.lastTestMessage ?? undefined">
                <span
                  class="conn-dot"
                  :class="{
                    'is-ok': item.lastTestStatus === 'ok',
                    'is-err': item.lastTestStatus && item.lastTestStatus !== 'ok',
                  }"
                />
                <span class="conn-text mono">
                  <template v-if="item.lastTestStatus === 'ok'">
                    {{
                      testLatencies[item.id] !== undefined
                        ? `${testLatencies[item.id]}ms`
                        : formatTime(item.lastTestedAt)
                    }}
                  </template>
                  <template v-else-if="item.lastTestStatus">测试失败</template>
                  <template v-else>未测试</template>
                </span>
              </div>
            </div>

            <!-- 列 5：操作按钮组 -->
            <div class="model-row__right">
              <button
                v-if="canWrite"
                type="button"
                class="test-btn"
                :disabled="testingId === item.id"
                @click="handleTest(item)"
              >
                <AppIcon name="pulse" :size="13" />
                <span>{{ testingId === item.id ? '测试中…' : '测试连通' }}</span>
              </button>

              <template v-if="canWrite">
                <span class="foot-divider" aria-hidden="true" />
                <div class="foot-actions">
                  <button
                    v-if="!item.isDefault"
                    type="button"
                    class="icon-btn icon-btn--star"
                    :disabled="quickTogglingId === item.id"
                    title="设为默认模型"
                    aria-label="设为默认模型"
                    @click="handleQuickToggle(item, { isDefault: true })"
                  >
                    <AppIcon name="check-circle" :size="14" />
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    title="编辑配置"
                    aria-label="编辑配置"
                    @click="openEdit(item)"
                  >
                    <AppIcon name="edit" :size="14" />
                  </button>
                  <button
                    type="button"
                    class="icon-btn icon-btn--danger"
                    :disabled="deletingId === item.id"
                    title="删除配置"
                    aria-label="删除配置"
                    @click="handleDelete(item)"
                  >
                    <AppIcon name="trash" :size="14" />
                  </button>
                </div>
              </template>
            </div>
          </article>
        </div>
      </div>
    </section>

    <ModelProfileEditorDialog
      :open="editorOpen && canWrite"
      :workspace-id="workspaceId ?? ''"
      :record="editingRecord"
      :initial-vendor="initialVendor"
      :default-is-default="items.length === 0"
      :focus-api-key="focusApiKey"
      @close="editorOpen = false"
      @saved="handleEditorSaved"
    />

    <Teleport to="body">
      <Transition name="mp-toast-fade">
        <div
          v-if="actionToast"
          :key="actionToast.id"
          class="mp-toast"
          :class="`tone-${actionToast.tone}`"
          role="status"
          aria-live="polite"
        >
          <AppIcon
            :name="
              actionToast.tone === 'success'
                ? 'check-circle'
                : actionToast.tone === 'error'
                  ? 'alert'
                  : 'pulse'
            "
            :size="16"
            class="mp-toast__icon"
          />
          <span>{{ actionToast.message }}</span>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.models-page {
  max-width: 1180px;
  width: 100%;
  margin: 0 auto;
  padding: 18px 24px 48px;
  box-sizing: border-box;
  display: grid;
  gap: 0;
}

.compact-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.action-banner {
  margin: 0;
  padding: 11px 16px;
  border-radius: 16px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1d4ed8;
  font-size: 13px;
  font-weight: 500;
}

.models-section {
  display: grid;
  gap: 14px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  padding: 0 2px;

  h2 {
    margin: 0;
    color: #18181b;
    font-size: 15px;
    font-weight: 700;
  }
}

.count-pill {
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

.empty-bento {
  padding: 18px 24px;
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 24px;
  background: #ffffff;
  box-shadow: 0 2px 10px -2px rgba(24, 24, 27, 0.04);
}

/* 横向手撕纸条列表（固定列宽对齐：图标与名称 | 协议标签 | 能力标签 | 连通状态 | 操作按钮组） */
.model-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.model-row-card {
  display: grid;
  grid-template-columns: minmax(220px, 1.4fr) 118px minmax(150px, 1fr) 112px 212px;
  align-items: center;
  gap: 14px;
  padding: 15px 22px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  transition: background-color 160ms ease;

  &:hover {
    background-color: var(--paper-sheet-bright, #fcfaf6);
  }
}

.model-row__col-protocol,
.model-row__col-status {
  display: flex;
  align-items: center;
  min-width: 0;
}

@media (max-width: 980px) {
  .model-row-card {
    grid-template-columns: 1fr;
    gap: 10px;
  }
}

.model-row__left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.model-card__identity {
  min-width: 0;
  flex: 1;
}

.model-card__title-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.model-card__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #18181b;
  font-size: 15px;
  font-weight: 700;
}

.pill-default {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  color: #27272a;
  font-size: 11px;
  font-weight: 600;
}

.pill-disabled {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: #fef3c7;
  color: #b45309;
  font-size: 11px;
  font-weight: 700;
}

.model-card__model {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #71717a;
  font-size: 12px;
}

/* 中段：统一高度胶囊组 */
.model-row__mid {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.tag-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  clip-path: var(--clip-torn-btn);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.tag-provider {
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-secondary, #4a4640);
}

.tag-neutral {
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-muted, #6c665d);
}

.tag-tool {
  border: none;
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-muted, #6c665d);

  &.is-active {
    background: #eaeef7;
    color: #46568c;
  }
}

button.tag-tool {
  cursor: pointer;
  transition: background-color 140ms ease;

  &:hover:not(:disabled) {
    background: #e4e4e7;
  }
}

.model-row__price {
  color: #71717a;
  font-size: 11.5px;
  white-space: nowrap;
}

/* 右段：操作按钮组 */
.model-row__right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex-shrink: 0;
}

.conn-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.conn-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #c7c2b8;

  &.is-ok {
    background: #3d7a68;
  }

  &.is-err {
    background: #b85d43;
  }
}

.conn-text {
  color: var(--paper-ink-muted, #6c665d);
  font-size: 12px;
  white-space: nowrap;
}

.test-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink, #23211e);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease;

  &:hover:not(:disabled) {
    background: #e6e2d8;
    transform: translateY(-1.5px) rotate(-0.4deg);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.foot-divider {
  width: 1px;
  height: 20px;
  background: #e4e4e7;
}

.foot-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: #71717a;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    background: #f4f4f5;
    color: #18181b;
  }

  &.icon-btn--star:hover:not(:disabled) {
    background: #eff6ff;
    color: #2563eb;
  }

  &.icon-btn--danger {
    color: #71717a;

    &:hover:not(:disabled) {
      background: #fff1f2;
      color: #f43f5e;
    }
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

@media (max-width: 860px) {
  .model-row-card {
    grid-template-columns: 1fr;
    align-items: stretch;
  }

  .model-row__right {
    width: 100%;
    justify-content: space-between;
    padding-top: 10px;
    border-top: 1px solid #f4f4f5;
  }
}

/* 底部内置兜底模型折叠条（低调轻薄） */
.env-fallback-card {
  border: 1px solid rgba(228, 228, 231, 0.75);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.85);
  overflow: hidden;

  &.is-empty-width {
    max-width: 920px;
    width: 100%;
    margin: 6px auto 0;
  }
}

.env-fallback-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 14px 20px;
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background-color 140ms ease;

  &:hover {
    background: rgba(244, 244, 245, 0.65);
  }
}

.env-fallback-bar__left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.env-fallback-title {
  color: #27272a;
  font-size: 13px;
  font-weight: 500;
}

.env-fallback-sub {
  color: #71717a;
  font-size: 12px;
}

.env-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11px;
  font-weight: 500;

  &.is-ready {
    background: #ecfdf5;
    color: #047857;
  }
}

/* 开放式 3 列 Bento 空态引导区（对齐工作室/知识库） */
.models-bento-empty {
  max-width: 920px;
  width: 100%;
  margin: 56px auto 0;
  padding: 0 8px;
  text-align: center;
}

.models-bento-empty__title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: #18181b;
}

.models-bento-empty__desc {
  margin: 8px 0 0;
  font-size: 13px;
  color: #71717a;
}

.models-bento-empty__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
  margin-top: 32px;
}

@media (max-width: 820px) {
  .models-bento-empty__grid {
    grid-template-columns: 1fr;
  }
}

.model-tpl-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  padding: 24px;
  border-radius: 24px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  background: #ffffff;
  box-shadow: 0 6px 24px -12px rgba(24, 24, 27, 0.08);
  cursor: pointer;
  transition:
    transform 180ms ease,
    border-color 180ms ease,
    box-shadow 180ms ease;

  &.is-recommended {
    background: linear-gradient(180deg, rgba(245, 243, 255, 0.65) 0%, #ffffff 55%);
  }

  &:hover:not(:disabled) {
    transform: translateY(-2px);
    border-color: #c7d2fe;
    box-shadow: 0 14px 32px -12px rgba(79, 70, 229, 0.14);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.model-tpl-card__top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.model-tpl-card__badge {
  width: 40px;
  height: 40px;
  border-radius: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;

  &.is-custom {
    background: #f4f4f5;
    color: #52525b;
  }
}

.model-tpl-card__pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: #18181b;
  color: #ffffff;
  font-size: 11px;
  font-weight: 500;
}

.model-tpl-card__title {
  margin-top: 18px;
  font-size: 15px;
  font-weight: 600;
  color: #18181b;
}

.model-tpl-card__desc {
  margin-top: 6px;
  font-size: 12.5px;
  color: #71717a;
}

.model-tpl-chain {
  width: 100%;
  margin-top: auto;
  padding-top: 16px;
  border-top: 1px solid #f4f4f5;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: #71717a;
  white-space: nowrap;

  &.is-plain {
    color: #a1a1aa;
  }
}

.tpl-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;

  &.is-emerald,
  &.is-violet,
  &.is-sky,
  &.is-muted {
    background: #a1a1aa;
  }
}

.tpl-sep {
  color: #d4d4d8;
}

/* 底部居中悬浮 Toast */
.mp-toast {
  position: fixed;
  bottom: 24px;
  left: 50%;
  z-index: 70;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(520px, calc(100vw - 32px));
  padding: 10px 16px;
  border: 1px solid rgba(228, 228, 231, 0.8);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.95);
  color: #27272a;
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 10px 30px -10px rgba(24, 24, 27, 0.14);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  pointer-events: none;

  &.tone-success .mp-toast__icon {
    color: #10b981;
  }

  &.tone-error .mp-toast__icon {
    color: #f43f5e;
  }

  &.tone-info .mp-toast__icon {
    color: #6366f1;
  }
}

.mp-toast__icon {
  flex-shrink: 0;
}

.mp-toast-fade-enter-active,
.mp-toast-fade-leave-active {
  transition:
    opacity 160ms ease,
    transform 160ms ease;
}

.mp-toast-fade-enter-from,
.mp-toast-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

.env-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #f59e0b;

  &.is-ready {
    background: #34d399;
  }
}

.env-fallback-bar__right {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #71717a;
  font-size: 12px;
  font-weight: 500;
  flex-shrink: 0;
}

.env-caret {
  transition: transform 180ms var(--af-ease-spring);

  &.is-open {
    transform: rotate(180deg);
  }
}

.env-fallback-body {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 18px 14px;
  font-size: 12px;
}

.env-chip {
  padding: 5px 11px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;

  strong {
    color: #18181b;
  }
}

/* 弹窗表单样式 */
.model-modal-panel {
  width: min(100%, 660px);
  max-height: 90vh;
  overflow-y: auto;
}

.model-modal-head {
  display: flex;
  align-items: center;
  gap: 12px;

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    color: #18181b;
  }
}

.sub-text {
  margin: 2px 0 0;
  font-size: 12px;
  color: #71717a;
}

.model-form__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px 16px;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: #52525b;

  input {
    height: 40px;
    padding: 0 12px;
    border: 1px solid #e4e4e7;
    border-radius: 12px;
    background: rgba(250, 250, 250, 0.8);
    color: #18181b;
    font: inherit;
    font-weight: 400;
    transition:
      border-color 140ms ease,
      background-color 140ms ease,
      box-shadow 140ms ease;

    &:focus {
      outline: none;
      background: #ffffff;
      border-color: #3b82f6;
      box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1);
    }
  }
}

.advanced-params-accordion {
  border: 1px solid #e4e4e7;
  border-radius: 16px;
  background: #fafafa;
  overflow: hidden;
}

.advanced-params-accordion__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 16px;
  color: #52525b;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;

  &::-webkit-details-marker {
    display: none;
  }
}

.advanced-params-accordion__body {
  padding: 12px 16px 14px;
  border-top: 1px solid #e4e4e7;
  background: #ffffff;
}

.advanced-caret {
  color: #71717a;
  transition: transform 180ms var(--af-ease-spring);
}

details[open] > summary .advanced-caret {
  transform: rotate(180deg);
}

.checkbox-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 13px;
}

.error-text {
  margin: 0;
  color: #e11d48;
  font-size: 13px;
}
</style>
