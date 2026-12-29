<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { hasWorkspacePermission } from '@agentflow/shared-types';
import type { WorkspaceMemberRole, WorkspaceMemberSummary } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import {
  addWorkspaceMember,
  listWorkspaceMembers,
  removeWorkspaceMember,
  updateWorkspace,
  updateWorkspaceMember,
} from '@/api/workspaces';
import AppIcon from './AppIcon.vue';
import GeometricBadge from './GeometricBadge.vue';
import TactileSelect from './TactileSelect.vue';
import type { TactileSelectOption } from './TactileSelect.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';

const { confirm } = useConfirm();

const props = defineProps<{
  open: boolean;
  focusCreate?: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

const workspaceStore = useWorkspaceStore();
const activeTab = ref<'workspace' | 'members'>('workspace');

const workspaceName = ref('');
const newWorkspaceName = ref('');
const createInputRef = ref<HTMLInputElement | null>(null);
const isSaving = ref(false);
const isCreating = ref(false);
const copiedSlug = ref(false);
const feedback = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

const members = ref<WorkspaceMemberSummary[]>([]);
const membersLoading = ref(false);
const inviteEmail = ref('');
const isAddingMember = ref(false);
const updatingMemberId = ref<string | null>(null);

const currentWorkspace = computed(() => workspaceStore.currentWorkspace);
const canManageWorkspace = computed(() => {
  const role = currentWorkspace.value?.role as WorkspaceMemberRole | undefined;
  return role ? hasWorkspacePermission(role, 'workspace:update') : false;
});
const canManageMembers = computed(() => {
  const role = currentWorkspace.value?.role as WorkspaceMemberRole | undefined;
  return role ? hasWorkspacePermission(role, 'members:manage') : false;
});
const ownerCount = computed(() => members.value.filter((item) => item.role === 'owner').length);

const roleOptions: readonly TactileSelectOption[] = [
  { value: 'owner', label: '所有者' },
  { value: 'editor', label: '编辑者' },
  { value: 'viewer', label: '只读成员' },
];

const roleLabels: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  editor: '编辑者',
  viewer: '只读成员',
};

function formatRoleLabel(role: string): string {
  return roleLabels[role.toLowerCase()] ?? '成员';
}

watch(
  () => [props.open, currentWorkspace.value?.id, props.focusCreate] as const,
  ([isOpen, , shouldFocusCreate]) => {
    if (!isOpen) return;
    workspaceName.value = currentWorkspace.value?.name ?? '';
    feedback.value = null;
    errorMessage.value = null;
    if (shouldFocusCreate) {
      activeTab.value = 'workspace';
      void nextTick(() => createInputRef.value?.focus());
    } else if (activeTab.value === 'members') {
      void loadMembers();
    }
  },
  { immediate: true },
);

watch(activeTab, (tab) => {
  feedback.value = null;
  errorMessage.value = null;
  if (tab === 'members' && props.open) {
    void loadMembers();
  }
});

function close() {
  emit('update:open', false);
}

async function copySlug() {
  const slug = currentWorkspace.value?.slug;
  if (!slug) return;
  try {
    await navigator.clipboard.writeText(slug);
    copiedSlug.value = true;
    window.setTimeout(() => {
      copiedSlug.value = false;
    }, 1800);
  } catch {
    errorMessage.value = '浏览器未授权剪贴板复制。';
  }
}

async function saveWorkspaceName() {
  if (!currentWorkspace.value || !canManageWorkspace.value || isSaving.value) return;
  isSaving.value = true;
  feedback.value = null;
  errorMessage.value = null;
  try {
    const updated = await updateWorkspace(currentWorkspace.value.id, workspaceName.value.trim());
    workspaceStore.workspaces = workspaceStore.workspaces.map((entry) =>
      entry.id === updated.id ? updated : entry,
    );
    feedback.value = '工作空间名称已保存。';
  } catch (cause) {
    errorMessage.value = cause instanceof ApiError ? cause.message : '保存名称失败，请重试。';
  } finally {
    isSaving.value = false;
  }
}

