<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type {
  WorkspaceInviteSummary,
  WorkspaceMemberRole,
  WorkspaceMemberSummary,
} from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import { updateProfile } from '@/api/auth';
import {
  leaveWorkspace,
  listWorkspaceInvites,
  listWorkspaceMembers,
  removeWorkspaceMember,
  revokeWorkspaceInvite,
  softDeleteWorkspace,
  transferWorkspaceOwnership,
  updateWorkspace,
  updateWorkspaceMember,
} from '@/api/workspaces';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';
import TactileSwitch from '@/components/ui/TactileSwitch.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import { useWorkspaceStore } from '@/stores/workspaces';
import ChangePasswordModal from './ChangePasswordModal.vue';
import InviteMemberModal from './InviteMemberModal.vue';
import WalletCardStack from './WalletCardStack.vue';
import type { SettingsCardKey } from './WalletCardStack.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const workspaces = useWorkspaceStore();
const prefs = usePreferencesStore();
const { confirm } = useConfirm();

const stackRef = ref<InstanceType<typeof WalletCardStack> | null>(null);
const avatarFileInputRef = ref<HTMLInputElement | null>(null);
const profileBioRef = ref<HTMLTextAreaElement | null>(null);
const workspaceDescRef = ref<HTMLTextAreaElement | null>(null);

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

function resizeVisibleTextareas() {
  void nextTick(() => {
    autoResizeTextarea(profileBioRef.value);
    autoResizeTextarea(workspaceDescRef.value);
  });
}

function normalizeCard(value: unknown): SettingsCardKey {
  if (value === 'space' || value === 'preferences' || value === 'profile') return value;
  return 'profile';
}

const activeCard = ref<SettingsCardKey>(normalizeCard(route.query.card));
watch(
  () => route.query.card,
  (val) => {
    activeCard.value = normalizeCard(val);
  },
);

function selectCard(card: SettingsCardKey) {
  activeCard.value = card;
  if (route.query.card !== card) {
    void router.replace({ path: '/settings', query: { card } });
  }
}

/* ---------- Toast ---------- */
const toastMessage = ref<string | null>(null);
let toastTimer: number | undefined;
function showToast(message: string) {
  toastMessage.value = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMessage.value = null;
  }, 2600);
}

/* ---------- Role labels ---------- */
const ROLE_LABELS: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  editor: '编辑者',
  viewer: '查看者',
};
function roleLabel(role: string | undefined): string {
  if (!role) return '成员';
  return ROLE_LABELS[role.toLowerCase()] ?? '成员';
}

const AVATAR_COLORS = [
  '#e0e7ff',
  '#dcfce7',
  '#fef3c7',
  '#ede9fe',
  '#ffe4e6',
  '#e0f2fe',
  '#f4f4f5',
] as const;

/* ---------- Profile State ---------- */
const profileName = ref('');
const profileBio = ref('');
const profileAvatarUrl = ref<string | null>(null);
const profileAvatarColor = ref<string>(AVATAR_COLORS[0]);
const profileError = ref<string | null>(null);
const profileSaving = ref(false);

function syncProfileFromStore() {
  profileName.value = auth.user?.displayName ?? '';
  profileBio.value = auth.user?.bio ?? '';
  profileAvatarUrl.value = auth.user?.avatarUrl ?? null;
  profileAvatarColor.value = auth.user?.avatarColor || AVATAR_COLORS[0];
  profileError.value = null;
  resizeVisibleTextareas();
}

watch(() => auth.user, syncProfileFromStore, { immediate: true });

const profileDirty = computed(() => {
  const user = auth.user;
  if (!user) return false;
  return (
    profileName.value !== (user.displayName ?? '') ||
    profileBio.value !== (user.bio ?? '') ||
    profileAvatarUrl.value !== (user.avatarUrl ?? null) ||
    profileAvatarColor.value !== (user.avatarColor || AVATAR_COLORS[0])
  );
});

function triggerAvatarUpload() {
  avatarFileInputRef.value?.click();
}

function handleAvatarFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    profileError.value = '仅支持 PNG、JPG、WebP 或 GIF 图片格式。';
    return;
  }
  if (file.size > 512 * 1024) {
    profileError.value = '图片大小不能超过 512KB。';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      profileAvatarUrl.value = reader.result;
      profileError.value = null;
    }
  };
  reader.readAsDataURL(file);
}

function pickAvatarColor(color: string) {
  profileAvatarColor.value = color;
  profileAvatarUrl.value = null;
  profileError.value = null;
}

async function saveProfile() {
  const trimmedName = profileName.value.trim();
  if (!trimmedName) {
    profileError.value = '显示名称不能为空。';
    return;
  }
  if (profileBio.value.length > 200) {
    profileError.value = '个人简介不能超过 200 字。';
    return;
  }
  profileSaving.value = true;
  profileError.value = null;
  try {
    const updated = await updateProfile({
      displayName: trimmedName,
      bio: profileBio.value.trim() || null,
      avatarUrl: profileAvatarUrl.value,
      avatarColor: profileAvatarColor.value,
    });
    auth.updateUser(updated);
    // Sync current user inside loaded member list immediately.
    members.value = members.value.map((m) =>
      m.userId === updated.id
        ? {
            ...m,
            displayName: updated.displayName,
            bio: updated.bio ?? null,
            avatarUrl: updated.avatarUrl ?? null,
            avatarColor: updated.avatarColor ?? null,
          }
        : m,
    );
    showToast('个人资料已保存');
  } catch (err) {
    profileError.value = err instanceof ApiError ? err.message : '保存失败，请重试。';
  } finally {
    profileSaving.value = false;
  }
}

