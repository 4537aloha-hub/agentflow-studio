<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getWorkflow, getWorkflowDraft } from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useWorkspaceStore } from '@/stores/workspaces';
import WorkflowVersionsPanel from '../components/WorkflowVersionsPanel.vue';
import PublishedAppPanel from '@/features/published-apps/components/PublishedAppPanel.vue';

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const workflowId = computed(() => String(route.params.workflowId ?? ''));
const initialVersion = computed(() =>
  typeof route.query.version === 'string' ? route.query.version : undefined,
);
const activeTab = ref<'versions' | 'publish' | 'security'>('versions');
const tabs = [
  { id: 'versions' as const, label: '版本快照与 Diff' },
  { id: 'publish' as const, label: 'WebApp 与 API 发布' },
  { id: 'security' as const, label: 'Token 与审计日志' },
];
const workflow = shallowRef<WorkflowRecord | null>(null);
const draft = shallowRef<WorkflowDraftRecord | null>(null);
const loading = ref(true);
const error = ref('');
const versionsSignal = ref(0);
const canWrite = computed(
  () =>
    ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? '') &&
    workflow.value?.status !== 'archived',
);
let requestId = 0;

async function load() {
  const workspaceId = workspace.currentWorkspaceId;
  const request = ++requestId;
  if (!workspaceId) {
    loading.value = false;
    error.value = '请选择一个工作空间。';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const [record, storedDraft] = await Promise.all([
      getWorkflow(workspaceId, workflowId.value),
      getWorkflowDraft(workspaceId, workflowId.value),
    ]);
    if (request !== requestId) return;
    workflow.value = record;
    draft.value = storedDraft;
  } catch {
    if (request === requestId) error.value = '工作流版本信息加载失败。';
  } finally {
    if (request === requestId) loading.value = false;
  }
}

function handleVersionChanged() {
  versionsSignal.value += 1;
  void load();
}

watch(
  () => [workspace.currentWorkspaceId, workflowId.value] as const,
  () => void load(),
  { immediate: true },
);
</script>

<template>
  <div class="content-page versions-page">
    <header class="versions-topbar">
      <nav class="versions-tabs" aria-label="版本与发布管理视图切换">
        <span
          v-for="tab in tabs"
          :key="tab.id"
          class="torn-btn-wrap"
          :class="{ 'torn-btn-wrap--active': activeTab === tab.id }"
        >
          <button
            type="button"
            class="versions-tab-btn torn-btn"
            :class="{ 'is-active': activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </span>
      </nav>

      <div class="versions-topbar__actions">
        <button
          class="button button--secondary versions-top-btn"
          type="button"
          @click="router.push({ name: 'workflow-detail', params: { workflowId } })"
        >
          工作流详情
        </button>
        <button
          class="button button--primary versions-top-btn"
          type="button"
          @click="router.push({ name: 'workflow-editor', params: { workflowId } })"
        >
          打开画布编辑器
        </button>
      </div>
    </header>

    <LoadingState v-if="loading" message="正在加载版本历史…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <template v-else-if="workflow && draft && workspace.currentWorkspaceId">
      <div class="versions-tab-body">
        <WorkflowVersionsPanel
          v-show="activeTab === 'versions'"
          :workspace-id="workspace.currentWorkspaceId"
          :workflow-id="workflow.id"
          :draft-revision="draft.revision"
          :can-write="canWrite"
          :initial-version="initialVersion"
          @published="handleVersionChanged"
          @rolled-back="handleVersionChanged"
        />
        <PublishedAppPanel
          v-if="activeTab === 'publish'"
          section="publish"
          :workspace-id="workspace.currentWorkspaceId"
          :workflow-id="workflow.id"
          :workflow-name="workflow.name"
          :can-write="canWrite"
          :versions-signal="versionsSignal"
        />
        <PublishedAppPanel
          v-if="activeTab === 'security'"
          section="security"
          :workspace-id="workspace.currentWorkspaceId"
          :workflow-id="workflow.id"
          :workflow-name="workflow.name"
          :can-write="canWrite"
          :versions-signal="versionsSignal"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.versions-page {
  display: grid;
  gap: 18px;
}

.versions-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.versions-tabs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.versions-topbar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.versions-top-btn {
  height: 36px;
  min-height: 36px;
  padding: 0 14px;
  font-size: 13px;
}

.versions-tab-btn {
  height: 36px;
  padding: 0 16px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.versions-tab-btn:hover:not(.is-active) {
  background-color: var(--paper-sheet-bright, #fcfaf6);
  color: var(--paper-ink, #23211e);
}

.versions-tab-btn.is-active {
  background-color: var(--paper-ink, #23211e);
  color: #faf8f3;
}

.versions-tab-body {
  display: grid;
  gap: 20px;
}
</style>
