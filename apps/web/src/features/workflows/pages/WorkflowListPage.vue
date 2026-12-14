<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { ApplicationRecord, WorkflowRecord } from '@/api/content';
import { createWorkflow, listApplications, listWorkflows } from '@/api/content';
import PageHeader from '@/components/common/PageHeader.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const router = useRouter();
const workspace = useWorkspaceStore();
const items = ref<WorkflowRecord[]>([]);
const applications = ref<ApplicationRecord[]>([]);
const total = ref(0);
const page = ref(1);
const search = ref('');
const status = ref<'all' | 'draft' | 'published' | 'archived'>('all');
const applicationId = ref('');
const loading = ref(false);
const error = ref('');
const dialogOpen = ref(false);
const submitting = ref(false);
const name = ref('');
const selectedApplication = ref('');
const formError = ref('');
const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? ''),
);
let requestId = 0;

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  items.value = [];
  applications.value = [];
  if (!workspaceId) {
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const [list, apps] = await Promise.all([
      listWorkflows(workspaceId, {
        page: page.value,
        pageSize: 12,
        search: search.value,
        status: status.value,
        ...(applicationId.value ? { applicationId: applicationId.value } : {}),
        sortBy: 'updatedAt',
        order: 'desc',
      }),
      listApplications(workspaceId, {
        pageSize: 100,
        status: 'active',
        sortBy: 'name',
        order: 'asc',
      }),
    ]);
    if (request !== requestId) return;
    items.value = list.items;
    total.value = list.total;
    applications.value = apps.items;
    if (!selectedApplication.value && apps.items.length)
      selectedApplication.value = apps.items[0]!.id;
  } catch {
    if (request === requestId) error.value = '工作流列表加载失败，请重试。';
  } finally {
    if (request === requestId) loading.value = false;
  }
}
watch(
  () =>
    [
      workspace.currentWorkspaceId,
      search.value,
      status.value,
      applicationId.value,
      page.value,
    ] as const,
  (next, previous, onCleanup) => {
    requestId += 1;
    const debounceSearch = previous === undefined || next[1] !== previous[1];
    const timer = window.setTimeout(() => void load(), debounceSearch && search.value ? 220 : 0);
    onCleanup(() => window.clearTimeout(timer));
  },
  { immediate: true },
);
function openCreate() {
  name.value = '';
  formError.value = '';
  dialogOpen.value = true;
}
async function submit() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || submitting.value) return;
  if (!selectedApplication.value || !name.value.trim()) {
    formError.value = '请选择所属应用并填写工作流名称。';
    return;
  }
  submitting.value = true;
  formError.value = '';
  try {
    const item = await createWorkflow(workspaceId, selectedApplication.value, {
      name: name.value.trim(),
    });
    dialogOpen.value = false;
    await router.push({ name: 'workflow-detail', params: { workflowId: item.id } });
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '创建工作流失败。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="content-page">
    <PageHeader title="工作流" description="查看工作空间内各 AI 应用关联的工作流草稿与版本状态。">
      <template #actions
        ><button v-if="canWrite" class="button button--primary" type="button" @click="openCreate">
          创建工作流
        </button></template
      >
    </PageHeader>
    <section class="content-toolbar" aria-label="工作流筛选">
      <label class="field-label"
        >搜索工作流<input v-model="search" class="text-input" type="search" placeholder="输入名称"
      /></label>
      <label class="field-label"
        >应用<select v-model="applicationId" class="text-input">
          <option value="">全部应用</option>
          <option v-for="app in applications" :key="app.id" :value="app.id">{{ app.name }}</option>
        </select></label
      >
      <label class="field-label"
        >状态<select v-model="status" class="text-input">
          <option value="all">全部状态</option>
          <option value="draft">草稿</option>
          <option value="published">已发布</option>
          <option value="archived">已归档</option>
        </select></label
      >
      <span class="toolbar-count">{{ total }} 个工作流</span>
    </section>
    <LoadingState v-if="loading" message="正在加载工作流…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <EmptyState
      v-else-if="items.length === 0"
      title="还没有工作流"
      :description="
        search || applicationId
          ? '没有找到符合筛选条件的工作流。'
          : '创建工作流后，工作流草稿会显示在这里。'
      "
    />
    <div v-else class="workflow-table-wrap">
      <table class="workflow-table">
        <thead>
          <tr>
            <th>工作流</th>
            <th>所属应用</th>
            <th>状态</th>
            <th>创建时间</th>
            <th>最近修改</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>
              <RouterLink :to="{ name: 'workflow-detail', params: { workflowId: item.id } }">{{
                item.name
              }}</RouterLink><small>{{ item.description || '暂无描述' }}</small>
            </td>
            <td>
              <RouterLink
                :to="{ name: 'application-detail', params: { applicationId: item.applicationId } }"
                >{{ item.application.name }}</RouterLink
              >
            </td>
            <td>
              <span class="status-pill" :class="`status-pill--${item.status}`">{{
                item.status === 'draft' ? '草稿' : item.status === 'published' ? '已发布' : '已归档'
              }}</span>
            </td>
            <td>{{ new Date(item.createdAt).toLocaleDateString() }}</td>
            <td>{{ new Date(item.updatedAt).toLocaleDateString() }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <nav v-if="total > 12" class="pagination" aria-label="工作流列表分页">
      <button
        class="button button--secondary"
        type="button"
        :disabled="page <= 1"
        @click="page -= 1"
      >
        上一页</button
      ><span>第 {{ page }} 页</span
      ><button
        class="button button--secondary"
        type="button"
        :disabled="page * 12 >= total"
        @click="page += 1"
      >
        下一页
      </button>
    </nav>
    <dialog v-if="dialogOpen" open class="content-dialog" aria-labelledby="workflow-create-title">
      <form class="content-dialog__panel" @submit.prevent="submit">
        <h2 id="workflow-create-title">创建工作流</h2>
        <label class="field-label"
          >所属应用<select v-model="selectedApplication" class="text-input" required>
            <option disabled value="">请选择应用</option>
            <option v-for="app in applications" :key="app.id" :value="app.id">
              {{ app.name }}
            </option>
          </select></label
        ><label class="field-label"
          >工作流名称<input v-model="name" class="text-input" maxlength="160" required
        /></label>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="dialog-actions">
          <button class="button button--secondary" type="button" @click="dialogOpen = false">
            取消</button
          ><button class="button button--primary" type="submit" :disabled="submitting">
            {{ submitting ? '创建中…' : '创建工作流' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
