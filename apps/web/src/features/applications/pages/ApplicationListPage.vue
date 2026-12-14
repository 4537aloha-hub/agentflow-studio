<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { ApplicationRecord } from '@/api/content';
import { createApplication, listApplications } from '@/api/content';
import EmptyState from '@/components/feedback/EmptyState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import PageHeader from '@/components/common/PageHeader.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const router = useRouter();
const workspace = useWorkspaceStore();
const items = ref<ApplicationRecord[]>([]);
const total = ref(0);
const page = ref(1);
const search = ref('');
const status = ref<'active' | 'archived'>('active');
const loading = ref(false);
const error = ref('');
const dialogOpen = ref(false);
const submitting = ref(false);
const formError = ref('');
const name = ref('');
const description = ref('');
const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? ''),
);
let requestId = 0;

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  items.value = [];
  if (!workspaceId) {
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const result = await listApplications(workspaceId, {
      page: page.value,
      pageSize: 12,
      search: search.value,
      status: status.value,
      sortBy: 'updatedAt',
      order: 'desc',
    });
    if (request !== requestId) return;
    items.value = result.items;
    total.value = result.total;
  } catch {
    if (request === requestId) error.value = '应用列表加载失败，请检查网络后重试。';
  } finally {
    if (request === requestId) loading.value = false;
  }
}

watch(
  () => [workspace.currentWorkspaceId, search.value, status.value, page.value] as const,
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
  description.value = '';
  formError.value = '';
  dialogOpen.value = true;
}
async function submit() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || submitting.value) return;
  if (!name.value.trim()) {
    formError.value = '请输入应用名称。';
    return;
  }
  submitting.value = true;
  formError.value = '';
  try {
    await createApplication(workspaceId, {
      name: name.value.trim(),
      ...(description.value.trim() ? { description: description.value.trim() } : {}),
    });
    dialogOpen.value = false;
    page.value = 1;
    await load();
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '创建应用失败，请重试。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="content-page">
    <PageHeader title="AI 应用" description="管理工作空间中的 AI 应用及其工作流。">
      <template #actions
        ><button v-if="canWrite" class="button button--primary" type="button" @click="openCreate">
          创建应用
        </button></template
      >
    </PageHeader>
    <section class="content-toolbar" aria-label="应用筛选">
      <label class="field-label"
        >搜索应用<input
          v-model="search"
          class="text-input"
          type="search"
          placeholder="输入应用名称"
      /></label>
      <label class="field-label"
        >状态<select v-model="status" class="text-input">
          <option value="active">使用中</option>
          <option value="archived">已归档</option>
        </select></label
      >
      <span class="toolbar-count">{{ total }} 个应用</span>
    </section>
    <LoadingState v-if="loading" message="正在加载应用…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <EmptyState
      v-else-if="items.length === 0"
      title="还没有应用"
      :description="search ? '没有找到符合条件的应用。' : '创建一个 AI 应用，用于组织相关工作流。'"
    />
    <div v-else class="application-grid">
      <article v-for="item in items" :key="item.id" class="content-card">
        <div class="content-card__top">
          <span class="content-mark">AI</span
          ><span v-if="item.archivedAt" class="status-pill status-pill--muted">已归档</span
          ><span v-else class="status-pill status-pill--active">使用中</span>
        </div>
        <button
          class="content-card__title"
          type="button"
          @click="router.push({ name: 'application-detail', params: { applicationId: item.id } })"
        >
          {{ item.name }}
        </button>
        <p class="content-card__description">{{ item.description || '暂无描述' }}</p>
        <div class="content-card__meta">
          <span>{{ item.workflowCount ?? 0 }} 个工作流</span
          ><span>更新于 {{ new Date(item.updatedAt).toLocaleDateString() }}</span>
        </div>
      </article>
    </div>
    <nav v-if="total > 12" class="pagination" aria-label="应用列表分页">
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
    <dialog
      v-if="dialogOpen"
      open
      class="content-dialog"
      aria-labelledby="application-dialog-title"
    >
      <form class="content-dialog__panel" @submit.prevent="submit">
        <h2 id="application-dialog-title">创建 AI 应用</h2>
        <label class="field-label"
          >应用名称<input v-model="name" class="text-input" maxlength="160" required autofocus
        /></label>
        <label class="field-label"
          >描述<textarea v-model="description" class="text-input" rows="3" maxlength="2000" />
        </label>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="dialog-actions">
          <button
            class="button button--secondary"
            type="button"
            :disabled="submitting"
            @click="dialogOpen = false"
          >
            取消</button
          ><button class="button button--primary" type="submit" :disabled="submitting">
            {{ submitting ? '创建中…' : '创建应用' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
