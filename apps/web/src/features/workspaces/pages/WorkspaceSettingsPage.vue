<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { hasWorkspacePermission } from '@agentflow/shared-types';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import { updateWorkspace } from '@/api/workspaces';
import PageHeader from '@/components/common/PageHeader.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const workspaceStore = useWorkspaceStore();
const currentWorkspace = computed(() => workspaceStore.currentWorkspace);
const workspaceName = ref('');
const newWorkspaceName = ref('');
const isSaving = ref(false);
const isCreating = ref(false);
const message = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
const canManage = computed(() => {
  const role = currentWorkspace.value?.role as WorkspaceMemberRole | undefined;
  return role ? hasWorkspacePermission(role, 'workspace:update') : false;
});

watch(
  currentWorkspace,
  (workspace) => {
    workspaceName.value = workspace?.name ?? '';
    message.value = null;
    errorMessage.value = null;
  },
  { immediate: true },
);

async function saveWorkspace(): Promise<void> {
  if (!currentWorkspace.value || !canManage.value) return;
  isSaving.value = true;
  errorMessage.value = null;
  message.value = null;
  try {
    const updated = await updateWorkspace(currentWorkspace.value.id, workspaceName.value.trim());
    const index = workspaceStore.workspaces.findIndex((workspace) => workspace.id === updated.id);
    if (index !== -1)
      workspaceStore.workspaces[index] = { ...workspaceStore.workspaces[index]!, ...updated };
    message.value = '工作空间名称已更新。';
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '保存失败，请重试。';
  } finally {
    isSaving.value = false;
  }
}

async function createWorkspace(): Promise<void> {
  isCreating.value = true;
  errorMessage.value = null;
  message.value = null;
  try {
    await workspaceStore.create(newWorkspaceName.value.trim());
    newWorkspaceName.value = '';
    message.value = '工作空间已创建并切换。';
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '创建失败，请重试。';
  } finally {
    isCreating.value = false;
  }
}
</script>

<template>
  <div class="workspace-settings-page">
    <PageHeader title="工作空间设置" description="查看当前工作空间信息并管理可访问的工作空间。" />

    <p v-if="errorMessage" class="workspace-feedback workspace-feedback--error" role="alert">
      {{ errorMessage }}
    </p>
    <p v-if="message" class="workspace-feedback workspace-feedback--success" role="status">
      {{ message }}
    </p>

    <SectionCard
      v-if="currentWorkspace"
      title="当前工作空间"
      description="工作空间信息和当前成员角色"
    >
      <form class="workspace-form" @submit.prevent="saveWorkspace">
        <label class="workspace-field">
          <span>名称</span>
          <input
            v-model="workspaceName"
            type="text"
            minlength="2"
            maxlength="160"
            required
            :readonly="!canManage"
          />
        </label>
        <label class="workspace-field">
          <span>唯一标识</span>
          <input :value="currentWorkspace.slug" type="text" readonly />
        </label>
        <label class="workspace-field">
          <span>我的角色</span>
          <input :value="currentWorkspace.role.toUpperCase()" type="text" readonly />
        </label>
        <button v-if="canManage" class="button button--primary" type="submit" :disabled="isSaving">
          {{ isSaving ? '正在保存…' : '保存名称' }}
        </button>
        <p v-else class="workspace-readonly-note">当前角色仅可查看工作空间信息。</p>
      </form>
    </SectionCard>
    <SectionCard v-else title="尚无工作空间" description="创建一个工作空间后即可开始协作。">
      <p class="workspace-readonly-note">尚未找到可访问的工作空间。</p>
    </SectionCard>

    <SectionCard title="创建工作空间" description="你将自动成为新空间的所有者。">
      <form class="workspace-create-form" @submit.prevent="createWorkspace">
        <label class="workspace-field workspace-field--grow">
          <span>工作空间名称</span>
          <input
            v-model="newWorkspaceName"
            type="text"
            minlength="2"
            maxlength="160"
            required
            placeholder="例如：产品研发组"
          />
        </label>
        <button class="button button--secondary" type="submit" :disabled="isCreating">
          {{ isCreating ? '正在创建…' : '创建并切换' }}
        </button>
      </form>
    </SectionCard>
  </div>
</template>

<style scoped lang="scss">
.workspace-settings-page {
  display: grid;
  gap: 18px;
}

.workspace-form,
.workspace-create-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: end;
  gap: 16px;
}

.workspace-field {
  display: grid;
  min-width: 0;
  gap: 6px;
  color: var(--af-color-text-muted);
  font-size: 12px;
  font-weight: var(--af-font-weight-medium);
}

.workspace-field input {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 11px;
  border: 1px solid var(--af-color-border-strong);
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface);
  color: var(--af-color-text);
  font-size: 13px;
}

.workspace-field input:read-only {
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-muted);
}

.workspace-form button {
  justify-self: start;
}

.workspace-create-form {
  grid-template-columns: minmax(0, 1fr) auto;
}

.button--secondary {
  min-height: 40px;
}

.workspace-feedback {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--af-radius-sm);
  font-size: 12px;
}

.workspace-feedback--error {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger);
}

.workspace-feedback--success {
  background: var(--af-color-success-soft);
  color: var(--af-color-success);
}

.workspace-readonly-note {
  margin: 0;
  color: var(--af-color-text-muted);
  font-size: 12px;
}

@media (max-width: 620px) {
  .workspace-form,
  .workspace-create-form {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
