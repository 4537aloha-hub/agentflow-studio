<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getWorkflow, getWorkflowDraft } from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import PageHeader from '@/components/common/PageHeader.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useWorkspaceStore } from '@/stores/workspaces';
import WorkflowVersionsPanel from '../components/WorkflowVersionsPanel.vue';
import PublishedAppPanel from '@/features/published-apps/components/PublishedAppPanel.vue';

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const workflowId = computed(() => String(route.params.workflowId ?? ''));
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
  <div class="content-page">
    <PageHeader
      :title="workflow ? `${workflow.name} · 版本历史` : '工作流版本历史'"
      description="管理不可变发布快照、对比结构化 Diff 并执行安全回滚。"
    >
      <template #actions>
        <button
          class="button button--secondary"
          type="button"
          @click="router.push({ name: 'workflow-detail', params: { workflowId } })"
        >
          工作流详情
        </button>
        <button
          class="button button--primary"
          type="button"
          @click="router.push({ name: 'workflow-editor', params: { workflowId } })"
        >
          打开画布编辑器
        </button>
      </template>
    </PageHeader>
    <LoadingState v-if="loading" message="正在加载版本历史…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <template v-else-if="workflow && draft && workspace.currentWorkspaceId">
      <WorkflowVersionsPanel
        :workspace-id="workspace.currentWorkspaceId"
        :workflow-id="workflow.id"
        :draft-revision="draft.revision"
        :can-write="canWrite"
        @published="handleVersionChanged"
        @rolled-back="handleVersionChanged"
      />
      <PublishedAppPanel
        :workspace-id="workspace.currentWorkspaceId"
        :workflow-id="workflow.id"
        :workflow-name="workflow.name"
        :can-write="canWrite"
        :versions-signal="versionsSignal"
      />
    </template>
  </div>
</template>
