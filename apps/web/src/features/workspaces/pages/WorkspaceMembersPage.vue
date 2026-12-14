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
import PageHeader from '@/components/common/PageHeader.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const workspaceStore = useWorkspaceStore();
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

async function changeRole(member: WorkspaceMemberSummary, event: Event): Promise<void> {
  if (!workspace.value || !canManage.value) return;
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  const role = target.value as WorkspaceMemberRole;
  updatingMemberId.value = member.id;
  errorMessage.value = null;
  message.value = null;
  try {
    const updated = await updateWorkspaceMember(workspace.value.id, member.id, role);
    members.value = members.value.map((entry) => (entry.id === member.id ? updated : entry));
    message.value = '成员角色已更新。';
  } catch (error) {
    target.value = member.role;
    errorMessage.value = error instanceof ApiError ? error.message : '角色更新失败，请重试。';
  } finally {
    updatingMemberId.value = null;
  }
}

async function removeMember(member: WorkspaceMemberSummary): Promise<void> {
  if (!workspace.value || !canManage.value) return;
  if (!window.confirm(`确定从工作空间移除 ${member.displayName || member.email} 吗？`)) return;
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
    <PageHeader
      title="成员管理"
      :description="
        workspace ? `管理「${workspace.name}」中的成员与角色。` : '切换或创建工作空间后管理成员。'
      "
    />

    <p v-if="errorMessage" class="workspace-feedback workspace-feedback--error" role="alert">
      {{ errorMessage }}
    </p>
    <p v-if="message" class="workspace-feedback workspace-feedback--success" role="status">
      {{ message }}
    </p>

    <SectionCard
      v-if="canManage"
      title="添加已有用户"
      description="填写已注册用户的邮箱。邮件邀请将在后续阶段提供。"
    >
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
          {{ isAdding ? '正在添加…' : '添加只读成员' }}
        </button>
      </form>
    </SectionCard>

    <SectionCard
      title="工作空间成员"
      :description="
        workspace ? `${members.length} 位成员 · 后端按角色校验每次操作` : '当前没有选中的工作空间'
      "
    >
      <LoadingState v-if="isLoading" label="正在加载成员…" />
      <ErrorState
        v-else-if="errorMessage && members.length === 0"
        title="成员列表加载失败"
        description="请检查连接后重新加载。"
        action-label="重试"
        @action="loadMembers"
      />
      <div v-else-if="members.length" class="member-table-wrap">
        <table class="member-table">
          <thead>
            <tr>
              <th scope="col">成员</th>
              <th scope="col">角色</th>
              <th scope="col">加入时间</th>
              <th v-if="canManage" scope="col"><span class="visually-hidden">操作</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="member in members" :key="member.id">
              <td>
                <strong>{{ member.displayName || '未设置名称' }}</strong>
                <span>{{ member.email }}</span>
              </td>
              <td>
                <select
                  v-if="canManage"
                  :value="member.role"
                  :disabled="updatingMemberId === member.id || isLastOwner(member)"
                  :aria-label="`${member.email} 的工作空间角色`"
                  @change="changeRole(member, $event)"
                >
                  <option value="owner">所有者</option>
                  <option value="editor">编辑者</option>
                  <option value="viewer">只读成员</option>
                </select>
                <span v-else class="role-badge">{{ member.role.toUpperCase() }}</span>
              </td>
              <td>{{ new Date(member.createdAt).toLocaleDateString('zh-CN') }}</td>
              <td v-if="canManage" class="member-actions">
                <span v-if="isLastOwner(member)" class="owner-protected">最后一位所有者</span>
                <button
                  v-else
                  class="text-button text-button--danger"
                  type="button"
                  @click="removeMember(member)"
                >
                  移除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="workspace-readonly-note">当前工作空间没有成员记录。</p>
    </SectionCard>

    <p class="role-help">
      所有者可管理设置和成员；编辑者可创建和修改业务内容；只读成员仅可查看。角色判断以服务端授权结果为准。
    </p>
  </div>
</template>

<style scoped lang="scss">
.workspace-members-page {
  display: grid;
  gap: 18px;
}

.member-add-form {
  display: flex;
  align-items: end;
  gap: 12px;
}

.member-email-field {
  display: grid;
  width: min(100%, 520px);
  gap: 6px;
  color: var(--af-color-text-muted);
  font-size: 12px;
  font-weight: var(--af-font-weight-medium);
}

.member-email-field input,
.member-table select {
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--af-color-border-strong);
  border-radius: var(--af-radius-sm);
  background: var(--af-color-surface);
  color: var(--af-color-text);
  font-size: 12px;
}

.member-email-field input {
  width: 100%;
}

.member-add-form .button {
  min-height: 38px;
  flex: 0 0 auto;
}

.member-table-wrap {
  width: 100%;
  overflow-x: auto;
}

.member-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  text-align: left;
}

.member-table th {
  padding: 0 12px 11px;
  border-bottom: 1px solid var(--af-color-border);
  color: var(--af-color-text-subtle);
  font-size: 10px;
  font-weight: var(--af-font-weight-medium);
}

.member-table td {
  padding: 12px;
  border-bottom: 1px solid var(--af-color-border);
  color: var(--af-color-text-muted);
  white-space: nowrap;
}

.member-table tr:last-child td {
  border-bottom: 0;
}

.member-table td:first-child {
  min-width: 210px;
  white-space: normal;
}

.member-table td:first-child strong,
.member-table td:first-child span {
  display: block;
}

.member-table td:first-child strong {
  color: var(--af-color-text);
  font-size: 12px;
  font-weight: var(--af-font-weight-medium);
}

.member-table td:first-child span {
  margin-top: 2px;
  font-size: 10px;
}

.member-table select {
  min-width: 112px;
  height: 32px;
}

.member-table select:disabled {
  opacity: 0.72;
}

.member-actions {
  text-align: right;
}

.role-badge {
  display: inline-block;
  padding: 4px 7px;
  border-radius: 4px;
  background: var(--af-color-surface-muted);
  color: var(--af-color-text-muted);
  font-size: 10px;
}

.owner-protected {
  color: var(--af-color-text-subtle);
  font-size: 10px;
}

.text-button--danger {
  color: var(--af-color-danger);
}

.role-help,
.workspace-readonly-note {
  margin: 0;
  color: var(--af-color-text-muted);
  font-size: 11px;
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
