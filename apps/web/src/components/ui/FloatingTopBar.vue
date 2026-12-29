<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppIcon from './AppIcon.vue';
import type { AppIconName } from './AppIcon.vue';
import TactileButton from './TactileButton.vue';
import WorkspaceSticker from './WorkspaceSticker.vue';
import WorkspaceManageModal from './WorkspaceManageModal.vue';
import ApprovalGuardDrawer from './ApprovalGuardDrawer.vue';
import StatusIndicator from '@/components/common/StatusIndicator.vue';
import { getMcpOverview } from '@/api/mcp';
import { useSystemHealthStore } from '@/stores/system-health';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';
import { usePreferencesStore } from '@/stores/preferences';

const emit = defineEmits<{
  openCommandPalette: [];
}>();

const route = useRoute();
const router = useRouter();
const health = useSystemHealthStore();
const auth = useAuthStore();
const workspaces = useWorkspaceStore();
const prefs = usePreferencesStore();
const isSettingsRoute = computed(() => route.path.startsWith('/settings'));

const workspaceMenuOpen = ref(false);
const workspaceFilter = ref('');
const healthPopoverOpen = ref(false);
const accountMenuOpen = ref(false);
const workspaceModalOpen = ref(false);
const workspaceModalFocusCreate = ref(false);
const approvalDrawerOpen = ref(false);
const pendingApprovalCount = ref(0);
const topBarRef = ref<HTMLElement | null>(null);
const workspaceFilterInputRef = ref<HTMLInputElement | null>(null);

const WORKSPACE_ROLE_LABELS: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  editor: '编辑者',
  viewer: '查看者',
};

function workspaceRoleLabel(role: string): string {
  return WORKSPACE_ROLE_LABELS[role.toLowerCase()] ?? '成员';
}

const showWorkspaceFilter = computed(() => workspaces.workspaces.length > 6);

const filteredWorkspaces = computed(() => {
  const keyword = workspaceFilter.value.trim().toLowerCase();
  if (!keyword) return workspaces.workspaces;
  return workspaces.workspaces.filter((ws) => ws.name.toLowerCase().includes(keyword));
});

const canManageCurrentWorkspace = computed(() => {
  const role = currentWorkspace.value?.role?.toLowerCase();
  return role === 'owner' || role === 'admin';
});

const isMacPlatform =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const shortcutLabel = isMacPlatform ? '⌘K' : 'Ctrl+K';
const showHealthAlert = computed(
  () => health.overallStatus === 'unavailable' || health.overallStatus === 'error',
);

interface TopNavEntry {
  key: 'studio' | 'knowledge' | 'models-tools';
  label: string;
  to: string;
  icon: AppIconName;
  match: (path: string) => boolean;
}

const topNavEntries: readonly TopNavEntry[] = [
  {
    key: 'studio',
    label: '工作室',
    to: '/',
    icon: 'canvas',
    match: (path) =>
      path === '/' ||
      path.startsWith('/workflows') ||
      path.startsWith('/applications') ||
      path.startsWith('/agent') ||
      path.startsWith('/runs') ||
      path.startsWith('/analytics'),
  },
  {
    key: 'knowledge',
    label: '知识库',
    to: '/knowledge',
    icon: 'knowledge',
    match: (path) => path.startsWith('/knowledge'),
  },
  {
    key: 'models-tools',
    label: '模型与工具',
    to: '/models',
    icon: 'models',
    match: (path) => path.startsWith('/models') || path.startsWith('/tools'),
  },
];

async function refreshPendingApprovals() {
  const id = workspaces.currentWorkspaceId;
  if (!id || !auth.user) {
    pendingApprovalCount.value = 0;
    return;
  }
  try {
    const overview = await getMcpOverview(id);
    pendingApprovalCount.value = overview.recentCalls.filter(
      (item) => item.status === 'pending_approval',
    ).length;
  } catch {
    // Non-blocking background badge check.
  }
}

watch(
  () => [workspaces.currentWorkspaceId, auth.user?.id] as const,
  () => void refreshPendingApprovals(),
  { immediate: true },
);

const currentWorkspace = computed(() => {
  if (
    ['run-debug', 'agent-workbench'].includes(String(route.name)) &&
    typeof route.query.workspaceId === 'string'
  ) {
    return (
      workspaces.workspaces.find((entry) => entry.id === route.query.workspaceId) ??
      workspaces.currentWorkspace
    );
  }
  return workspaces.currentWorkspace;
});

