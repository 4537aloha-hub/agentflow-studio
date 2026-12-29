<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  archiveWorkflow,
  copyWorkflow,
  getWorkflow,
  getWorkflowDraft,
  updateWorkflow,
} from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import AppIcon from '@/components/ui/AppIcon.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const workflowId = computed(() => String(route.params.workflowId ?? ''));
const workflow = shallowRef<WorkflowRecord | null>(null);
const draft = shallowRef<WorkflowDraftRecord | null>(null);
const loading = ref(true);
const error = ref('');
const savingDetails = ref(false);
const name = ref('');
const description = ref('');
const detailsMessage = ref('');
const actionError = ref('');
const copyDialog = ref(false);
const copyName = ref('');
const canWrite = computed(
  () =>
    ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? '') &&
    workflow.value?.status !== 'archived',
);

const nodeCount = computed(() => {
  const def = draft.value?.definition as { nodes?: unknown[] } | undefined;
  return Array.isArray(def?.nodes) ? def.nodes.length : 0;
});

const edgeCount = computed(() => {
  const def = draft.value?.definition as { edges?: unknown[] } | undefined;
  return Array.isArray(def?.edges) ? def.edges.length : 0;
});

const statusLabel = computed(() => {
  if (!workflow.value) return '';
  if (workflow.value.status === 'published') return '已发布';
  if (workflow.value.status === 'archived') return '已归档';
  return '草稿';
});

let requestId = 0;

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN');
}

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  workflow.value = null;
  draft.value = null;
  if (!workspaceId) {
    loading.value = false;
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  actionError.value = '';
  try {
    const [record, storedDraft] = await Promise.all([
      getWorkflow(workspaceId, workflowId.value),
      getWorkflowDraft(workspaceId, workflowId.value),
    ]);
    if (request !== requestId) return;
    workflow.value = record;
    draft.value = storedDraft;
    name.value = record.name;
    description.value = record.description ?? '';
  } catch {
    if (request === requestId) error.value = '工作流加载失败，可能已切换工作空间或无权访问。';
  } finally {
    if (request === requestId) loading.value = false;
  }
}

watch(
  () => [workspace.currentWorkspaceId, workflowId.value] as const,
  () => void load(),
  { immediate: true },
);

async function saveDetails() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || savingDetails.value) return;
  savingDetails.value = true;
  detailsMessage.value = '';
  actionError.value = '';
  try {
    workflow.value = await updateWorkflow(workspaceId, workflowId.value, {
      name: name.value.trim(),
      description: description.value.trim() || null,
    });
    detailsMessage.value = '工作流信息已保存。';
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '工作流信息保存失败。';
  } finally {
    savingDetails.value = false;
  }
}

async function makeCopy() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !copyName.value.trim()) return;
  actionError.value = '';
  try {
    const copy = await copyWorkflow(workspaceId, workflowId.value, copyName.value.trim());
    copyDialog.value = false;
    await router.push({ name: 'workflow-detail', params: { workflowId: copy.id } });
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '复制工作流失败。';
  }
}

async function archive() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value) return;
  const { confirm } = useConfirm();
  const ok = await confirm({
    title: '归档工作流',
    message: '归档此工作流？运行历史和已发布版本将保留。',
    type: 'danger',
    confirmText: '确认归档',
    cancelText: '取消',
  });
  if (!ok) return;
  actionError.value = '';
  try {
    await archiveWorkflow(workspaceId, workflowId.value);
    await router.push('/');
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '归档工作流失败。';
  }
}
</script>

