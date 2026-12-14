<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '@/api/http';
import {
  archiveWorkflow,
  copyWorkflow,
  getWorkflow,
  getWorkflowDraft,
  saveWorkflowDraft,
  updateWorkflow,
} from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import {
  validateWorkflowDefinition,
  validateWorkflowDraftLayout,
} from '@agentflow/workflow-schema';
import PageHeader from '@/components/common/PageHeader.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import { useWorkspaceStore } from '@/stores/workspaces';
import WorkflowVersionsPanel from '../components/WorkflowVersionsPanel.vue';

const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const workflowId = computed(() => String(route.params.workflowId ?? ''));
const workflow = shallowRef<WorkflowRecord | null>(null);
const draft = shallowRef<WorkflowDraftRecord | null>(null);
const loading = ref(true);
const error = ref('');
const savingDetails = ref(false);
const savingDraft = ref(false);
const name = ref('');
const description = ref('');
const draftText = ref('');
const detailsMessage = ref('');
const draftError = ref('');
const revisionConflict = ref(false);
const copyDialog = ref(false);
const copyName = ref('');
const canWrite = computed(
  () =>
    ['owner', 'editor'].includes(workspace.currentWorkspace?.role ?? '') &&
    workflow.value?.status !== 'archived',
);
let requestId = 0;

function formatDefinition(value: unknown): string {
  return JSON.stringify(value, null, 2);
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
    draftText.value = formatDefinition(storedDraft.definition);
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
  try {
    workflow.value = await updateWorkflow(workspaceId, workflowId.value, {
      name: name.value.trim(),
      description: description.value.trim() || null,
    });
    detailsMessage.value = '工作流信息已保存。';
  } catch (cause) {
    detailsMessage.value = cause instanceof Error ? cause.message : '工作流信息保存失败。';
  } finally {
    savingDetails.value = false;
  }
}
async function saveDraft() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !canWrite.value || !draft.value || savingDraft.value) return;
  savingDraft.value = true;
  draftError.value = '';
  revisionConflict.value = false;
  try {
    const parsed: unknown = JSON.parse(draftText.value);
    if (!validateWorkflowDefinition(parsed, workflowId.value))
      throw new Error('工作流定义结构无效，或 workflowId/schemaVersion 不匹配。');
    if (!validateWorkflowDraftLayout(draft.value.layout))
      throw new Error('工作流布局数据格式无效。');
    draft.value = await saveWorkflowDraft(workspaceId, workflowId.value, {
      expectedRevision: draft.value.revision,
      definition: parsed,
      layout: draft.value.layout,
    });
    draftText.value = formatDefinition(draft.value.definition);
  } catch (cause) {
    if (cause instanceof SyntaxError) draftError.value = 'JSON 格式错误，请修正后再保存。';
    else if (cause instanceof ApiError && cause.code === 'DRAFT_REVISION_CONFLICT') {
      revisionConflict.value = true;
      draftError.value = '保存冲突：服务器上的草稿已更新。请重新加载，再基于最新修订进行修改。';
    } else draftError.value = cause instanceof Error ? cause.message : '草稿保存失败。';
  } finally {
    savingDraft.value = false;
  }
}

async function reloadDraft() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId) return;
  try {
    draft.value = await getWorkflowDraft(workspaceId, workflowId.value);
    draftText.value = formatDefinition(draft.value.definition);
    draftError.value = '';
    revisionConflict.value = false;
  } catch {
    draftError.value = '草稿重新加载失败，请重试。';
  }
}
async function makeCopy() {
  const workspaceId = workspace.currentWorkspaceId;
  if (!workspaceId || !copyName.value.trim()) return;
  try {
    const copy = await copyWorkflow(workspaceId, workflowId.value, copyName.value.trim());
    copyDialog.value = false;
    await router.push({ name: 'workflow-detail', params: { workflowId: copy.id } });
  } catch (cause) {
    draftError.value = cause instanceof Error ? cause.message : '复制工作流失败。';
  }
}
async function archive() {
  const workspaceId = workspace.currentWorkspaceId;
  if (
    !workspaceId ||
    !canWrite.value ||
    !window.confirm('归档此工作流？运行历史和已发布版本将保留。')
  )
    return;
  try {
    await archiveWorkflow(workspaceId, workflowId.value);
    await router.push({ name: 'workflows' });
  } catch (cause) {
    draftError.value = cause instanceof Error ? cause.message : '归档工作流失败。';
  }
}
</script>