const workspaceSelection = computed(() => currentWorkspace.value?.id ?? '');

const userLabel = computed(() => auth.user?.displayName || auth.user?.email || '当前账号');
const userInitial = computed(() => userLabel.value.trim().slice(0, 1).toUpperCase() || 'A');

const healthServices = computed(() => [
  { label: 'API 服务', status: health.api },
  { label: 'PostgreSQL', status: health.postgres },
  { label: 'Redis', status: health.redis },
]);

const healthHeadline = computed(() => {
  const labels: Record<string, string> = {
    available: '系统正常',
    loading: '检查中',
    unavailable: '部分不可用',
    error: '连接异常',
  };
  return labels[health.overallStatus] ?? '系统状态';
});

const checkedTime = computed(() => {
  if (!health.checkedAt) return '尚未检查';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(health.checkedAt));
});

function closeMenus() {
  workspaceMenuOpen.value = false;
  workspaceFilter.value = '';
  healthPopoverOpen.value = false;
  accountMenuOpen.value = false;
}

function toggleWorkspaceMenu() {
  const next = !workspaceMenuOpen.value;
  closeMenus();
  workspaceMenuOpen.value = next;
  if (next && showWorkspaceFilter.value) {
    void nextTick(() => workspaceFilterInputRef.value?.focus());
  }
}

function openWorkspaceSettings(focusCreate = false) {
  closeMenus();
  if (focusCreate) {
    workspaceModalFocusCreate.value = true;
    workspaceModalOpen.value = true;
    return;
  }
  if (route.path === '/settings' && route.query.card === 'space') return;
  void router.push({ path: '/settings', query: { card: 'space' } });
}

function openPersonalSettings() {
  closeMenus();
  void router.push({ path: '/settings', query: { card: 'profile' } });
}

function toggleHealthPopover() {
  const next = !healthPopoverOpen.value;
  closeMenus();
  healthPopoverOpen.value = next;
}

function toggleAccountMenu() {
  const next = !accountMenuOpen.value;
  closeMenus();
  accountMenuOpen.value = next;
}

async function selectWorkspace(workspaceId: string): Promise<void> {
  closeMenus();
  if (!workspaces.workspaces.some(({ id }) => id === workspaceId)) return;
  const previousId = workspaceSelection.value;
  const routeName = String(route.name ?? '');
  if (routeName === 'run-debug' || routeName === 'agent-workbench') {
    const legacyRun = route.query.workspaceId === undefined ? route.query.runId : undefined;
    await router.push({
      name: route.name,
      query: {
        workspaceId,
        ...(routeName === 'run-debug' && typeof legacyRun === 'string' ? { runId: legacyRun } : {}),
      },
    });
    if (
      router.currentRoute.value.name === 'run-debug' &&
      router.currentRoute.value.query.workspaceId === workspaceId
    ) {
      workspaces.select(workspaceId);
    }
    return;
  }

  workspaces.select(workspaceId);

  if (previousId && previousId !== workspaceId) {
    if (
      routeName === 'workflow-editor' ||
      routeName === 'workflow-versions' ||
      routeName === 'workflow-detail'
    ) {
      await router.push({ name: 'dashboard' });
    } else if (routeName === 'knowledge-detail') {
      await router.push({ name: 'knowledge-list' });
    } else if (routeName === 'application-detail') {
      await router.push({ name: 'applications' });
    }
  }
}

async function handleLogout(): Promise<void> {
  closeMenus();
  try {
    await auth.logout();
  } catch {
    // Login page handles unconfirmed revocation notice.
  }
  await router.replace({
    name: 'login',
    ...(auth.sessionError ? { query: { notice: 'logout-error' } } : {}),
  });
}

function handleOutsideClick(event: MouseEvent) {
  if (!topBarRef.value) return;
  if (event.target instanceof Node && !topBarRef.value.contains(event.target)) {
    closeMenus();
  }
}

function handleEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenus();
}

onMounted(() => {
  document.addEventListener('click', handleOutsideClick);
  window.addEventListener('keydown', handleEscape);
});

onUnmounted(() => {
  document.removeEventListener('click', handleOutsideClick);
  window.removeEventListener('keydown', handleEscape);
});
</script>