<template>
  <div class="content-page workflow-detail-page">
    <!-- 极简单行操作栏 -->
    <header class="detail-topbar">
      <div class="detail-topbar__left">
        <span class="torn-btn-wrap">
          <RouterLink to="/" class="detail-back-btn torn-btn">
            <AppIcon name="arrow-left" :size="15" />
            <span>返回工作室</span>
          </RouterLink>
        </span>

        <template v-if="workflow">
          <strong class="detail-topbar__name">{{ workflow.name }}</strong>
          <span class="detail-status-stamp" :class="`detail-status-stamp--${workflow.status}`">
            {{ statusLabel }}
          </span>
        </template>
      </div>

      <div v-if="workflow" class="detail-topbar__actions">
        <button
          class="button button--secondary detail-top-btn"
          type="button"
          :disabled="!canWrite"
          @click="
            copyName = `${workflow.name} 副本`;
            copyDialog = true;
          "
        >
          复制工作流
        </button>
        <button
          class="button button--secondary detail-top-btn"
          type="button"
          @click="router.push({ name: 'workflow-versions', params: { workflowId: workflow.id } })"
        >
          版本与发布
        </button>
        <button
          class="button button--primary detail-top-btn"
          type="button"
          @click="router.push({ name: 'workflow-editor', params: { workflowId: workflow.id } })"
        >
          打开画布编辑器
        </button>
      </div>
    </header>

    <LoadingState v-if="loading" message="正在加载工作流…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />

    <!-- 单卡：基础信息与快捷概览 -->
    <div v-else-if="workflow && draft" class="torn-card-wrap">
      <section class="detail-card torn-card" aria-label="基础信息与快捷概览">
        <div class="detail-overview-grid">
          <div class="detail-stat-slot">
            <span class="detail-stat-slot__label">所属应用</span>
            <RouterLink
              class="detail-stat-slot__link"
              :to="{
                name: 'application-detail',
                params: { applicationId: workflow.applicationId },
              }"
            >
              {{ workflow.application.name }}
            </RouterLink>
          </div>
          <div class="detail-stat-slot">
            <span class="detail-stat-slot__label">当前修订</span>
            <strong class="detail-stat-slot__val mono">r{{ draft.revision }}</strong>
          </div>
          <div class="detail-stat-slot">
            <span class="detail-stat-slot__label">节点 / 连线</span>
            <strong class="detail-stat-slot__val">{{ nodeCount }} 节点 · {{ edgeCount }} 连线</strong>
          </div>
          <div class="detail-stat-slot">
            <span class="detail-stat-slot__label">最近修改</span>
            <span class="detail-stat-slot__time">{{ formatTime(workflow.updatedAt) }}</span>
          </div>
        </div>

        <form class="detail-form" @submit.prevent="saveDetails">
          <div class="detail-form__fields">
            <label class="detail-field">
              <span>名称</span>
              <input
                v-model="name"
                type="text"
                maxlength="160"
                :disabled="!canWrite"
              />
            </label>

            <label class="detail-field">
              <span>描述</span>
              <textarea
                v-model="description"
                rows="3"
                maxlength="2000"
                placeholder="补充工作流用途与说明（可选）"
                :disabled="!canWrite"
              />
            </label>
          </div>

          <p class="detail-meta-time">
            创建于 {{ formatTime(workflow.createdAt) }} · 最近修改 {{ formatTime(workflow.updatedAt) }}
          </p>

          <p v-if="actionError" class="detail-feedback detail-feedback--err" role="alert">
            {{ actionError }}
          </p>
          <p v-if="!canWrite" class="detail-meta-time">当前工作空间角色为只读，无法修改工作流。</p>

          <footer class="detail-form__foot">
            <button
              class="detail-archive-btn"
              type="button"
              :disabled="!canWrite"
              @click="archive"
            >
              归档工作流
            </button>

            <div class="detail-form__foot-right">
              <span v-if="detailsMessage" class="detail-feedback detail-feedback--ok" role="status">
                {{ detailsMessage }}
              </span>
              <button
                class="detail-save-btn"
                type="submit"
                :disabled="!canWrite || savingDetails"
              >
                {{ savingDetails ? '保存中…' : '保存信息' }}
              </button>
            </div>
          </footer>
        </form>
      </section>
    </div>

    <dialog v-if="copyDialog" open class="content-dialog" aria-labelledby="copy-workflow-title">
      <form class="content-dialog__panel" @submit.prevent="makeCopy">
        <h2 id="copy-workflow-title">复制工作流</h2>
        <label class="field-label">
          新工作流名称
          <input v-model="copyName" class="text-input" maxlength="160" required autofocus />
        </label>
        <p class="content-meta">会创建新的工作流 ID，并复制当前草稿内容；版本历史不会复制。</p>
        <div class="dialog-actions">
          <button class="button button--secondary" type="button" @click="copyDialog = false">
            取消
          </button>
          <button class="button button--primary" type="submit">创建副本</button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.workflow-detail-page {
  display: grid;
  gap: 18px;
}

.detail-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.detail-topbar__left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.detail-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px 0 12px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
}

.detail-back-btn:hover {
  background-color: var(--paper-sheet-bright, #fcfaf6);
}

.detail-topbar__name {
  font-size: 15.5px;
  font-weight: 700;
  color: var(--paper-ink, #23211e);
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-status-stamp {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  clip-path: var(--clip-torn-btn);
  font-size: 11px;
  font-weight: 700;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink-muted, #6c665d);
}

.detail-status-stamp--published {
  background: #e4ece9;
  color: #2f5d50;
}

.detail-status-stamp--archived {
  background: #f7f0e1;
  color: #9a6922;
}

.detail-topbar__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.detail-top-btn {
  height: 36px;
  min-height: 36px;
  padding: 0 14px;
  font-size: 13px;
}

.detail-card {
  display: grid;
  gap: 20px;
  padding: 24px 26px;
}

.detail-overview-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 820px) {
  .detail-overview-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.detail-stat-slot {
  display: grid;
  gap: 4px;
  padding: 11px 14px;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
}

.detail-stat-slot__label {
  font-size: 11.5px;
  color: var(--paper-ink-subtle, #8d867b);
}

.detail-stat-slot__val,
.detail-stat-slot__link,
.detail-stat-slot__time {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--paper-ink, #23211e);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-stat-slot__link {
  color: #36618e;
  text-decoration: none;
}

.detail-stat-slot__link:hover {
  text-decoration: underline;
}

.detail-stat-slot__time {
  font-size: 12.5px;
  font-weight: 500;
}

.detail-form {
  display: grid;
  gap: 16px;
}

.detail-form__fields {
  display: grid;
  gap: 14px;
}

.detail-field {
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--paper-ink-secondary, #4a4640);
}

.detail-field input,
.detail-field textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 12px;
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
}

.detail-field input:focus,
.detail-field textarea:focus {
  background: var(--paper-sheet-bright, #fcfaf6);
  border-bottom-style: solid;
  border-bottom-color: rgba(35, 33, 30, 0.42);
}

.detail-field input:disabled,
.detail-field textarea:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.detail-meta-time {
  margin: 0;
  font-size: 12px;
  color: var(--paper-ink-subtle, #8d867b);
}

.detail-feedback {
  margin: 0;
  font-size: 12.5px;
  font-weight: 500;
}

.detail-feedback--ok {
  color: #2f5d50;
}

.detail-feedback--err {
  color: #9e3a33;
}

.detail-form__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 14px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.detail-form__foot-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.detail-archive-btn {
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #f4e5e2;
  color: #9e3a33;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.detail-archive-btn:hover:not(:disabled) {
  background: #ebd3ce;
}

.detail-archive-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.detail-save-btn {
  height: 36px;
  padding: 0 18px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.detail-save-btn:hover:not(:disabled) {
  background: #35322d;
}

.detail-save-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
