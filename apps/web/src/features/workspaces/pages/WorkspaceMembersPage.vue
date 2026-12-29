<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { hasWorkspacePermission } from '@agentflow/shared-types';
import type { WorkspaceMemberRole, WorkspaceMemberSummary } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import {
  addWorkspaceMember,
  listWorkspaceMembers,
  removeWorkspaceMember,
  updateWorkspaceMember,
} from '@/api/workspaces';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useWorkspaceStore } from '@/stores/workspaces';

const workspaceStore = useWorkspaceStore();
const { confirm } = useConfirm();
const workspace = computed(() => workspaceStore.currentWorkspace);
const members = ref<WorkspaceMemberSummary[]>([]);
const email = ref('');
const isLoading = ref(false);
const isAdding = ref(false);
const updatingMemberId = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
const message = ref<string | null>(null);
const canManage = computed(() => {
  const role = workspace.value?.role as WorkspaceMemberRole | undefined;
  return role ? hasWorkspacePermission(role, 'members:manage') : false;
});
const ownerCount = computed(() => members.value.filter((member) => member.role === 'owner').length);

function memberInitial(member: WorkspaceMemberSummary): string {
  const source = member.displayName || member.email || 'M';
  return source.trim().slice(0, 1).toUpperCase();
}

watch(
  () => workspace.value?.id,
  () => void loadMembers(),
  { immediate: true },
);

async function loadMembers(): Promise<void> {
  if (!workspace.value) {
    members.value = [];
    return;
  }
  isLoading.value = true;
  errorMessage.value = null;
  try {
    members.value = await listWorkspaceMembers(workspace.value.id);
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '无法加载成员列表。';
  } finally {
    isLoading.value = false;
  }
}

async function addMember(): Promise<void> {
  if (!workspace.value || !canManage.value) return;
  isAdding.value = true;
  errorMessage.value = null;
  message.value = null;
  try {
    const member = await addWorkspaceMember(workspace.value.id, email.value.trim());
    members.value = [...members.value, member];
    email.value = '';
    message.value = '成员已添加，初始角色为只读成员。';
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '添加成员失败，请重试。';
  } finally {
    isAdding.value = false;
  }
}

const roleOptions: readonly TactileSelectOption[] = [
  { value: 'owner', label: '所有者' },
  { value: 'editor', label: '编辑者' },
  { value: 'viewer', label: '只读成员' },
];

async function changeRole(member: WorkspaceMemberSummary, nextRole: string): Promise<void> {
  if (!workspace.value || !canManage.value) return;
  const role = nextRole as WorkspaceMemberRole;
  updatingMemberId.value = member.id;
  errorMessage.value = null;
  message.value = null;
  try {
    const updated = await updateWorkspaceMember(workspace.value.id, member.id, role);
    members.value = members.value.map((entry) => (entry.id === member.id ? updated : entry));
    message.value = '成员角色已更新。';
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '角色更新失败，请重试。';
  } finally {
    updatingMemberId.value = null;
  }
}

async function removeMember(member: WorkspaceMemberSummary): Promise<void> {
  if (!workspace.value || !canManage.value) return;
  const ok = await confirm({
    title: '移除空间成员',
    message: `确定从工作空间移除 ${member.displayName || member.email} 吗？`,
    type: 'danger',
    confirmText: '确认移除',
    cancelText: '取消',
  });
  if (!ok) return;
  errorMessage.value = null;
  message.value = null;
  try {
    await removeWorkspaceMember(workspace.value.id, member.id);
    members.value = members.value.filter((entry) => entry.id !== member.id);
    message.value = '成员已移除。';
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '移除成员失败，请重试。';
  }
}

function isLastOwner(member: WorkspaceMemberSummary): boolean {
  return member.role === 'owner' && ownerCount.value <= 1;
}
</script>

<template>
  <div class="workspace-members-page">
    <nav class="space-switcher" aria-label="空间与成员切换">
      <RouterLink to="/settings/workspace" class="space-switcher__tab">
        <AppIcon name="workspace" :size="15" />
        <span>工作空间设置</span>
      </RouterLink>
      <RouterLink
        to="/settings/members"
        class="space-switcher__tab space-switcher__tab--active"
        aria-current="page"
      >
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

    <SectionCard v-if="canManage" title="添加成员">
      <form class="member-add-form" @submit.prevent="addMember">
        <label class="member-email-field">
          <span>用户邮箱</span>
          <input
            v-model="email"
            type="email"
            maxlength="320"
            required
            placeholder="name@company.com"
          />
        </label>
        <button class="button button--primary" type="submit" :disabled="isAdding">
          <AppIcon name="plus" :size="14" />
          <span>{{ isAdding ? '正在添加…' : '添加只读成员' }}</span>
        </button>
      </form>
    </SectionCard>

    <SectionCard :title="workspace ? `工作空间成员（${members.length}）` : '工作空间成员'">
      <LoadingState v-if="isLoading" message="正在加载成员…" />
      <ErrorState
        v-else-if="errorMessage && members.length === 0"
        title="成员列表加载失败"
        description="请检查连接后重新加载。"
        action-label="重试"
        @action="loadMembers"
      />
      <div v-else-if="members.length" class="member-card-list" role="list">
        <article v-for="member in members" :key="member.id" class="member-row-card" role="listitem">
          <div class="member-identity">
            <span class="member-avatar" :class="`member-avatar--${member.role}`">
              {{ memberInitial(member) }}
            </span>
            <div class="member-identity__copy">
              <strong>{{ member.displayName || '未设置名称' }}</strong>
              <span class="mono">{{ member.email }}</span>
            </div>
          </div>

          <div class="member-row-card__meta">
            <span class="member-joined mono">
              加入于 {{ new Date(member.createdAt).toLocaleDateString('zh-CN') }}
            </span>

            <div v-if="canManage" class="member-role-control">
              <TactileSelect
                :model-value="member.role"
                :options="roleOptions"
                :disabled="updatingMemberId === member.id || isLastOwner(member)"
                size="sm"
                :aria-label="`${member.email} 的工作空间角色`"
                @update:model-value="changeRole(member, $event)"
              />
            </div>
            <span v-else class="role-badge mono">{{ member.role.toUpperCase() }}</span>

            <div v-if="canManage" class="member-actions">
              <span v-if="isLastOwner(member)" class="owner-protected-lock">
                <AppIcon name="lock" :size="13" />
                <span>最后一位所有者</span>
              </span>
              <button
                v-else
                class="button button--danger member-remove-btn"
                type="button"
                @click="removeMember(member)"
              >
                移除
              </button>
            </div>
          </div>
        </article>
      </div>
      <p v-else class="workspace-readonly-note">当前工作空间没有成员记录。</p>
    </SectionCard>
  </div>