<template>
  <header ref="topBarRef" class="floating-topbar" aria-label="顶部遥测栏">
    <div class="floating-topbar__shell torn-bar-wrap">
      <div class="floating-topbar__inner">
        <div class="floating-topbar__paper-bg torn-bar" aria-hidden="true" />
        <!-- 左侧：品牌 Logo + 工作空间切换胶囊 -->
        <div class="floating-topbar__group">
          <RouterLink class="topbar-brand" to="/" aria-label="AgentFlow Studio 工作台">
            <svg
              class="topbar-brand__mark"
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <rect width="28" height="28" rx="8" fill="#18181B" />
              <path
                d="M8.5 19.5V11.5C8.5 9.84315 9.84315 8.5 11.5 8.5H15.5"
                stroke="#FAFAFA"
                stroke-width="2.2"
                stroke-linecap="round"
              />
              <path
                d="M19.5 8.5V16.5C19.5 18.1569 18.1569 19.5 16.5 19.5H12.5"
                stroke="#FAFAFA"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-opacity="0.4"
              />
              <circle cx="19.5" cy="8.5" r="2.25" fill="#FAFAFA" />
              <circle cx="8.5" cy="19.5" r="2.25" fill="#FAFAFA" />
            </svg>
            <span class="topbar-brand__name">AgentFlow Studio</span>
          </RouterLink>

          <div v-if="workspaces.workspaces.length" class="topbar-dropdown">
            <button
              class="workspace-pill"
              type="button"
              aria-label="切换工作空间"
              :aria-expanded="workspaceMenuOpen"
              @click="toggleWorkspaceMenu"
            >
              <WorkspaceSticker
                v-if="currentWorkspace"
                :seed="currentWorkspace.id || currentWorkspace.slug"
                :size="20"
                :radius="6"
              />
              <span class="workspace-pill__name" :title="currentWorkspace?.name">
                {{ currentWorkspace?.name ?? '选择工作空间' }}
              </span>
              <span v-if="currentWorkspace" class="workspace-pill__role">
                {{ workspaceRoleLabel(currentWorkspace.role) }}
              </span>
              <AppIcon name="chevron-down" :size="14" class="workspace-pill__caret" />
            </button>

            <Transition name="spring-pop">
              <div
                v-if="workspaceMenuOpen"
                class="topbar-popover topbar-popover--left ws-popover"
                role="menu"
                aria-label="工作空间列表"
              >
                <div class="ws-popover__head">切换工作空间</div>

                <div v-if="showWorkspaceFilter" class="ws-filter">
                  <AppIcon name="search" :size="13" class="ws-filter__icon" />
                  <input
                    ref="workspaceFilterInputRef"
                    v-model="workspaceFilter"
                    type="text"
                    class="ws-filter__input"
                    placeholder="筛选工作空间…"
                    aria-label="筛选工作空间"
                    @keydown.esc.stop="closeMenus"
                  />
                </div>

                <div class="ws-popover__list">
                  <button
                    v-for="ws in filteredWorkspaces"
                    :key="ws.id"
                    type="button"
                    class="ws-menu-item"
                    :class="{ 'ws-menu-item--active': ws.id === workspaceSelection }"
                    role="menuitem"
                    :title="ws.name"
                    @click="selectWorkspace(ws.id)"
                  >
                    <WorkspaceSticker :seed="ws.id || ws.slug" :size="24" :radius="7" />
                    <span class="ws-menu-item__name">{{ ws.name }}</span>
                    <span class="ws-menu-item__meta">
                      <span class="ws-role-pill" :class="`ws-role-pill--${ws.role.toLowerCase()}`">
                        {{ workspaceRoleLabel(ws.role) }}
                      </span>
                      <span class="ws-menu-item__check-slot" aria-hidden="true">
                        <AppIcon
                          v-if="ws.id === workspaceSelection"
                          name="check"
                          :size="15"
                          class="ws-menu-item__check"
                        />
                      </span>
                    </span>
                  </button>
                  <div v-if="filteredWorkspaces.length === 0" class="ws-popover__empty">
                    未找到匹配的工作空间
                  </div>
                </div>

                <div class="ws-popover__footer">
                  <button
                    type="button"
                    class="ws-footer-item ws-footer-item--accent"
                    role="menuitem"
                    @click="openWorkspaceSettings(true)"
                  >
                    <AppIcon name="plus" :size="14" />
                    <span>新建工作空间</span>
                  </button>
                  <button
                    type="button"
                    class="ws-footer-item"
                    role="menuitem"
                    @click="openWorkspaceSettings(false)"
                  >
                    <AppIcon name="workspace" :size="14" />
                    <span>{{ canManageCurrentWorkspace ? '空间设置' : '空间信息' }}</span>
                  </button>
                </div>
              </div>
            </Transition>
          </div>
        </div>

        <!-- 中部：设置页保持纯净留白，其他页为 3 大主导航胶囊 -->
        <div class="topbar-center-slot">
          <Transition name="center-morph" mode="out-in">
            <nav
              v-if="!isSettingsRoute"
              key="main-nav"
              class="topbar-center-nav"
              aria-label="全局空间导航"
            >
              <RouterLink
                v-for="entry in topNavEntries"
                :key="entry.key"
                :to="entry.to"
                class="topbar-nav-tab"
                :class="{ 'topbar-nav-tab--active': entry.match(route.path) }"
                :aria-current="entry.match(route.path) ? 'page' : undefined"
              >
                <!-- 工作室（四宫格画布） -->
                <template v-if="entry.key === 'studio'">
                  <svg
                    v-if="entry.match(route.path)"
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <rect x="3" y="3" width="6" height="6" rx="1.5" />
                    <rect x="11" y="3" width="6" height="6" rx="1.5" fill-opacity="0.55" />
                    <rect x="3" y="11" width="6" height="6" rx="1.5" fill-opacity="0.55" />
                    <rect x="11" y="11" width="6" height="6" rx="1.5" />
                  </svg>
                  <svg
                    v-else
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="3" y="3" width="6" height="6" rx="1.5" />
                    <rect x="11" y="3" width="6" height="6" rx="1.5" />
                    <rect x="3" y="11" width="6" height="6" rx="1.5" />
                    <rect x="11" y="11" width="6" height="6" rx="1.5" />
                  </svg>
                </template>

                <!-- 知识库（叠放纸页） -->
                <template v-else-if="entry.key === 'knowledge'">
                  <svg
                    v-if="entry.match(route.path)"
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <rect x="3" y="4" width="11" height="13" rx="2" fill-opacity="0.45" />
                    <rect x="6" y="3" width="11" height="13" rx="2" />
                  </svg>
                  <svg
                    v-else
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 16V6a2 2 0 0 1 2-2h6" stroke-linecap="round" />
                    <rect x="7" y="4" width="9" height="12" rx="1.75" />
                  </svg>
                </template>

                <!-- 模型与工具（双模块插槽） -->
                <template v-else>
                  <svg
                    v-if="entry.match(route.path)"
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <rect x="3" y="3" width="14" height="6" rx="2" />
                    <rect x="3" y="11" width="8" height="6" rx="2" fill-opacity="0.55" />
                    <circle cx="14.5" cy="14" r="3" />
                  </svg>
                  <svg
                    v-else
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="3" y="3" width="14" height="6" rx="1.75" />
                    <rect x="3" y="11" width="8" height="6" rx="1.75" />
                    <circle cx="14.5" cy="14" r="2.75" />
                  </svg>
                </template>
                <span>{{ entry.label }}</span>
              </RouterLink>
            </nav>
          </Transition>
        </div>

        <!-- 右侧：高风险审批守护胶囊 + 快捷指令 + 异常遥测(按需) + 用户菜单 -->
        <div class="floating-topbar__group floating-topbar__group--right">
          <button
            v-if="pendingApprovalCount > 0"
            type="button"
            class="guard-pill guard-pill--alert"
            :aria-label="`存在 ${pendingApprovalCount} 项待审批高风险调用`"
            :title="`高风险审批队列（${pendingApprovalCount} 项待处理）`"
            @click="
              closeMenus();
              approvalDrawerOpen = true;
            "
          >
            <AppIcon name="shield" :size="15" />
            <span class="guard-pill__count mono">{{ pendingApprovalCount }}</span>
          </button>

          <button
            type="button"
            class="topbar-search-trigger"
            title="搜索与快捷指令"
            aria-label="打开全局命令面板"
            @click="emit('openCommandPalette')"
          >
            <AppIcon name="search" :size="14" class="topbar-search-icon" />
            <span class="topbar-search-placeholder">搜索...</span>
            <kbd v-if="prefs.showShortcutHint" class="topbar-search-kbd">{{ shortcutLabel }}</kbd>
          </button>

          <div
            v-if="showHealthAlert"
            class="topbar-dropdown"
            @mouseenter="healthPopoverOpen = true"
            @mouseleave="healthPopoverOpen = false"
          >
            <button
              class="health-pill"
              :class="`health-pill--${health.overallStatus}`"
              type="button"
              :aria-expanded="healthPopoverOpen"
              :aria-label="`系统状态：${healthHeadline}。查看实时健康检查`"
              @click="toggleHealthPopover"
            >
              <span class="health-pill__pulse" aria-hidden="true">
                <span class="health-pill__ring" />
                <span class="health-pill__dot" />
              </span>
              <span class="health-pill__label">{{ healthHeadline }}</span>
            </button>

            <Transition name="spring-pop">
              <div
                v-if="healthPopoverOpen"
                class="topbar-popover topbar-popover--right topbar-popover--health"
                role="region"
                aria-label="系统实时健康检查"
              >
                <div class="topbar-popover__head">
                  <div>
                    <strong>系统实时遥测</strong>
                    <span class="mono-text">最近检查 {{ checkedTime }}</span>
                  </div>
                  <TactileButton
                    size="sm"
                    variant="secondary"
                    :loading="health.isRefreshing"
                    @click="health.refresh()"
                  >
                    <AppIcon v-if="!health.isRefreshing" name="refresh" :size="13" />
                    <span>检查</span>
                  </TactileButton>
                </div>
                <ul class="health-popover-list">
                  <li
                    v-for="svc in healthServices"
                    :key="svc.label"
                    class="health-popover-list__item"
                  >
                    <span>{{ svc.label }}</span>
                    <StatusIndicator :status="svc.status" />
                  </li>
                </ul>
              </div>
            </Transition>
          </div>

          <div class="topbar-dropdown">
            <button
              class="account-pill"
              type="button"
              :title="auth.user?.email"
              :aria-expanded="accountMenuOpen"
              aria-label="账号操作菜单"
              @click="toggleAccountMenu"
            >
              <span
                class="account-pill__avatar"
                :style="
                  auth.user?.avatarColor && !auth.user?.avatarUrl
                    ? { background: auth.user.avatarColor, color: '#18181b' }
                    : undefined
                "
                aria-hidden="true"
              >
                <img
                  v-if="auth.user?.avatarUrl"
                  :src="auth.user.avatarUrl"
                  :alt="userLabel"
                  class="account-pill__avatar-img"
                />
                <template v-else>{{ userInitial }}</template>
              </span>
              <span class="account-pill__name">{{ userLabel }}</span>
              <AppIcon name="chevron-down" :size="14" class="account-pill__caret" />
            </button>

            <Transition name="spring-pop">
              <div v-if="accountMenuOpen" class="topbar-popover-wrap topbar-popover-wrap--right">
                <div
                  class="topbar-popover topbar-popover--right account-popover torn-card"
                  role="menu"
                >
                  <div class="topbar-account-head">
                    <strong>{{ auth.user?.displayName || '开发者' }}</strong>
                    <span class="mono-text">{{ auth.user?.email }}</span>
                  </div>
                  <div class="topbar-popover__list">
                    <button
                      type="button"
                      class="topbar-menu-item"
                      role="menuitem"
                      @click="openPersonalSettings"
                    >
                      <AppIcon name="settings" :size="15" />
                      <span>设置中心</span>
                    </button>
                    <button
                      type="button"
                      class="topbar-menu-item"
                      role="menuitem"
                      @click="openWorkspaceSettings(false)"
                    >
                      <AppIcon name="workspace" :size="15" />
                      <span>{{ canManageCurrentWorkspace ? '空间设置' : '空间信息' }}</span>
                    </button>
                  </div>
                  <div class="topbar-popover__footer">
                    <button
                      type="button"
                      class="topbar-menu-item topbar-menu-item--danger"
                      role="menuitem"
                      @click="handleLogout"
                    >
                      <AppIcon name="logout" :size="15" />
                      <span>退出登录</span>
                    </button>
                  </div>
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </div>

    <WorkspaceManageModal
      v-model:open="workspaceModalOpen"
      :focus-create="workspaceModalFocusCreate"
      @update:open="if (!$event) workspaceModalFocusCreate = false;"
    />
    <ApprovalGuardDrawer
      v-model:open="approvalDrawerOpen"
      @updated="pendingApprovalCount = $event"
    />
  </header>
