<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { hasWorkspacePermission } from '@agentflow/shared-types';
import type { WorkspaceMemberRole } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import { updateWorkspace } from '@/api/workspaces';
import SectionCard from '@/components/common/SectionCard.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const workspaceStore = useWorkspaceStore();
const currentWorkspace = computed(() => workspaceStore.currentWorkspace);
const workspaceName = ref('');
const newWorkspaceName = ref('');
const isSaving = ref(false);
const isCreating = ref(false);
const copiedSlug = ref(false);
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
    copiedSlug.value = false;
  },
  { immediate: true },
);

async function copySlug(): Promise<void> {
  const slug = currentWorkspace.value?.slug;
  if (!slug) return;
  try {
    await navigator.clipboard.writeText(slug);
    copiedSlug.value = true;
    window.setTimeout(() => {
      copiedSlug.value = false;
    }, 1800);
  } catch {
    message.value = `唯一标识：${slug}`;
  }
}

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
    <nav class="space-switcher" aria-label="空间与成员切换">
      <RouterLink
        to="/settings/workspace"
        class="space-switcher__tab space-switcher__tab--active"
        aria-current="page"
      >
        <AppIcon name="workspace" :size="15" />
        <span>工作空间设置</span>
      </RouterLink>
      <RouterLink to="/settings/members" class="space-switcher__tab">
        <AppIcon name="members" :size="15" />
        <span>成员与角色</span>
      </RouterLink>
    </nav>

    <p v-if="errorMessage" class="workspace-feedback workspace-feedback--error" role="alert">
      {{ errorMessage }}
    </p>
    <p v-if="message" class="workspace-feedback workspace-feedback--success" role="status">
      {{ message }}
    </p>

    <div class="workspace-bento-grid">
      <SectionCard v-if="currentWorkspace" title="当前工作空间">
        <template #actions>
          <span class="workspace-role-pill mono">{{ currentWorkspace.role.toUpperCase() }}</span>
        </template>
        <form class="workspace-form" @submit.prevent="saveWorkspace">
          <div class="workspace-field">
            <label for="workspace-name-input">空间名称</label>
            <div class="inline-action-row">
              <input
                id="workspace-name-input"
                v-model="workspaceName"
                type="text"
                minlength="2"
                maxlength="160"
                required
                :readonly="!canManage"
              />
              <button
                v-if="canManage"
                class="button button--primary inline-save-btn"
                type="submit"
                :disabled="isSaving"
              >
                {{ isSaving ? '正在保存…' : '保存名称' }}
              </button>
            </div>
            <p v-if="!canManage" class="workspace-readonly-note">当前角色仅可查看工作空间信息。</p>
          </div>
          <label class="workspace-field">
            <span>唯一标识（Slug）</span>
            <div class="slug-copy-row">
              <input :value="currentWorkspace.slug" class="mono" type="text" readonly />
              <button
                type="button"
                class="button button--secondary inline-save-btn"
                aria-label="复制工作空间唯一标识"
                @click="copySlug"
              >
                <AppIcon :name="copiedSlug ? 'check' : 'copy'" :size="14" />
                <span>{{ copiedSlug ? '已复制' : '复制' }}</span>
              </button>
            </div>
          </label>
        </form>
      </SectionCard>
      <SectionCard v-else title="尚无工作空间" description="创建一个工作空间后即可开始协作。">
        <p class="workspace-readonly-note">尚未找到可访问的工作空间。</p>
      </SectionCard>

      <SectionCard title="创建并切换新空间">
        <form class="workspace-create-form" @submit.prevent="createWorkspace">
          <label class="workspace-field">
            <span>新工作空间名称</span>
            <input
              v-model="newWorkspaceName"
              type="text"
              minlength="2"
              maxlength="160"
              required
              placeholder="例如：产品研发组"
            />
          </label>
          <button class="button button--primary" type="submit" :disabled="isCreating">
            <AppIcon name="plus" :size="15" />
            <span>{{ isCreating ? '正在创建…' : '创建并切换' }}</span>
          </button>
        </form>
      </SectionCard>
    </div>
  </div>
</template>

<style scoped lang="scss">
.workspace-settings-page {
  display: grid;
  gap: 20px;
}

.workspace-bento-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
  gap: 18px;
  align-items: stretch;
}

.workspace-bento-grid :deep(.section-card) {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.workspace-role-pill {
  padding: 4px 11px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-violet-soft);
  border: 1px solid var(--af-color-violet-soft-border);
  color: var(--af-color-violet-hover);
  font-size: 11.5px;
  font-weight: 700;
}

.workspace-form,
.workspace-create-form {
  display: grid;
  gap: 16px;
}

.workspace-field {
  display: grid;
  min-width: 0;
  gap: 7px;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
  font-weight: var(--af-font-weight-semibold);
}

.workspace-field input {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #e4e4e7;
  border-radius: 12px;
  background: rgba(250, 250, 250, 0.78);
  color: var(--af-color-text);
  font-size: 13.5px;
  font-weight: 400;
}

.workspace-field input:read-only {
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-muted);
}

.inline-action-row,
.slug-copy-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.inline-save-btn {
  height: 40px;
  min-height: 40px;
  flex-shrink: 0;
}

.workspace-form__footer,
.workspace-create-form button {
  justify-self: start;
}

.workspace-feedback {
  margin: 0;
  padding: 12px 16px;
  border-radius: var(--af-radius-md);
  font-size: 13px;
  font-weight: 500;
}

.workspace-feedback--error {
  background: var(--af-color-danger-soft);
  border: 1px solid var(--af-color-danger-soft-border);
  color: var(--af-color-danger-border);
}

.workspace-feedback--success {
  background: var(--af-color-success-soft);
  border: 1px solid var(--af-color-success-soft-border);
  color: var(--af-color-success-border);
}

.workspace-readonly-note {
  margin: 0;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
}
</style>