</template>

<style scoped lang="scss">
.workspace-members-page {
  display: grid;
  gap: 20px;
}

.member-add-form {
  display: flex;
  align-items: end;
  gap: 12px;
}

.member-email-field {
  display: grid;
  width: min(100%, 480px);
  gap: 7px;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
  font-weight: var(--af-font-weight-semibold);
}

.member-email-field input,
.member-table select {
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--af-color-border-strong);
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface);
  color: var(--af-color-text);
  font-size: 13px;
}

.member-email-field input {
  width: 100%;
}

.member-add-form .button {
  min-height: 40px;
  flex: 0 0 auto;
}

.member-table-wrap {
  width: 100%;
  overflow-x: auto;
}

.member-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  text-align: left;
}

.member-table th {
  padding: 0 12px 12px;
  border-bottom: 1px solid var(--af-color-border);
  color: var(--af-color-text-subtle);
  font-size: 11.5px;
  font-weight: var(--af-font-weight-semibold);
}

.member-table td {
  padding: 14px 12px;
  border-bottom: 1px solid var(--af-color-border);
  color: var(--af-color-text-muted);
  white-space: nowrap;
  vertical-align: middle;
}

.member-table tr:last-child td {
  border-bottom: 0;
}

.member-card-list {
  display: grid;
  gap: 10px;
}

.member-row-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
  padding: 14px 16px;
  border: 1px solid var(--af-color-border);
  border-radius: 16px;
  background: var(--af-color-surface);
  transition:
    transform 200ms var(--af-ease-spring),
    border-color 160ms ease,
    box-shadow 180ms ease;

  &:hover {
    transform: translateY(-1px);
    border-color: #d4d4d8;
    box-shadow: var(--af-shadow-card);
  }
}

.member-row-card__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.member-joined {
  color: var(--af-color-text-subtle);
  font-size: 11.5px;
}

.member-role-select {
  min-width: 122px;
  height: 36px;
  padding: 0 11px;
  border: 1px solid #e4e4e7;
  border-radius: 11px;
  background: rgba(250, 250, 250, 0.85);
  color: var(--af-color-text);
  font-size: 12.5px;
  font-weight: 600;
}

.member-role-select:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.member-role-control {
  min-width: 128px;
}

.owner-protected-lock {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 8px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 12px;
  font-weight: 500;
  user-select: none;
}

.member-identity {
  display: flex;
  align-items: center;
  gap: 12px;

  strong {
    display: block;
    color: var(--af-color-text);
    font-size: 13.5px;
    font-weight: 600;
  }

  span.mono {
    display: block;
    margin-top: 2px;
    color: var(--af-color-text-subtle);
    font-size: 11.5px;
  }
}

.member-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 700;
  flex-shrink: 0;
}

.member-avatar--owner {
  background: var(--af-color-violet-soft);
  border: 1px solid var(--af-color-violet-soft-border);
  color: var(--af-color-violet-hover);
}

.member-avatar--editor {
  background: var(--af-color-primary-soft);
  border: 1px solid var(--af-color-primary-soft-border);
  color: var(--af-color-primary-hover);
}

.member-avatar--viewer {
  background: var(--af-color-surface-muted);
  border: 1px solid var(--af-color-border);
  color: var(--af-color-text-muted);
}

.member-table select {
  min-width: 126px;
  height: 34px;
  font-size: 12.5px;
  font-weight: 600;
}

.member-table select:disabled {
  opacity: 0.68;
}

.member-actions {
  text-align: right;
}

.member-remove-btn {
  min-height: 30px;
  padding: 0 11px;
  font-size: 12px;
}

.role-badge {
  display: inline-flex;
  padding: 4px 10px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-surface-muted);
  border: 1px solid var(--af-color-border);
  color: var(--af-color-text-secondary);
  font-size: 11px;
  font-weight: 700;
}

.owner-protected {
  display: inline-flex;
  padding: 4px 10px;
  border-radius: var(--af-radius-pill);
  background: var(--af-color-violet-soft);
  color: var(--af-color-violet-hover);
  font-size: 11px;
  font-weight: 600;
}

.role-help,
.workspace-readonly-note {
  margin: 0;
  color: var(--af-color-text-muted);
  font-size: 12px;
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

@media (max-width: 620px) {
  .member-add-form {
    align-items: stretch;
    flex-direction: column;
  }

  .member-email-field {
    width: 100%;
  }
}
</style>