</template>

<style scoped>
.floating-topbar {
  position: sticky;
  top: 0;
  z-index: 45;
  padding: 10px 20px 8px;
  background: linear-gradient(180deg, rgba(236, 234, 228, 0.92) 0%, rgba(236, 234, 228, 0) 100%);
  pointer-events: none;
}

.floating-topbar__shell {
  max-width: var(--af-content-max-width);
  margin: 0 auto;
  pointer-events: auto;
}

.floating-topbar__inner {
  position: relative;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  height: 58px;
  padding: 0 18px;
  background: transparent;
}

.floating-topbar__paper-bg {
  position: absolute;
  inset: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  z-index: 0;
  pointer-events: none;
}

.floating-topbar__inner > :not(.floating-topbar__paper-bg) {
  position: relative;
  z-index: 1;
}

.floating-topbar__inner > .floating-topbar__group:last-child {
  justify-content: flex-end;
}

.topbar-center-slot {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
}

.center-morph-enter-active,
.center-morph-leave-active {
  transition:
    opacity 160ms ease,
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.center-morph-enter-from,
.center-morph-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.97);
}

.topbar-center-nav {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px;
  background: transparent;
}

.topbar-nav-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 15px;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  clip-path: var(--clip-torn-btn);
  background: rgba(236, 234, 228, 0.55);
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms ease,
    color 150ms ease;
}