async function handleCreateWorkspace() {
  if (!newWorkspaceName.value.trim() || isCreating.value) return;
  isCreating.value = true;
  feedback.value = null;
  errorMessage.value = null;
  try {
    await workspaceStore.create(newWorkspaceName.value.trim());
    newWorkspaceName.value = '';
    feedback.value = '新工作空间已创建并切换。';
  } catch (cause) {
    errorMessage.value = cause instanceof ApiError ? cause.message : '创建工作空间失败。';
  } finally {
    isCreating.value = false;
  }
}

async function loadMembers() {
  const id = currentWorkspace.value?.id;
  if (!id) {
    members.value = [];
    return;
  }
  membersLoading.value = true;
  errorMessage.value = null;
  try {
    members.value = await listWorkspaceMembers(id);
  } catch (cause) {
    errorMessage.value = cause instanceof ApiError ? cause.message : '无法加载成员列表。';
  } finally {
    membersLoading.value = false;
  }
}

async function handleAddMember() {
  const id = currentWorkspace.value?.id;
  if (!id || !canManageMembers.value || !inviteEmail.value.trim() || isAddingMember.value) return;
  isAddingMember.value = true;
  feedback.value = null;
  errorMessage.value = null;
  try {
    const added = await addWorkspaceMember(id, inviteEmail.value.trim());
    members.value = [...members.value, added];
    inviteEmail.value = '';
    feedback.value = '成员已添加，初始角色为只读成员。';
  } catch (cause) {
    errorMessage.value = cause instanceof ApiError ? cause.message : '添加成员失败。';
  } finally {
    isAddingMember.value = false;
  }
}

async function handleRoleChange(member: WorkspaceMemberSummary, nextRole: string) {
  const id = currentWorkspace.value?.id;
  if (!id || !canManageMembers.value) return;
  updatingMemberId.value = member.id;
  feedback.value = null;
  errorMessage.value = null;
  try {
    const updated = await updateWorkspaceMember(id, member.id, nextRole as WorkspaceMemberRole);
    members.value = members.value.map((entry) => (entry.id === member.id ? updated : entry));
    feedback.value = '成员角色已更新。';
  } catch (cause) {
    errorMessage.value = cause instanceof ApiError ? cause.message : '更新成员角色失败。';
  } finally {
    updatingMemberId.value = null;
  }
}

async function handleRemoveMember(member: WorkspaceMemberSummary) {
  const id = currentWorkspace.value?.id;
  if (!id || !canManageMembers.value) return;
  const ok = await confirm({
    title: '移除空间成员',
    message: `确定从工作空间移除 ${member.displayName || member.email} 吗？`,
    type: 'danger',
    confirmText: '确认移除',
    cancelText: '取消',
  });
  if (!ok) return;
  feedback.value = null;
  errorMessage.value = null;
  try {
    await removeWorkspaceMember(id, member.id);
    members.value = members.value.filter((entry) => entry.id !== member.id);
    feedback.value = '成员已移除。';
  } catch (cause) {
    errorMessage.value = cause instanceof ApiError ? cause.message : '移除成员失败。';
  }
}

function isLastOwner(member: WorkspaceMemberSummary): boolean {
  return member.role === 'owner' && ownerCount.value <= 1;
}
</script>

