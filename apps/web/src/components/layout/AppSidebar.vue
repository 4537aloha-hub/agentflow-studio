<script setup lang="ts">
import { useWorkspaceStore } from '@/stores/workspaces';
import { useRoute } from 'vue-router';

withDefaults(
  defineProps<{
    collapsed?: boolean;
    mobileOpen?: boolean;
  }>(),
  { collapsed: false, mobileOpen: false },
);

const emit = defineEmits<{
  closeMobile: [];
}>();

const workspaces = useWorkspaceStore();
const route = useRoute();

function roleLabel(role: string | undefined): string {
  if (role === 'owner') return '所有者';
  if (role === 'editor') return '编辑者';
  if (role === 'viewer') return '只读成员';
  return '未选择工作空间';
}

const navigationGroups = [
  {
    label: '构建',
    items: [
      { label: '工作台', mark: '工', to: '/', available: true },
      { label: 'AI 应用', mark: 'AI', to: '/applications', available: true },
      { label: '工作流', mark: '流', to: '/workflows', available: true },
      { label: 'Agent 会话', mark: 'AG', to: '/agent', available: true },
      { label: '知识库', mark: '库', to: '/knowledge', available: true },
    ],
  },
  {
    label: '运行与配置',
    items: [
      { label: '模型管理', mark: '模', to: '/models', available: true },
      { label: '工具与 MCP', mark: '工', to: '/tools', available: true },
      { label: '运行调试', mark: '调', to: '/runs', available: true },
      { label: '运行分析', mark: '析', to: '/analytics', available: true },
    ],
  },
];
</script>

<template>
  <aside
    class="app-sidebar"
    :class="{ 'app-sidebar--collapsed': collapsed, 'app-sidebar--mobile-open': mobileOpen }"
    aria-label="主导航"
  >
    <div class="sidebar-brand-row">
      <RouterLink class="sidebar-brand" to="/" @click="emit('closeMobile')">
        <span class="brand-mark" aria-hidden="true">AF</span>
        <span class="sidebar-brand__name">AgentFlow Studio</span>
      </RouterLink>
      <button
        class="sidebar-close button-icon"
        type="button"
        aria-label="关闭导航"
        @click="emit('closeMobile')"
      >
        ×
      </button>
    </div>

    <nav class="sidebar-navigation" aria-label="平台模块">
      <div v-for="group in navigationGroups" :key="group.label" class="sidebar-group">
        <h2 class="sidebar-group__label">{{ group.label }}</h2>
        <div class="sidebar-group__items">
          <template v-for="item in group.items" :key="item.label">
            <RouterLink
              v-if="item.available && item.to"
              class="sidebar-item"
              :to="item.to"
              exact-active-class="sidebar-item--active"
              :class="{
                'sidebar-item--active':
                  (item.to === '/applications' && route.path.startsWith('/applications')) ||
                  (item.to === '/workflows' && route.path.startsWith('/workflows')) ||
                  (item.to === '/agent' && route.path.startsWith('/agent')) ||
                  (item.to === '/knowledge' && route.path.startsWith('/knowledge')) ||
                  (item.to === '/models' && route.path.startsWith('/models')) ||
                  (item.to === '/tools' && route.path.startsWith('/tools')) ||
                  (item.to === '/analytics' && route.path.startsWith('/analytics')),
              }"
              :aria-label="item.label"
              @click="emit('closeMobile')"
            >
              <span class="sidebar-item__mark" aria-hidden="true">{{ item.mark }}</span>
              <span class="sidebar-item__label">{{ item.label }}</span>
            </RouterLink>
            <div
              v-else
              class="sidebar-item sidebar-item--disabled"
              aria-disabled="true"
              :aria-label="`${item.label}，待开发`"
            >
              <span class="sidebar-item__mark" aria-hidden="true">{{ item.mark }}</span>
              <span class="sidebar-item__label">{{ item.label }}</span>
              <span class="sidebar-item__pending">待开发</span>
            </div>
          </template>
        </div>
      </div>
    </nav>

    <div class="sidebar-workspace">
      <span class="sidebar-workspace__mark" aria-hidden="true">W</span>
      <div class="sidebar-workspace__copy">
        <span class="sidebar-workspace__label">{{
          workspaces.currentWorkspace?.name ?? '工作空间'
        }}</span>
        <span class="sidebar-workspace__status">{{
          roleLabel(workspaces.currentWorkspace?.role)
        }}</span>
      </div>
    </div>
    <RouterLink
      class="sidebar-settings"
      to="/settings/workspace"
      exact-active-class="sidebar-item--active"
      aria-label="工作空间设置"
      @click="emit('closeMobile')"
    >
      <span class="sidebar-item__mark" aria-hidden="true">设</span>
      <span class="sidebar-item__label">工作空间设置</span>
    </RouterLink>
    <RouterLink
      class="sidebar-settings"
      to="/settings/members"
      exact-active-class="sidebar-item--active"
      aria-label="成员管理"
      @click="emit('closeMobile')"
    >
      <span class="sidebar-item__mark" aria-hidden="true">员</span>
      <span class="sidebar-item__label">成员管理</span>
    </RouterLink>
  </aside>
</template>