/* ---------- Workspace State ---------- */
const currentWorkspace = computed(() => workspaces.currentWorkspace);
const isOwner = computed(() => currentWorkspace.value?.role === 'owner');
const workspaceName = ref('');
const workspaceDesc = ref('');
const workspaceError = ref<string | null>(null);
const workspaceDescFocused = ref(false);
const workspaceSaving = ref(false);

const members = ref<WorkspaceMemberSummary[]>([]);
const invites = ref<WorkspaceInviteSummary[]>([]);
const recentInviteLinks = ref<Record<string, string>>({});
const memberSearch = ref('');
const showMemberSearch = computed(
  () => members.value.length > 5 || memberSearch.value.trim().length > 0,
);
const showWorkspaceDescCount = computed(
  () => workspaceDescFocused.value || workspaceDesc.value.length > 0,
);
const membersLoading = ref(false);
const inviteModalOpen = ref(false);
const updatingMemberId = ref<string | null>(null);

const memberRoleOptions: readonly TactileSelectOption[] = [
  { value: 'owner', label: '所有者' },
  { value: 'editor', label: '编辑者' },
  { value: 'viewer', label: '查看者' },
];

const ownerCount = computed(() => members.value.filter((m) => m.role === 'owner').length);

const currentUserMember = computed(
  () => members.value.find((m) => m.userId === auth.user?.id) ?? null,
);

const canLeaveWorkspace = computed(() => {
  if (!currentWorkspace.value) return false;
  if (currentWorkspace.value.role !== 'owner') return true;
  return ownerCount.value > 1;
});

const workspaceDirty = computed(() => {
  const ws = currentWorkspace.value;
  if (!ws) return false;
  return workspaceName.value !== ws.name || workspaceDesc.value !== (ws.description ?? '');
});

const filteredMembers = computed(() => {
  const keyword = memberSearch.value.trim().toLowerCase();
  if (!keyword) return members.value;
  return members.value.filter(
    (m) =>
      (m.displayName ?? '').toLowerCase().includes(keyword) ||
      m.email.toLowerCase().includes(keyword),
  );
});

function syncWorkspaceForm() {
  workspaceName.value = currentWorkspace.value?.name ?? '';
  workspaceDesc.value = currentWorkspace.value?.description ?? '';
  workspaceError.value = null;
  resizeVisibleTextareas();
}

async function loadSpaceData() {
  const ws = currentWorkspace.value;
  if (!ws) {
    members.value = [];
    invites.value = [];
    return;
  }
  membersLoading.value = true;
  try {
    const memberList = await listWorkspaceMembers(ws.id);
    if (currentWorkspace.value?.id !== ws.id) return;
    members.value = memberList;
    if (ws.role === 'owner') {
      invites.value = await listWorkspaceInvites(ws.id);
    } else {
      invites.value = [];
    }
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '加载成员信息失败');
  } finally {
    if (currentWorkspace.value?.id === ws.id) {
      membersLoading.value = false;
    }
  }
}

watch(
  () => currentWorkspace.value?.id,
  () => {
    syncWorkspaceForm();
    void loadSpaceData();
  },
  { immediate: true },
);

async function saveWorkspaceInfo() {
  const ws = currentWorkspace.value;
  if (!ws || !isOwner.value) return;
  const trimmedName = workspaceName.value.trim();
  if (trimmedName.length < 2) {
    workspaceError.value = '空间名称至少需要 2 个字符。';
    return;
  }
  workspaceSaving.value = true;
  workspaceError.value = null;
  try {
    const updated = await updateWorkspace(ws.id, {
      name: trimmedName,
      description: workspaceDesc.value.trim() || null,
    });
    workspaces.updateLocal({ ...updated, role: ws.role });
    showToast('空间信息已保存');
  } catch (err) {
    workspaceError.value = err instanceof ApiError ? err.message : '保存空间信息失败。';
  } finally {
    workspaceSaving.value = false;
  }
}