<template>
  <Teleport to="body">
    <Transition name="spring-pop">
      <div
        v-if="open"
        class="ws-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="空间设置与成员管理"
        @click.self="close"
      >
        <section class="ws-modal">
          <header class="ws-modal__head">
            <div class="ws-modal__brand">
              <GeometricBadge icon="workspace" tone="blue" size="md" />
              <div>
                <h2>空间设置与成员管理</h2>
                <span v-if="currentWorkspace" class="mono">
                  {{ currentWorkspace.name }} · {{ formatRoleLabel(currentWorkspace.role) }}
                </span>
              </div>
            </div>
            <button
              type="button"
              class="ws-modal__close"
              aria-label="关闭空间管理弹窗"
              @click="close"
            >
              <AppIcon name="x" :size="16" />
            </button>
          </header>

          <div class="ws-modal__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              class="ws-tab"
              :class="{ 'ws-tab--active': activeTab === 'workspace' }"
              :aria-selected="activeTab === 'workspace'"
              @click="activeTab = 'workspace'"
            >
              <AppIcon name="workspace" :size="14" />
              <span>空间设置</span>
            </button>
            <button
              type="button"
              role="tab"
              class="ws-tab"
              :class="{ 'ws-tab--active': activeTab === 'members' }"
              :aria-selected="activeTab === 'members'"
              @click="activeTab = 'members'"
            >
              <AppIcon name="members" :size="14" />
              <span>成员与角色</span>
            </button>
          </div>

          <p v-if="errorMessage" class="ws-alert ws-alert--err" role="alert">{{ errorMessage }}</p>
          <p v-if="feedback" class="ws-alert ws-alert--ok" role="status">{{ feedback }}</p>

          <!-- Tab 1：空间设置 -->
          <div v-if="activeTab === 'workspace'" class="ws-modal__body">
            <form v-if="currentWorkspace" class="ws-section" @submit.prevent="saveWorkspaceName">
              <span class="ws-label">当前工作空间名称</span>
              <div class="ws-inline-row">
                <input
                  v-model="workspaceName"
                  class="ws-input"
                  type="text"
                  minlength="2"
                  maxlength="160"
                  required
                  :readonly="!canManageWorkspace"
                />
                <button
                  v-if="canManageWorkspace"
                  type="submit"
                  class="button button--primary ws-btn"
                  :disabled="isSaving"
                >
                  {{ isSaving ? '保存中…' : '保存名称' }}
                </button>
              </div>
            </form>

            <div v-if="currentWorkspace" class="ws-section">
              <span class="ws-label">唯一标识（Slug）</span>
              <div class="ws-inline-row">
                <input :value="currentWorkspace.slug" class="ws-input mono" type="text" readonly />
                <button type="button" class="button button--secondary ws-btn" @click="copySlug">
                  <AppIcon :name="copiedSlug ? 'check' : 'copy'" :size="14" />
                  <span>{{ copiedSlug ? '已复制' : '复制' }}</span>
                </button>
              </div>
            </div>

            <form class="ws-section ws-section--divider" @submit.prevent="handleCreateWorkspace">
              <span class="ws-label">创建并切换新工作空间</span>
              <div class="ws-inline-row">
                <input
                  ref="createInputRef"
                  v-model="newWorkspaceName"
                  class="ws-input"
                  type="text"
                  minlength="2"
                  maxlength="160"
                  required
                  placeholder="输入新工作空间名称…"
                />
                <button type="submit" class="button button--primary ws-btn" :disabled="isCreating">
                  <AppIcon name="plus" :size="14" />
                  <span>{{ isCreating ? '创建中…' : '创建并切换' }}</span>
                </button>
              </div>
            </form>
          </div>

          <!-- Tab 2：成员与角色 -->
          <div v-else class="ws-modal__body">
            <form v-if="canManageMembers" class="ws-section" @submit.prevent="handleAddMember">
              <span class="ws-label">邀请成员加入当前空间</span>
              <div class="ws-inline-row">
                <input
                  v-model="inviteEmail"
                  class="ws-input"
                  type="email"
                  maxlength="320"
                  required
                  placeholder="name@company.com"
                />
                <button
                  type="submit"
                  class="button button--primary ws-btn"
                  :disabled="isAddingMember"
                >
                  <AppIcon name="plus" :size="14" />
                  <span>{{ isAddingMember ? '添加中…' : '添加只读成员' }}</span>
                </button>
              </div>
            </form>

            <p v-if="membersLoading" class="ws-muted">正在加载成员列表…</p>
            <div v-else class="ws-member-list">
              <article v-for="member in members" :key="member.id" class="ws-member-row">
                <div class="ws-member-id">
                  <span class="ws-member-avatar">{{
                    (member.displayName || member.email || 'M').slice(0, 1).toUpperCase()
                  }}</span>
                  <div class="ws-member-copy">
                    <strong>{{ member.displayName || '未设置名称' }}</strong>
                    <span class="mono">{{ member.email }}</span>
                  </div>
                </div>
                <div class="ws-member-actions">
                  <span v-if="isLastOwner(member)" class="ws-locked-badge">
                    <AppIcon name="lock" :size="12" />
                    <span>最后一位所有者</span>
                  </span>
                  <template v-else-if="canManageMembers">
                    <div class="ws-role-select">
                      <TactileSelect
                        :model-value="member.role"
                        :options="roleOptions"
                        size="sm"
                        variant="surface"
                        :disabled="updatingMemberId === member.id"
                        :aria-label="`调整 ${member.email} 角色`"
                        @update:model-value="handleRoleChange(member, $event)"
                      />
                    </div>
                    <button
                      type="button"
                      class="ws-remove-btn"
                      aria-label="移除成员"
                      @click="handleRemoveMember(member)"
                    >
                      <AppIcon name="trash" :size="14" />
                    </button>
                  </template>
                  <span v-else class="ws-locked-badge">{{ formatRoleLabel(member.role) }}</span>
                </div>
              </article>
            </div>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.ws-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24, 24, 27, 0.32);
  backdrop-filter: blur(6px);
}