.topbar-nav-tab:hover {
  color: var(--paper-ink, #23211e);
  background: #f1eee7;
  transform: translateY(-1.5px) rotate(-0.4deg);
}

.topbar-nav-tab--active {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
}

.topbar-nav-tab--active:hover {
  background: #35322d;
  color: #ffffff;
}

.guard-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 36px;
  height: 36px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid transparent;
  cursor: pointer;
  transition:
    transform 160ms var(--af-ease-spring),
    background-color 140ms ease,
    border-color 140ms ease;
}

.guard-pill--alert {
  border-color: #fcd34d;
  background: #fffbeb;
  color: #d97706;
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.16);
  animation: guardPulse 1.8s ease-in-out infinite;
}

.guard-pill__count {
  font-size: 11.5px;
  font-weight: 700;
}

@keyframes guardPulse {
  0%,
  100% {
    box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.22);
  }
  50% {
    box-shadow: 0 0 0 5px rgba(245, 158, 11, 0.08);
  }
}

.topbar-search-trigger {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: 210px;
  height: 36px;
  padding: 0 12px 0 14px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  box-sizing: border-box;
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 160ms ease,
    color 160ms ease;
}

.topbar-search-trigger:hover {
  background: #ffffff;
  color: var(--paper-ink, #23211e);
  transform: translateY(-1.5px) rotate(-0.4deg);
}

.topbar-search-trigger:active {
  transform: translateY(1px);
}

.topbar-search-icon {
  color: #a1a1aa;
  flex-shrink: 0;
}

.topbar-search-placeholder {
  flex: 1;
  min-width: 0;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.topbar-search-kbd {
  margin-left: auto;
  flex-shrink: 0;
  font-family: var(--af-font-sans, sans-serif);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  padding: 4px 6px;
  border-radius: 6px;
  background: #ffffff;
  border: 1px solid rgba(24, 24, 27, 0.08);
  color: #71717a;
  white-space: nowrap;
}

@media (max-width: 960px) {
  .topbar-search-trigger {
    width: auto;
    min-width: 36px;
    padding: 0 10px;
  }

  .topbar-search-placeholder {
    display: none;
  }
}

.floating-topbar__group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.floating-topbar__group--right {
  gap: 8px;
}

.topbar-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 2px 6px 2px 2px;
  text-decoration: none;
  color: #18181b;
  background: transparent;
  box-shadow: none;
}

.topbar-brand__mark {
  display: block;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}

.topbar-brand__name {
  font-size: 14px;
  font-weight: var(--af-font-weight-bold);
  letter-spacing: -0.02em;
  white-space: nowrap;
}

.topbar-dropdown {
  position: relative;
}

.workspace-pill,
.health-pill,
.account-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  min-height: 36px;
  padding: 0 14px;
  border: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f1eee7);
  color: var(--paper-ink, #23211e);
  font-size: 13px;
  font-weight: var(--af-font-weight-semibold);
  cursor: pointer;
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease;
}

