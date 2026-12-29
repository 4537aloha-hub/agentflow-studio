<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  archiveApplication,
  createWorkflow,
  getApplication,
  listApplicationWorkflows,
  updateApplication,
} from '@/api/content';
import type { ApplicationRecord, WorkflowRecord } from '@/api/content';
import PageHeader from '@/components/common/PageHeader.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const { confirm } = useConfirm();
const applicationId = computed(() => String(route.params.applicationId ?? ''));
const application = ref<ApplicationRecord | null>(null);
const workflows = ref<WorkflowRecord[]>([]);
const loading = ref(true);
const error = ref('');
const saving = ref(false);
const name = ref('');
const description = ref('');
const workflowDialog = ref(false);
const workflowName = ref('');
const formError = ref('');
const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? ''),
);
const canArchive = computed(() => workspace.currentWorkspace?.role === 'owner');
let requestId = 0;

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  application.value = null;
  workflows.value = [];
  if (!workspaceId) {
    loading.value = false;
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const [app, list] = await Promise.all([
      getApplication(workspaceId, applicationId.value),
      listApplicationWorkflows(workspaceId, applicationId.value, { pageSize: 100, status: 'all' }),
    ]);
    if (request !== requestId) return;
    application.value = app;
    workflows.value = list.items;
    name.value = app.name;
    description.value = app.description ?? '';
  } catch {
    if (request === requestId) error.value = '应用详情加载失败，可能已切换工作空间或无权访问。';
  } finally {
    if (request === requestId) loading.value = false;
  }
}
watch(
  () => [workspace.currentWorkspaceId, applicationId.value] as const,
  () => void load(),
  { immediate: true },
);

async function save() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || saving.value) return;
  saving.value = true;
  formError.value = '';
  try {
    await updateApplication(workspaceId, applicationId.value, {
      name: name.value.trim(),
      description: description.value.trim() || null,
    });
    await load();
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '保存应用失败。';
  } finally {
    saving.value = false;
  }
}
async function archive() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canArchive.value) return;
  const ok = await confirm({
    title: '归档 AI 应用',
    message: '归档后该应用将从默认列表中隐藏。请先归档应用下所有工作流。确定继续吗？',
    type: 'danger',
    confirmText: '确认归档',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    await archiveApplication(workspaceId, applicationId.value);
    await router.push({ name: 'applications' });
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '归档应用失败。';
  }
}
async function addWorkflow() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !application.value || !canWrite.value || !workflowName.value.trim()) {
    formError.value = '请输入工作流名称。';
    return;
  }
  saving.value = true;
  formError.value = '';
  try {
    const created = await createWorkflow(workspaceId, applicationId.value, {
      name: workflowName.value.trim(),
    });
    workflowDialog.value = false;
    await router.push({ name: 'workflow-detail', params: { workflowId: created.id } });
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '创建工作流失败。';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="content-page">
    <PageHeader :title="application?.name ?? '应用详情'" description="应用信息与关联工作流。">
      <template #actions
        ><button
          class="button button--secondary"
          type="button"
          @click="router.push({ name: 'applications' })"
        >
          返回应用列表
        </button></template
      >
    </PageHeader>
    <LoadingState v-if="loading" message="正在加载应用…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <template v-else-if="application">
      <section class="content-panel">
        <div class="panel-heading">
          <div>
            <h2>基本信息</h2>
            <p>应用归属当前工作空间。归档后历史关联数据仍会保留。</p>
          </div>
          <span
            class="status-pill"
            :class="application.archivedAt ? 'status-pill--muted' : 'status-pill--active'"
            >{{ application.archivedAt ? '已归档' : '使用中' }}</span
          >
        </div>
        <form class="content-form" @submit.prevent="save">
          <label class="field-label"
            >名称<input
              v-model="name"
              class="text-input"
              maxlength="160"
              :disabled="!canWrite || Boolean(application.archivedAt)"
          /></label>
          <label class="field-label"
            >描述<textarea
              v-model="description"
              class="text-input"
              rows="3"
              maxlength="2000"
              :disabled="!canWrite || Boolean(application.archivedAt)"
            />
          </label>
          <p class="content-meta">
            创建于 {{ new Date(application.createdAt).toLocaleString() }} · 最近更新
            {{ new Date(application.updatedAt).toLocaleString() }}
          </p>
          <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
          <div class="dialog-actions">
            <button
              v-if="canArchive && !application.archivedAt"
              class="button button--danger"
              type="button"
              @click="archive"
            >
              归档应用</button
            ><span class="action-spacer" /><button
              v-if="canWrite && !application.archivedAt"
              class="button button--primary"
              type="submit"
              :disabled="saving"
            >
              {{ saving ? '保存中…' : '保存信息' }}
            </button>
          </div>
        </form>
      </section>
      <section class="content-panel">
        <div class="panel-heading">
          <div>
            <h2>关联工作流</h2>
            <p>工作流草稿与发布版本分开保存。</p>
          </div>
          <button
            v-if="canWrite && !application.archivedAt"
            class="button button--primary"
            type="button"
            @click="
              workflowName = '';
              formError = '';
              workflowDialog = true;
            "
          >
            创建工作流
          </button>
        </div>
        <EmptyState
          v-if="workflows.length === 0"
          compact
          title="暂无工作流"
          description="为该应用创建一个工作流草稿。"
        />
        <div v-else class="workflow-table-wrap">
          <table class="workflow-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>状态</th>
                <th>草稿修订</th>
                <th>最近修改</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="flow in workflows" :key="flow.id">
                <td>
                  <RouterLink :to="{ name: 'workflow-detail', params: { workflowId: flow.id } }">{{
                    flow.name
                  }}</RouterLink><small>{{ flow.description || '暂无描述' }}</small>
                </td>
                <td>
                  <span class="status-pill" :class="`status-pill--${flow.status}`">{{
                    flow.status === 'draft'
                      ? '草稿'
                      : flow.status === 'published'
                        ? '已发布'
                        : '已归档'
                  }}</span>
                </td>
                <td>修订 {{ flow.draftRevision }}</td>
                <td>{{ new Date(flow.updatedAt).toLocaleDateString() }}</td>
                <td>
                  <RouterLink
                    class="text-link"
                    :to="{ name: 'workflow-detail', params: { workflowId: flow.id } }"
                    >查看</RouterLink
                  >
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
    <dialog
      v-if="workflowDialog"
      open
      class="content-dialog"
      aria-labelledby="workflow-dialog-title"
    >
      <form class="content-dialog__panel" @submit.prevent="addWorkflow">
        <h2 id="workflow-dialog-title">创建工作流</h2>
        <label class="field-label"
          >工作流名称<input
            v-model="workflowName"
            class="text-input"
            maxlength="160"
            required
            autofocus
        /></label>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="dialog-actions">
          <button class="button button--secondary" type="button" @click="workflowDialog = false">
            取消</button
          ><button class="button button--primary" type="submit" :disabled="saving">
            {{ saving ? '创建中…' : '创建工作流' }}
          </button>
        </div>
      </form>
    </dialog>
    <p v-if="application && !canWrite" class="permission-note">
      当前角色为只读，无法修改应用或创建工作流。
    </p>
  </div>
</template>