<template>
  <div class="content-page">
    <PageHeader
      :title="workflow?.name ?? '工作流详情'"
      description="查看关联应用、修改基础信息并保存版本化工作流草稿。"
    >
      <template #actions
        ><button
          class="button button--secondary"
          type="button"
          @click="router.push({ name: 'workflows' })"
        >
          返回工作流
        </button></template
      >
    </PageHeader>
    <LoadingState v-if="loading" message="正在加载工作流…" />
    <ErrorState v-else-if="error" :description="error" @retry="load" />
    <template v-else-if="workflow && draft">
      <section class="content-panel">
        <div class="panel-heading">
          <div>
            <h2>基本信息</h2>
            <p>
              所属应用：<RouterLink
                :to="{
                  name: 'application-detail',
                  params: { applicationId: workflow.applicationId },
                }"
                >{{ workflow.application.name }}</RouterLink
              >
            </p>
          </div>
          <span class="status-pill" :class="`status-pill--${workflow.status}`">{{
            workflow.status === 'draft'
              ? '草稿'
              : workflow.status === 'published'
                ? '已发布'
                : '已归档'
          }}</span>
        </div>
        <form class="content-form" @submit.prevent="saveDetails">
          <label class="field-label"
            >名称<input v-model="name" class="text-input" maxlength="160" :disabled="!canWrite"
          /></label>
          <label class="field-label"
            >描述<textarea
              v-model="description"
              class="text-input"
              rows="3"
              maxlength="2000"
              :disabled="!canWrite"
            />
          </label>
          <p class="content-meta">
            创建于 {{ new Date(workflow.createdAt).toLocaleString() }} · 最近修改
            {{ new Date(workflow.updatedAt).toLocaleString() }}
          </p>
          <div class="dialog-actions">
            <button
              class="button button--danger"
              type="button"
              :disabled="!canWrite"
              @click="archive"
            >
              归档工作流</button
            ><span class="action-spacer" /><span
              v-if="detailsMessage"
              class="inline-feedback"
              role="status"
              >{{ detailsMessage }}</span
            ><button
              class="button button--primary"
              type="submit"
              :disabled="!canWrite || savingDetails"
            >
              {{ savingDetails ? '保存中…' : '保存信息' }}
            </button>
          </div>
        </form>
      </section>
      <section class="content-panel">
        <div class="panel-heading">
          <div>
            <h2>工作流草稿</h2>
            <p>
              修订 {{ draft.revision }} · Schema {{ draft.schemaVersion }} · 更新于
              {{ new Date(draft.updatedAt).toLocaleString() }}
            </p>
          </div>
          <div class="panel-actions">
            <button
              class="button button--secondary"
              type="button"
              :disabled="!canWrite"
              @click="
                copyName = `${workflow.name} 副本`;
                copyDialog = true;
              "
            >
              复制工作流</button
            ><button
              class="button button--secondary"
              type="button"
              @click="router.push({ name: 'workflow-editor', params: { workflowId: workflow.id } })"
            >
              打开画布编辑器
            </button>
          </div>
        </div>
        <label class="field-label" for="workflow-definition"
          >版本化 WorkflowDefinition（JSON）</label
        ><textarea
          id="workflow-definition"
          v-model="draftText"
          class="text-input json-editor"
          spellcheck="false"
          :readonly="!canWrite"
          aria-describedby="draft-help"
        />
        <p id="draft-help" class="content-meta">
          此处保存 1.0 结构化草稿和独立布局元数据；草稿编辑与画布自动保存共享同一 revision 乐观锁。
        </p>
        <div v-if="draftError" class="draft-feedback" role="alert">
          <p class="form-error">{{ draftError }}</p>
          <button
            v-if="revisionConflict"
            class="button button--secondary"
            type="button"
            @click="reloadDraft"
          >
            重新加载草稿
          </button>
        </div>
        <div class="dialog-actions">
          <span class="action-spacer" /><button
            class="button button--primary"
            type="button"
            :disabled="!canWrite || savingDraft"
            @click="saveDraft"
          >
            {{ savingDraft ? '保存草稿中…' : '保存草稿' }}
          </button>
        </div>
        <p v-if="!canWrite" class="permission-note">当前工作空间角色为只读，无法修改工作流。</p>
      </section>
      <WorkflowVersionsPanel
        v-if="workspace.currentWorkspaceId"
        :workspace-id="workspace.currentWorkspaceId"
        :workflow-id="workflow.id"
        :draft-revision="draft.revision"
        :can-write="canWrite"
        @published="load"
        @rolled-back="load"
      />
    </template>
    <dialog v-if="copyDialog" open class="content-dialog" aria-labelledby="copy-workflow-title">
      <form class="content-dialog__panel" @submit.prevent="makeCopy">
        <h2 id="copy-workflow-title">复制工作流</h2>
        <label class="field-label"
          >新工作流名称<input
            v-model="copyName"
            class="text-input"
            maxlength="160"
            required
            autofocus
        /></label>
        <p class="content-meta">会创建新的工作流 ID，并复制当前草稿内容；版本历史不会复制。</p>
        <div class="dialog-actions">
          <button class="button button--secondary" type="button" @click="copyDialog = false">
            取消</button
          ><button class="button button--primary" type="submit">创建副本</button>
        </div>
      </form>
    </dialog>
  </div>
</template>
