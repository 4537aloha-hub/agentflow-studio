<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSystemHealthStore } from '@/stores/system-health';
import StatusIndicator from '@/components/common/StatusIndicator.vue';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';

defineProps<{
  collapsed: boolean;
}>();

const emit = defineEmits<{
  toggleSidebar: [];
}>();

const route = useRoute();
const router = useRouter();
const health = useSystemHealthStore();
const auth = useAuthStore();
const workspaces = useWorkspaceStore();
const pageTitle = computed(() =>
  typeof route.meta.title === 'string' ? route.meta.title : '工作台',
);
const workspaceSelection = computed(() => {
  if (
    ['run-debug', 'agent-workbench'].includes(String(route.name)) &&
    route.query.workspaceId !== undefined
  ) {
    const id = route.query.workspaceId;
    return typeof id === 'string' && workspaces.workspaces.some((entry) => entry.id === id)
      ? id
      : '';
  }
  return workspaces.currentWorkspaceId ?? '';
});

async function handleWorkspaceChange(event: Event): Promise<void> {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  const workspaceId = target.value;
  if (!workspaces.workspaces.some(({ id }) => id === workspaceId)) return;
  if (route.name === 'run-debug' || route.name === 'agent-workbench') {
    const legacyRun = route.query.workspaceId === undefined ? route.query.runId : undefined;
    await router.push({
      name: route.name,
      query: {
        workspaceId,
        ...(route.name === 'run-debug' && typeof legacyRun === 'string'
          ? { runId: legacyRun }
          : {}),
      },
    });
    if (
      router.currentRoute.value.name === 'run-debug' &&
      router.currentRoute.value.query.workspaceId === workspaceId
    )
      workspaces.select(workspaceId);
  } else workspaces.select(workspaceId);
}

async function handleLogout(): Promise<void> {
  try {
    await auth.logout();
  } catch {
    // The login page will show that server-side revocation was not confirmed.
  }
  await router.replace({
    name: 'login',
    ...(auth.sessionError ? { query: { notice: 'logout-error' } } : {}),
  });
}
</script>

<template>
  <header class="app-header">
    <div class="app-header__leading">
      <button
        class="button-icon sidebar-toggle"
        type="button"
        :aria-label="collapsed ? '展开主导航' : '折叠主导航'"
        aria-controls="app-sidebar"
        @click="emit('toggleSidebar')"
      >
        <span aria-hidden="true">☰</span>
      </button>
      <div class="header-breadcrumbs" aria-label="面包屑">
        <span class="header-breadcrumbs__brand" aria-label="AgentFlow Studio">
          <span class="header-brand-mark" aria-hidden="true">AF</span>
          <span class="header-breadcrumbs__parent">AgentFlow Studio</span>
        </span>
        <span class="header-breadcrumbs__separator" aria-hidden="true">/</span>
        <span class="header-breadcrumbs__current" aria-current="page">{{ pageTitle }}</span>
      </div>
    </div>

    <div class="app-header__actions">
      <label v-if="workspaces.workspaces.length" class="header-workspace">
        <span class="visually-hidden">当前工作空间</span>
        <select
          :value="workspaceSelection"
          aria-label="切换工作空间"
          @change="handleWorkspaceChange"
        >
          <option v-if="!workspaceSelection" value="" disabled>请选择工作空间</option>
          <option
            v-for="workspace in workspaces.workspaces"
            :key="workspace.id"
            :value="workspace.id"
          >
            {{ workspace.name }} · {{ workspace.role.toUpperCase() }}
          </option>
        </select>
      </label>
      <button
        class="header-health-button"
        type="button"
        :disabled="health.isRefreshing"
        :aria-label="`系统状态：${health.overallStatus}。点击重新检查`"
        @click="health.refresh()"
      >
        <span class="header-health-button__caption">系统状态</span>
        <StatusIndicator :status="health.overallStatus" />
      </button>
      <span class="header-user-state" :title="auth.user?.email">
        {{ auth.user?.displayName || auth.user?.email }}
      </span>
      <button class="header-logout" type="button" @click="handleLogout">退出</button>
    </div>
  </header>
</template>