.workspace-pill:hover,
.health-pill:hover,
.account-pill:hover {
  background: #ffffff;
  transform: translateY(-1.5px) rotate(-0.4deg);
}

.workspace-pill:active,
.health-pill:active,
.account-pill:active {
  transform: translateY(1px) rotate(0deg);
}

.workspace-pill__dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #27272a;
}

.workspace-pill__name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-pill__role {
  padding: 2px 7px;
  border-radius: var(--af-radius-pill);
  background: rgba(24, 24, 27, 0.055);
  color: #52525b;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.workspace-pill__caret,
.account-pill__caret {
  color: var(--af-color-text-subtle);
}

.health-pill__pulse {
  position: relative;
  display: inline-flex;
  width: 10px;
  height: 10px;
  align-items: center;
  justify-content: center;
}

.health-pill__dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--af-color-success);
}

.health-pill__ring {
  position: absolute;
  inset: -3px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.28);
  animation: health-breath 2.2s ease-out infinite;
}

.health-pill--loading .health-pill__dot {
  background: var(--af-color-primary);
}
.health-pill--loading .health-pill__ring {
  background: rgba(59, 130, 246, 0.28);
}

.health-pill--unavailable .health-pill__dot {
  background: var(--af-color-warning);
}
.health-pill--unavailable .health-pill__ring {
  background: rgba(245, 158, 11, 0.3);
}