.ws-modal {
  position: relative;
  isolation: isolate;
  width: min(620px, 100%);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px 28px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-panel);
  background: var(--paper-sheet-bg, #faf8f3);
  filter: var(--paper-drop-lg);
  overflow-y: auto;
}

.ws-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ws-modal__brand {
  display: flex;
  align-items: center;
  gap: 12px;

  h2 {
    margin: 0;
    font-size: 16.5px;
    font-weight: 700;
    color: var(--af-color-text);
  }

  span {
    font-size: 11.5px;
    color: var(--af-color-text-subtle);
  }
}

.ws-modal__close {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--af-color-text-muted);
  cursor: pointer;

  &:hover {
    background: var(--af-color-surface-muted);
    color: var(--af-color-text);
  }
}

.ws-modal__tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--af-color-border);
  border-radius: 13px;
  background: var(--af-color-canvas);
  width: fit-content;
}

.ws-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.ws-tab--active {
  background: #18181b;
  color: #ffffff;
}

.ws-alert {
  margin: 0;
  padding: 10px 14px;
  border-radius: 12px;
  font-size: 12.5px;
  font-weight: 500;
}

.ws-alert--err {
  background: var(--af-color-danger-soft);
  color: var(--af-color-danger-border);
}

.ws-alert--ok {
  background: var(--af-color-success-soft);
  color: var(--af-color-success-border);
}

.ws-modal__body {
  display: grid;
  gap: 16px;
}

.ws-section {
  display: grid;
  gap: 8px;
}

.ws-section--divider {
  padding-top: 14px;
  border-top: 1px solid var(--af-color-border);
}

.ws-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--af-color-text-muted);
}

.ws-inline-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ws-input {
  flex: 1;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #e4e4e7;
  border-radius: 12px;
  background: #fafaf9;
  color: var(--af-color-text);
  font-size: 13.5px;

  &:focus {
    outline: none;
    background: #ffffff;
    border-color: #3b82f6;
    box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1);
  }
}

.ws-btn {
  height: 40px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 12px;
  flex-shrink: 0;
}

.ws-muted {
  margin: 0;
  font-size: 12.5px;
  color: var(--af-color-text-muted);
}

.ws-member-list {
  display: grid;
  gap: 8px;
}

.ws-member-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--af-color-border);
  border-radius: 14px;
  background: #faf9f6;
}

.ws-member-id {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.ws-member-avatar {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  flex-shrink: 0;
}

.ws-member-copy {
  display: grid;
  min-width: 0;

  strong {
    font-size: 13px;
    color: var(--af-color-text);
  }

  span {
    font-size: 11px;
    color: var(--af-color-text-subtle);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.ws-member-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ws-role-select {
  width: 116px;
}

.ws-locked-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 8px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11.5px;
  font-weight: 600;
}

.ws-remove-btn {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--af-color-text-subtle);
  cursor: pointer;

  &:hover {
    background: #fff1f2;
    color: #e11d48;
  }
}
</style>