async function copyText(text: string, label: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制${label}`);
  } catch {
    showToast('浏览器未授权剪贴板复制');
  }
}

function isLastOwner(member: WorkspaceMemberSummary): boolean {
  return member.role === 'owner' && ownerCount.value <= 1;
}

async function handleMemberRoleChange(member: WorkspaceMemberSummary, nextRole: string) {
  const ws = currentWorkspace.value;
  if (!ws || !isOwner.value) return;
  updatingMemberId.value = member.id;
  try {
    const updated = await updateWorkspaceMember(ws.id, member.id, nextRole as WorkspaceMemberRole);
    members.value = members.value.map((m) => (m.id === member.id ? updated : m));
    showToast('成员角色已更新');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '更新角色失败');
  } finally {
    updatingMemberId.value = null;
  }
}

async function handleTransferOwnership(member: WorkspaceMemberSummary) {
  const ws = currentWorkspace.value;
  if (!ws || !isOwner.value) return;
  const ok = await confirm({
    title: '转让所有权',
    message: `确定将「${ws.name}」的所有权转让给 ${member.displayName || member.email} 吗？转让后你的角色将变更为编辑者。`,
    type: 'warning',
    confirmText: '确认转让',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    const nextMembers = await transferWorkspaceOwnership(ws.id, member.id);
    members.value = nextMembers;
    workspaces.updateLocal({ id: ws.id, role: 'editor' });
    invites.value = [];
    showToast('所有权已转让');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '转让失败');
  }
}

async function handleRemoveMember(member: WorkspaceMemberSummary) {
  const ws = currentWorkspace.value;
  if (!ws || !isOwner.value) return;
  const ok = await confirm({
    title: '移除成员',
    message: `确定从当前空间移除 ${member.displayName || member.email} 吗？`,
    type: 'danger',
    confirmText: '确认移除',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    await removeWorkspaceMember(ws.id, member.id);
    members.value = members.value.filter((m) => m.id !== member.id);
    showToast('成员已移除');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '移除成员失败');
  }
}

function handleCreatedInvite(invite: WorkspaceInviteSummary) {
  invites.value = [invite, ...invites.value];
  if (invite.token && typeof window !== 'undefined') {
    recentInviteLinks.value = {
      ...recentInviteLinks.value,
      [invite.id]: `${window.location.origin}/invite/${invite.token}`,
    };
  }
}

async function handleRevokeInvite(invite: WorkspaceInviteSummary) {
  const ws = currentWorkspace.value;
  if (!ws || !isOwner.value) return;
  const ok = await confirm({
    title: '撤销邀请链接',
    message: `确定撤销尾号为 ${invite.tokenPreview} 的邀请链接吗？撤销后将无法继续加入。`,
    type: 'danger',
    confirmText: '确认撤销',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    await revokeWorkspaceInvite(ws.id, invite.id);
    invites.value = invites.value.filter((i) => i.id !== invite.id);
    showToast('邀请链接已撤销');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '撤销失败');
  }
}

async function handleLeaveWorkspace() {
  const ws = currentWorkspace.value;
  if (!ws) return;
  const ok = await confirm({
    title: '退出工作空间',
    message: `确定退出「${ws.name}」吗？退出后需要重新受邀才能访问。`,
    type: 'danger',
    confirmText: '确认退出',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    await leaveWorkspace(ws.id);
    const next = workspaces.removeLocal(ws.id);
    showToast(next ? `已退出，已切换至「${next.name}」` : '已退出工作空间');
    if (!next) await router.push('/');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '退出失败');
  }
}

async function handleDeleteWorkspace() {
  const ws = currentWorkspace.value;
  if (!ws || !isOwner.value) return;
  const ok = await confirm({
    title: '删除工作空间',
    message: `确定删除「${ws.name}」吗？该空间将被软删除并对成员不可见。`,
    type: 'danger',
    confirmText: '确认删除',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    await softDeleteWorkspace(ws.id);
    const next = workspaces.removeLocal(ws.id);
    showToast(next ? `已删除，已切换至「${next.name}」` : '工作空间已删除');
    if (!next) await router.push('/');
  } catch (err) {
    showToast(err instanceof ApiError ? err.message : '删除失败');
  }
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/* ---------- Security Modal ---------- */
const passwordModalOpen = ref(false);

async function handleLogout() {
  const ok = await confirm({
    title: '退出当前登录',
    message: '确定退出当前账号登录吗？',
    type: 'warning',
    confirmText: '退出登录',
    cancelText: '取消',
  });
  if (!ok) return;
  try {
    await auth.logout();
  } catch {
    // Handled on login route.
  }
  await router.replace({ name: 'login' });
}

/* ---------- Keyboard shortcuts (1/2/3 & F) ---------- */
function handleKeydown(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.isContentEditable ||
      target.closest('[role="dialog"]'))
  ) {
    return;
  }
  if (event.key === '1') {
    selectCard('profile');
  } else if (event.key === '2') {
    selectCard('space');
  } else if (event.key === '3') {
    selectCard('preferences');
  } else if (event.key === 'f' || event.key === 'F') {
    stackRef.value?.flipActive();
  }
}

watch(activeCard, () => {
  resizeVisibleTextareas();
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  resizeVisibleTextareas();
});
onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
  if (toastTimer) window.clearTimeout(toastTimer);
});
</script>

<template>
  <section class="settings-page" aria-label="统一设置中心">
    <div class="settings-back-row">
      <span class="torn-btn-wrap">
        <RouterLink to="/" class="back-to-studio-link torn-btn">
          <AppIcon name="arrow-left" :size="15" />
          <span>返回工作室</span>
        </RouterLink>
      </span>
    </div>

    <div class="settings-grid">
      <WalletCardStack
        ref="stackRef"
        :active-card="activeCard"
        :reduced-motion="prefs.reducedMotion"
        :display-name="profileName || auth.user?.displayName || ''"
        :bio="profileBio"
        :email="auth.user?.email ?? ''"
        :avatar-url="profileAvatarUrl"
        :avatar-color="profileAvatarColor"
        :workspace-name="currentWorkspace?.name ?? ''"
        :workspace-description="workspaceDesc"
        :workspace-slug="currentWorkspace?.slug ?? ''"
        :workspace-id="currentWorkspace?.id ?? ''"
        :member-count="members.length"
        :pending-invite-count="invites.length"
        :role-label="roleLabel(currentWorkspace?.role)"
        :paper-style="prefs.paperStyle"
        @select="selectCard"
        @copy="copyText"
      />

      <div class="settings-content">
        <!-- 1. 个人资料 -->
        <section v-if="activeCard === 'profile'" class="settings-section">
          <header class="settings-head">
            <h1>个人资料</h1>
          </header>

          <form novalidate class="settings-form" @submit.prevent="saveProfile">
            <div class="field-row field-row--avatar">
              <span class="s-label">头像</span>
              <div class="avatar-editor">
                <button
                  type="button"
                  class="avatar-preview-btn"
                  title="点击上传头像图片"
                  @click="triggerAvatarUpload"
                  :style="
                    !profileAvatarUrl
                      ? { backgroundColor: profileAvatarColor, color: '#18181b' }
                      : undefined
                  "
                >
                  <img
                    v-if="profileAvatarUrl"
                    :src="profileAvatarUrl"
                    alt="当前头像"
                    class="avatar-preview-img"
                  />
                  <template v-else>{{
                    (profileName || auth.user?.email || 'U').trim().slice(0, 1).toUpperCase()
                  }}</template>
                </button>
                <input
                  ref="avatarFileInputRef"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  class="sr-only"
                  @change="handleAvatarFileChange"
                />
                <div class="avatar-controls">
                  <div class="avatar-btn-row">
                    <button type="button" class="upload-outline-btn" @click="triggerAvatarUpload">
                      上传图片
                    </button>
                    <button
                      v-if="profileAvatarUrl"
                      type="button"
                      class="text-btn text-btn--muted"
                      @click="profileAvatarUrl = null"
                    >
                      移除
                    </button>
                  </div>
                  <div class="swatch-row" aria-label="头像底色">
                    <button
                      v-for="color in AVATAR_COLORS"
                      :key="color"
                      type="button"
                      class="color-swatch"
                      :class="{
                        'color-swatch--active': !profileAvatarUrl && profileAvatarColor === color,
                      }"
                      :style="{ backgroundColor: color }"
                      :aria-label="`选择头像底色 ${color}`"
                      @click="pickAvatarColor(color)"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div class="field-row">
              <label class="s-label" for="profile-display-name">显示名称</label>
              <input
                id="profile-display-name"
                v-model="profileName"
                type="text"
                class="frameless-input"
                maxlength="160"
                placeholder="输入你的显示名称"
              />
            </div>

            <div class="field-row">
              <div class="field-label-line">
                <label class="s-label" for="profile-bio">个人简介</label>
                <span class="char-count">{{ profileBio.length }} / 200</span>
              </div>
              <textarea
                id="profile-bio"
                ref="profileBioRef"
                v-model="profileBio"
                class="frameless-textarea"
                rows="1"
                maxlength="200"
                placeholder="简短介绍你在团队中负责的方向"
                @input="autoResizeTextarea(profileBioRef)"
              />
            </div>

            <p v-if="profileError" class="inline-error" role="alert">{{ profileError }}</p>

            <div class="action-bar">
              <button type="submit" class="charcoal-btn" :disabled="!profileDirty || profileSaving">
                {{ profileSaving ? '保存中…' : '保存修改' }}
              </button>
              <button
                v-if="profileDirty"
                type="button"
                class="text-btn text-btn--muted"
                @click="syncProfileFromStore"
              >
                重置
              </button>
            </div>
          </form>
        </section>

        <!-- 2. 空间设置与成员 -->
        <section v-else-if="activeCard === 'space'" class="settings-section space-section">
          <header class="space-head">
            <div class="space-head__top">
              <div class="settings-head settings-head--inline">
                <h1>工作空间</h1>
                <span v-if="!isOwner" class="readonly-pill">
                  {{ currentWorkspace?.role === 'editor' ? '编辑者权限' : '仅查看' }}
                </span>
              </div>
              <div
                v-if="isOwner"
                class="space-head__actions"
                :class="{ 'space-head__actions--hidden': !workspaceDirty && !workspaceSaving }"
              >
                <button type="button" class="text-btn text-btn--muted" @click="syncWorkspaceForm">
                  重置
                </button>
                <button
                  type="button"
                  class="charcoal-btn charcoal-btn--pill"
                  :disabled="!workspaceDirty || workspaceSaving"
                  @click="saveWorkspaceInfo"
                >
                  {{ workspaceSaving ? '保存中…' : '保存修改' }}
                </button>
              </div>
            </div>
            <div class="space-slug-line">
              <span class="mono space-slug-text">{{ currentWorkspace?.slug || '—' }}</span>
              <button
                type="button"
                class="copy-pill-btn"
                @click="copyText(currentWorkspace?.slug ?? '', '空间 Slug')"
              >
                复制
              </button>
            </div>
          </header>

          <form novalidate class="settings-form" @submit.prevent="saveWorkspaceInfo">
            <div class="field-row">
              <label class="s-label" for="workspace-name-input">空间名称</label>
              <input
                id="workspace-name-input"
                v-model="workspaceName"
                type="text"
                class="frameless-input"
                :readonly="!isOwner"
                maxlength="160"
              />
            </div>

            <div class="field-row">
              <div class="field-label-line">
                <label class="s-label" for="workspace-desc-input">空间简介</label>
                <span
                  class="char-count char-count--fade"
                  :class="{ 'char-count--visible': showWorkspaceDescCount }"
                >
                  {{ workspaceDesc.length }} / 500
                </span>
              </div>
              <textarea
                id="workspace-desc-input"
                ref="workspaceDescRef"
                v-model="workspaceDesc"
                class="frameless-textarea"
                :readonly="!isOwner"
                rows="1"
                maxlength="500"
                placeholder="补充该工作空间的用途"
                @focus="workspaceDescFocused = true"
                @blur="workspaceDescFocused = false"
                @input="autoResizeTextarea(workspaceDescRef)"
              />
            </div>

            <p v-if="workspaceError" class="inline-error" role="alert">{{ workspaceError }}</p>
          </form>

          <!-- 成员花名册 -->
          <div class="sub-block space-block">
            <div class="roster-toolbar">
              <div class="roster-title-group">
                <h2>成员</h2>
                <span class="roster-count">{{ members.length }}</span>
              </div>
              <div class="roster-actions">
                <div v-if="showMemberSearch" class="roster-search">
                  <AppIcon name="search" :size="14" class="roster-search__icon" />
                  <input
                    v-model="memberSearch"
                    type="text"
                    placeholder="搜索成员…"
                    aria-label="搜索空间成员"
                  />
                </div>
                <button
                  v-if="isOwner"
                  type="button"
                  class="charcoal-btn charcoal-btn--sm"
                  @click="inviteModalOpen = true"
                >
                  <AppIcon name="plus" :size="14" />
                  <span>邀请成员</span>
                </button>
              </div>
            </div>

            <p v-if="membersLoading" class="muted-line">正在加载成员…</p>
            <div v-else class="roster-list">
              <div v-for="member in filteredMembers" :key="member.id" class="roster-row">
                <div class="roster-person">
                  <span
                    class="roster-avatar"
                    :style="
                      member.avatarColor && !member.avatarUrl
                        ? { backgroundColor: member.avatarColor, color: '#18181b' }
                        : undefined
                    "
                  >
                    <img
                      v-if="member.avatarUrl"
                      :src="member.avatarUrl"
                      :alt="member.displayName || member.email"
                      class="avatar-preview-img"
                    />
                    <template v-else>{{
                      (member.displayName || member.email || 'M').slice(0, 1).toUpperCase()
                    }}</template>
                  </span>
                  <div class="roster-copy">
                    <strong>
                      {{ member.displayName || '未命名成员' }}
                      <span v-if="member.userId === auth.user?.id" class="self-tag">我</span>
                    </strong>
                    <span class="roster-email">{{ member.email }}</span>
                  </div>
                </div>

                <div class="roster-right">
                  <template v-if="isOwner && !isLastOwner(member)">
                    <div class="role-select-wrap">
                      <TactileSelect
                        :model-value="member.role"
                        :options="memberRoleOptions"
                        size="sm"
                        variant="surface"
                        :disabled="updatingMemberId === member.id"
                        :aria-label="`修改 ${member.email} 角色`"
                        @update:model-value="handleMemberRoleChange(member, $event)"
                      />
                    </div>
                    <button
                      v-if="member.userId !== auth.user?.id"
                      type="button"
                      class="text-btn text-btn--muted"
                      @click="handleTransferOwnership(member)"
                    >
                      转让
                    </button>
                    <button
                      v-if="member.userId !== auth.user?.id"
                      type="button"
                      class="text-btn text-btn--danger"
                      @click="handleRemoveMember(member)"
                    >
                      移除
                    </button>
                  </template>
                  <span v-else class="role-text-pill">{{ roleLabel(member.role) }}</span>
                </div>
              </div>
              <p v-if="filteredMembers.length === 0" class="muted-line">未找到匹配的成员。</p>
            </div>
          </div>

          <!-- 待接受邀请列表 -->
          <div v-if="isOwner && invites.length > 0" class="sub-block space-block">
            <div class="roster-title-group">
              <h2>待接受邀请</h2>
              <span class="roster-count">{{ invites.length }}</span>
            </div>
            <div class="roster-list">
              <div v-for="invite in invites" :key="invite.id" class="roster-row invite-row">
                <div class="roster-person">
                  <span class="invite-icon-slot" aria-hidden="true">
                    <AppIcon name="link" :size="16" />
                  </span>
                  <div class="roster-copy">
                    <div class="invite-title-line">
                      <strong>邀请链接</strong>
                      <span class="invite-token-chip mono">···{{ invite.tokenPreview }}</span>
                      <span class="role-text-pill invite-role-chip">{{
                        roleLabel(invite.role)
                      }}</span>
                    </div>
                    <span class="roster-email">有效期至 {{ formatDate(invite.expiresAt) }}</span>
                  </div>
                </div>
                <div class="invite-row-actions">
                  <button
                    v-if="recentInviteLinks[invite.id]"
                    type="button"
                    class="copy-pill-btn"
                    @click="copyText(recentInviteLinks[invite.id] ?? '', '邀请链接')"
                  >
                    复制
                  </button>
                  <button
                    type="button"
                    class="invite-revoke-btn"
                    @click="handleRevokeInvite(invite)"
                  >
                    撤销
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 极简底部危险动作（无大标题、无冗余提示） -->
          <div v-if="isOwner || canLeaveWorkspace" class="space-danger-list">
            <div v-if="canLeaveWorkspace" class="space-danger-row">
              <div>
                <strong>退出此空间</strong>
                <p>退出后将不再出现在你的切换列表中</p>
              </div>
              <button type="button" class="text-btn text-btn--danger" @click="handleLeaveWorkspace">
                退出
              </button>
            </div>
            <div v-if="isOwner" class="space-danger-row">
              <div>
                <strong>删除此空间</strong>
                <p>删除后成员将无法再访问</p>
              </div>
              <button
                type="button"
                class="text-btn text-btn--danger"
                @click="handleDeleteWorkspace"
              >
                删除
              </button>
            </div>
          </div>
        </section>

        <!-- 3. 偏好与安全 -->
        <section v-else class="settings-section">
          <header class="settings-head">
            <h1>偏好与安全</h1>
          </header>

          <div class="settings-form">
            <div class="field-row">
              <span class="s-label">画布纸面</span>
              <div class="paper-grid">
                <div
                  class="paper-option-wrap"
                  :class="{ 'paper-option-wrap--active': prefs.paperStyle === 'dots' }"
                >
                  <button
                    type="button"
                    class="paper-option"
                    :class="{ 'paper-option--active': prefs.paperStyle === 'dots' }"
                    @click="prefs.setPaperStyle('dots')"
                  >
                    <span
                      v-if="prefs.paperStyle === 'dots'"
                      class="paper-option__stamp"
                      aria-hidden="true"
                    >
                      <AppIcon name="check" :size="11" />
                    </span>
                    <span class="paper-thumb paper-thumb--dots" aria-hidden="true" />
                    <span>暖白点阵</span>
                  </button>
                </div>
                <div
                  class="paper-option-wrap"
                  :class="{ 'paper-option-wrap--active': prefs.paperStyle === 'plain' }"
                >
                  <button
                    type="button"
                    class="paper-option"
                    :class="{ 'paper-option--active': prefs.paperStyle === 'plain' }"
                    @click="prefs.setPaperStyle('plain')"
                  >
                    <span
                      v-if="prefs.paperStyle === 'plain'"
                      class="paper-option__stamp"
                      aria-hidden="true"
                    >
                      <AppIcon name="check" :size="11" />
                    </span>
                    <span class="paper-thumb" aria-hidden="true" />
                    <span>柔和纯白</span>
                  </button>
                </div>
              </div>
            </div>

            <div class="pref-switch-list">
              <div class="pref-switch-row">
                <div>
                  <strong>减少动态效果</strong>
                  <p>关闭叠卡弹簧位移与 3D 翻转过渡</p>
                </div>
                <TactileSwitch
                  :model-value="prefs.reducedMotion"
                  aria-label="减少动态效果"
                  tone="dark"
                  @update:model-value="prefs.setReducedMotion"
                />
              </div>

              <div class="pref-switch-row">
                <div>
                  <strong>显示快捷键角标</strong>
                  <p>在顶栏搜索触发器旁显示 Ctrl+K 键帽提示</p>
                </div>
                <TactileSwitch
                  :model-value="prefs.showShortcutHint"
                  aria-label="显示快捷键角标"
                  tone="dark"
                  @update:model-value="prefs.setShowShortcutHint"
                />
              </div>
            </div>
          </div>

          <div class="sub-block security-block">
            <h2>账号与安全</h2>

            <div class="security-list">
              <div class="security-row">
                <div>
                  <span class="s-label">登录邮箱</span>
                  <p class="security-email">{{ auth.user?.email || '—' }}</p>
                </div>
                <button
                  type="button"
                  class="copy-pill-btn"
                  @click="copyText(auth.user?.email ?? '', '邮箱')"
                >
                  复制
                </button>
              </div>

              <div class="security-row">
                <div>
                  <strong>登录密码</strong>
                  <p>通过修改密码保护账号安全</p>
                </div>
                <button
                  type="button"
                  class="security-outline-btn"
                  @click="passwordModalOpen = true"
                >
                  修改密码
                </button>
              </div>

              <div class="security-row">
                <div>
                  <strong>退出当前登录</strong>
                  <p>结束当前浏览器的登录会话并返回登录页</p>
                </div>
                <button type="button" class="text-btn text-btn--danger" @click="handleLogout">
                  退出登录
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>

    <InviteMemberModal
      v-if="currentWorkspace"
      v-model:open="inviteModalOpen"
      :workspace-id="currentWorkspace.id"
      @added-member="members = [...members, $event]"
      @created-invite="handleCreatedInvite"
      @toast="showToast"
    />

    <ChangePasswordModal v-model:open="passwordModalOpen" @toast="showToast" />

    <Transition name="toast-pop">
      <div v-if="toastMessage" class="floating-toast" role="status" aria-live="polite">
        {{ toastMessage }}
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.settings-page {
  width: 100%;
  max-width: var(--af-content-max-width);
  margin: 0 auto;
  padding: 0 0 64px;
  overflow-x: clip;
}

.settings-back-row {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  min-height: 34px;
  margin: 0 0 16px;
  padding: 0 8px;
  box-sizing: border-box;
}

.back-to-studio-link {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px 0 12px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  text-decoration: none;
  white-space: nowrap;
  opacity: 1;
  visibility: visible;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.back-to-studio-link:hover {
  background-color: var(--paper-sheet-bright, #fcfaf6);
}

.settings-grid {
  display: grid;
  grid-template-columns: 340px minmax(0, 1fr);
  gap: 48px;
  align-items: start;
  max-width: 1040px;
  margin: 0 auto;
  padding-top: 8px;
}

@media (max-width: 860px) {
  .settings-grid {
    grid-template-columns: 1fr;
    gap: 36px;
    justify-items: center;
  }

  .settings-content {
    width: 100%;
  }
}

.settings-content {
  min-width: 0;
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.settings-head h1 {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #18181b;
  line-height: 1.2;
}

.settings-head--inline {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.readonly-pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.06);
  color: #52525b;
  font-size: 12px;
  font-weight: 600;
}

.settings-form {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.field-row {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field-row--meta {
  padding-bottom: 18px;
  border-bottom: 1px solid rgba(24, 24, 27, 0.08);
}

.field-label-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.s-label {
  display: block;
  margin: 0;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  color: #71717a;
}

.char-count {
  font-size: 11.5px;
  color: #a1a1aa;
}

.char-count--fade {
  opacity: 0;
  transition: opacity 150ms ease;
}

.char-count--visible {
  opacity: 1;
}

.space-section {
  gap: 0;
}

.space-section .settings-form {
  margin-top: 24px;
}

.space-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.space-head__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 36px;
}

.space-head__actions {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  opacity: 1;
  transition: opacity 150ms ease;
}

.space-head__actions--hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

.charcoal-btn--pill {
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  font-size: 12.5px;
}

.space-slug-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.space-slug-text {
  font-size: 12px;
  color: #71717a;
}

.space-danger-list {
  display: flex;
  flex-direction: column;
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid rgba(24, 24, 27, 0.07);
}

.space-danger-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0;
}

.space-danger-row + .space-danger-row {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid rgba(24, 24, 27, 0.06);
}

.space-danger-row strong {
  display: block;
  font-size: 13.5px;
  color: #18181b;
}

.space-danger-row p {
  margin: 3px 0 0;
  font-size: 12px;
  color: #71717a;
}

.frameless-input,
.frameless-textarea {
  appearance: none;
  -webkit-appearance: none;
  display: block;
  width: 100%;
  box-sizing: border-box;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.5;
  color: #18181b;
  padding: 4px 0 6px;
  margin: 0;
  border: none;
  border-bottom: none;
  border-radius: 0;
  background: transparent;
  outline: none;
  box-shadow: inset 0 -1px 0 rgba(24, 24, 27, 0.16);
  transition: box-shadow 160ms ease;
}

.frameless-input::placeholder,
.frameless-textarea::placeholder {
  color: #a1a1aa;
}

.frameless-input:hover:not(:focus):not(:disabled):not([readonly]),
.frameless-textarea:hover:not(:focus):not(:disabled):not([readonly]) {
  box-shadow: inset 0 -1px 0 rgba(24, 24, 27, 0.3);
}

.frameless-input:focus,
.frameless-textarea:focus {
  outline: none;
  box-shadow: inset 0 -1.5px 0 #18181b;
}

.frameless-input[readonly],
.frameless-textarea[readonly] {
  color: #52525b;
}

.frameless-textarea {
  resize: none;
  overflow: hidden;
  min-height: 0;
  vertical-align: top;
}

.avatar-editor {
  display: flex;
  align-items: center;
  gap: 18px;
}

.avatar-preview-btn {
  width: 60px;
  height: 60px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid rgba(24, 24, 27, 0.08);
  background: #e0e7ff;
  color: #18181b;
  font-size: 22px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: pointer;
  flex-shrink: 0;
}

.avatar-preview-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.avatar-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.avatar-btn-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.upload-outline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid rgba(24, 24, 27, 0.14);
  font-size: 12px;
  font-weight: 500;
  color: #27272a;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;
}

.upload-outline-btn:hover {
  background: #f4f4f5;
  border-color: rgba(24, 24, 27, 0.22);
}

.swatch-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.color-swatch {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 0;
  box-shadow: inset 0 0 0 1px rgba(24, 24, 27, 0.08);
  cursor: pointer;
  padding: 0;
}

.color-swatch--active {
  outline: 2px solid #18181b;
  outline-offset: 2px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
}

.action-bar {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-top: 4px;
}

.charcoal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 38px;
  padding: 0 18px;
  border: 0;
  border-radius: 12px;
  background: #18181b;
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    opacity 140ms ease;
}

.charcoal-btn:hover:not(:disabled) {
  background: #27272a;
}

.charcoal-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.charcoal-btn--sm {
  height: 34px;
  padding: 0 13px;
  border-radius: 10px;
  font-size: 12.5px;
}

.text-btn {
  border: 0;
  padding: 0;
  background: transparent;
  color: #18181b;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.text-btn:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.text-btn--muted {
  color: #71717a;
  font-weight: 500;
}

.text-btn--danger {
  color: #e11d48;
  font-weight: 600;
}

.inline-error {
  margin: 0;
  font-size: 12.5px;
  color: #e11d48;
}

.copy-meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.copy-pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.04);
  border: 1px solid rgba(24, 24, 27, 0.08);
  color: #3f3f46;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.copy-pill-btn:hover {
  background: rgba(24, 24, 27, 0.08);
  color: #18181b;
}

.meta-text {
  font-size: 13.5px;
  color: #18181b;
  word-break: break-all;
}

.sub-block {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 4px;
  padding-top: 28px;
  border-top: 1px solid rgba(24, 24, 27, 0.08);
}

.sub-block.space-block {
  margin-top: 32px;
  padding-top: 0;
  border-top: none;
  gap: 12px;
}

.sub-block h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: #18181b;
  letter-spacing: -0.01em;
}

.roster-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.roster-title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.roster-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.06);
  color: #52525b;
  font-size: 11px;
  font-weight: 600;
}

.roster-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.roster-search {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid rgba(24, 24, 27, 0.14);
}

.roster-search__icon {
  color: #a1a1aa;
}

.roster-search input {
  width: 140px;
  border: 0;
  background: transparent;
  color: #18181b;
  font-size: 13px;
  outline: none;
}

.roster-list {
  display: flex;
  flex-direction: column;
}

.roster-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
}

.roster-row:last-child {
  padding-bottom: 0;
}

.roster-row + .roster-row {
  border-top: 1px solid rgba(24, 24, 27, 0.06);
}

.invite-icon-slot {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.045);
  color: #52525b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.invite-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
  min-width: 0;
}

.invite-token-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(24, 24, 27, 0.035);
  color: #71717a;
  font-size: 11.5px;
  font-weight: 500;
}

.invite-role-chip {
  height: 20px;
  padding: 0 7px;
  font-size: 11px;
}

.invite-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.invite-revoke-btn {
  appearance: none;
  height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #71717a;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.invite-revoke-btn:hover {
  background: rgba(244, 63, 94, 0.08);
  color: #e11d48;
}

.roster-person {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.roster-avatar {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.08);
  color: #18181b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  overflow: hidden;
  flex-shrink: 0;
}

.roster-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
}

.roster-copy strong {
  font-size: 13.5px;
  font-weight: 600;
  color: #18181b;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.self-tag {
  font-size: 10.5px;
  font-weight: 600;
  color: #71717a;
  background: rgba(24, 24, 27, 0.06);
  border-radius: 999px;
  padding: 1px 6px;
}

.roster-email {
  font-size: 12px;
  color: #71717a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.roster-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.role-select-wrap {
  width: 104px;
}

.role-text-pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.06);
  color: #52525b;
  font-size: 11.5px;
  font-weight: 600;
}

.muted-line {
  margin: 0;
  font-size: 13px;
  color: #a1a1aa;
}

.danger-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.danger-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(24, 24, 27, 0.08);
}

.danger-row strong {
  display: block;
  font-size: 13.5px;
  color: #18181b;
}

.danger-row p {
  margin: 3px 0 0;
  font-size: 12px;
  color: #71717a;
}

.danger-note {
  font-size: 12.5px;
  color: #71717a;
}

.paper-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 168px));
  gap: 14px;
}

.paper-option-wrap {
  filter: var(--paper-drop-sm);
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 160ms ease;
}

.paper-option-wrap:hover {
  transform: translateY(-1.5px) rotate(-0.35deg);
  filter: var(--paper-drop-md);
}

.paper-option-wrap--active {
  filter: var(--paper-drop-active);
}

.paper-option-wrap--active:hover {
  filter: var(--paper-drop-active);
}

.paper-option {
  position: relative;
  isolation: isolate;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 12px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background-color: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.paper-option::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--paper-texture-url);
  background-size: 320px 320px;
  mix-blend-mode: multiply;
  opacity: 0.38;
  pointer-events: none;
  z-index: 0;
}

.paper-option > * {
  position: relative;
  z-index: 1;
}

.paper-option:hover {
  background-color: var(--paper-sheet-bright, #fcfaf6);
}

.paper-option--active {
  background-color: var(--paper-sheet-warm, #f4efe4);
  color: var(--paper-ink, #23211e);
  font-weight: 700;
  box-shadow: none;
}

.paper-option__stamp {
  position: absolute !important;
  top: 7px;
  right: 7px;
  z-index: 2 !important;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  clip-path: var(--clip-torn-btn);
  transform: rotate(3deg);
}

.paper-thumb {
  width: 100%;
  height: 88px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background-color: #e8e5de;
  border: 0;
}

.paper-thumb--dots {
  background-image: radial-gradient(rgba(58, 53, 46, 0.18) 1.1px, transparent 1.1px);
  background-size: 12px 12px;
}

.pref-switch-list {
  display: flex;
  flex-direction: column;
}

.pref-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 0;
}

.pref-switch-row + .pref-switch-row {
  border-top: 1px solid rgba(24, 24, 27, 0.07);
}

.pref-switch-row strong {
  display: block;
  font-size: 13.5px;
  color: #18181b;
}

.pref-switch-row p {
  margin: 3px 0 0;
  font-size: 12px;
  color: #71717a;
}

.security-block {
  margin-top: 4px;
  padding-top: 24px;
  border-top: 1px solid rgba(24, 24, 27, 0.08);
  gap: 8px;
}

.security-list {
  display: flex;
  flex-direction: column;
}

.security-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 0;
}

.security-row + .security-row {
  border-top: 1px solid rgba(24, 24, 27, 0.07);
}

.security-row strong {
  display: block;
  font-size: 13.5px;
  color: #18181b;
}

.security-row p {
  margin: 3px 0 0;
  font-size: 12px;
  color: #71717a;
}

.security-email {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: #18181b;
  word-break: break-all;
}

.security-outline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 13px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid rgba(24, 24, 27, 0.14);
  color: #18181b;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;
}

.security-outline-btn:hover {
  background: #f4f4f5;
  border-color: rgba(24, 24, 27, 0.22);
}

.floating-toast {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  padding: 10px 18px;
  border-radius: 999px;
  background: #18181b;
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 10px 30px -10px rgba(24, 24, 27, 0.35);
  pointer-events: none;
}

.toast-pop-enter-active,
.toast-pop-leave-active {
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.toast-pop-enter-from,
.toast-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