.health-pill--error .health-pill__dot {
  background: var(--af-color-danger);
}
.health-pill--error .health-pill__ring {
  background: rgba(244, 63, 94, 0.3);
}

.health-pill__label {
  font-size: 12px;
  color: var(--af-color-text-secondary);
}

.account-pill {
  padding: 3px 11px 3px 5px;
}

.account-pill__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: #18181b;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  overflow: hidden;
  flex-shrink: 0;
}

.account-pill__avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.account-pill__name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}

.topbar-popover-wrap {
  position: absolute;
  top: calc(100% + 10px);
  z-index: 90;
  filter: var(--paper-drop-lg);
}

.topbar-popover-wrap--right {
  right: 0;
}

.topbar-popover {
  position: absolute;
  top: calc(100% + 10px);
  z-index: 60;
  min-width: 256px;
  padding: 12px 10px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-card);
  background-color: var(--paper-sheet-bg, #faf8f3);
  filter: var(--paper-drop-lg);
}

.topbar-popover-wrap .topbar-popover {
  position: relative;
  top: auto;
  right: auto;
  left: auto;
  filter: none;
}

.topbar-popover--left {
  left: 0;
}

.topbar-popover--right {
  right: 0;
}

.ws-popover {
  min-width: 296px;
  max-width: min(340px, calc(100vw - 32px));
  padding: 10px 8px;
  border-radius: 0;
  clip-path: var(--clip-torn-card);
  background-color: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  box-shadow: none;
  box-sizing: border-box;
}

.ws-popover__head {
  padding: 4px 10px 6px;
  color: var(--paper-ink-subtle, #8d867b);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.ws-filter {
  position: relative;
  display: flex;
  align-items: center;
  margin: 0 2px 6px;
}

.ws-filter__icon {
  position: absolute;
  left: 10px;
  color: var(--paper-ink-subtle, #8d867b);
  pointer-events: none;
}

.ws-filter__input {
  width: 100%;
  height: 32px;
  padding: 0 10px 0 30px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-size: 12.5px;
  outline: none;
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}

.ws-filter__input:focus {
  border-bottom-style: solid;
  border-bottom-color: rgba(35, 33, 30, 0.42);
  background: var(--paper-sheet-bright, #fcfaf6);
  box-shadow: none;
}

.ws-popover__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 264px;
  overflow-y: auto;
}

.ws-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 44px;
  padding: 0 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: #18181b;
  text-align: left;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms ease;
}

.ws-menu-item:hover {
  background: rgba(24, 24, 27, 0.04);
}

.ws-menu-item--active {
  background: #f5f4f0;
  border-radius: 10px;
}

.ws-menu-item--active:hover {
  background: #ebe9e4;
}

.ws-menu-item__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 600;
  box-shadow: inset 0 0 0 1px rgba(24, 24, 27, 0.06);
  flex-shrink: 0;
}

.ws-menu-item__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
  color: #18181b;
}

.ws-menu-item__meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.ws-role-pill,
.ws-role-pill--owner,
.ws-role-pill--admin,
.ws-role-pill--editor,
.ws-role-pill--viewer {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-muted, #f0ece3);
  border: 0;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.ws-menu-item__check-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.ws-menu-item__check {
  color: #18181b;
  flex-shrink: 0;
}

.ws-popover__empty {
  padding: 18px 10px;
  text-align: center;
  color: #a1a1aa;
  font-size: 12.5px;
}

.ws-popover__footer {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid #f0eeea;
}

.ws-footer-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #27272a;
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.ws-footer-item:hover {
  background: #f4f4f5;
  color: #18181b;
}

.ws-footer-item--accent {
  color: #18181b;
  font-weight: 600;
}

.ws-footer-item--accent:hover {
  background: rgba(24, 24, 27, 0.055);
  color: #18181b;
}

.account-popover {
  width: 244px;
  min-width: 244px;
  z-index: 90;
  padding: 10px 8px;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  backdrop-filter: none;
  box-shadow: none;
}

.account-popover .topbar-account-head {
  padding: 8px 10px 10px;
  margin-bottom: 4px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
}

.account-popover .topbar-popover__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.account-popover .topbar-menu-item {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--paper-ink, #23211e);
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.account-popover .topbar-menu-item:hover {
  background-color: rgba(35, 33, 30, 0.07);
  color: var(--paper-ink, #23211e);
}

.account-popover .topbar-popover__footer {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
}

.account-popover .topbar-menu-item--danger {
  color: var(--paper-ink-secondary, #4a4640);
}

.account-popover .topbar-menu-item--danger:hover {
  background-color: #f6e7e5;
  color: #8f3a34;
}

.topbar-popover--health {
  min-width: 292px;
  padding: 14px;
}

.topbar-popover__title {
  padding: 4px 10px 8px;
  color: var(--af-color-text-subtle);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.topbar-popover__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.topbar-popover__head strong,
.topbar-account-head strong {
  display: block;
  color: var(--af-color-text);
  font-size: 13px;
}

.topbar-account-head {
  padding: 6px 10px 10px;
  border-bottom: 1px solid var(--af-color-border);
  margin-bottom: 6px;
}

.mono-text {
  display: block;
  color: var(--af-color-text-subtle);
  font-family: var(--af-font-mono);
  font-size: 11px;
  margin-top: 2px;
}

.topbar-popover__list {
  display: grid;
  gap: 3px;
  max-height: 260px;
  overflow: auto;
}

.topbar-popover__footer {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--af-color-border);
}

.topbar-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--af-color-text);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.topbar-menu-item:hover {
  background: var(--af-color-surface-muted);
}

.topbar-menu-item--active {
  background: var(--af-color-primary-soft);
  color: var(--af-color-primary-hover);
}

.topbar-menu-item--accent {
  justify-content: flex-start;
  color: var(--af-color-primary-hover);
  font-weight: 600;
}

.topbar-menu-item--danger {
  justify-content: flex-start;
  color: var(--af-color-danger-hover);
}

.topbar-menu-item--danger:hover {
  background: var(--af-color-danger-soft);
}

.topbar-menu-item__copy {
  min-width: 0;
}

.topbar-menu-item__copy strong {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.health-popover-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.health-popover-list__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 11px;
  border-radius: 12px;
  background: var(--af-color-surface-muted);
  font-size: 12.5px;
  font-weight: 500;
}

.spring-pop-enter-active,
.spring-pop-leave-active {
  transition:
    opacity 180ms ease,
    transform 220ms var(--af-ease-spring);
}

.spring-pop-enter-from,
.spring-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.96);
}

@keyframes health-breath {
  0% {
    transform: scale(0.8);
    opacity: 0.85;
  }
  70% {
    transform: scale(1.7);
    opacity: 0;
  }
  100% {
    transform: scale(1.7);
    opacity: 0;
  }
}

@media (max-width: 760px) {
  .floating-topbar {
    padding: 0 10px;
    top: 8px;
  }

  .topbar-brand__name,
  .health-pill__label,
  .account-pill__name {
    display: none;
  }

  .workspace-pill__name {
    max-width: 110px;
  }
}
</style>
