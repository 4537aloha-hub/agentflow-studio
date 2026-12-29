<script setup lang="ts">
import { useRoute } from 'vue-router';
import AppIcon from './AppIcon.vue';
import type { AppIconName } from './AppIcon.vue';

const emit = defineEmits<{
  openCommandPalette: [];
}>();

const route = useRoute();

interface DockItem {
  id: string;
  label: string;
  to: string;
  icon: AppIconName;
  tone: 'blue' | 'violet' | 'green' | 'amber' | 'rose' | 'teal' | 'neutral';
  match: (path: string) => boolean;
}

const dockItems: DockItem[] = [
  {
    id: 'canvas',
    label: '空间画布',
    to: '/',
    icon: 'canvas',
    tone: 'blue',
    match: (path) => path.startsWith('/workflows'),
  },
  {
    id: 'apps-knowledge',
    label: '智能体与知识',
    to: '/applications',
    icon: 'apps',
    tone: 'violet',
    match: (path) => path.startsWith('/applications') || path.startsWith('/knowledge'),
  },
  {
    id: 'agent',
    label: '对话实验舱',
    to: '/agent',
    icon: 'agent',
    tone: 'teal',
    match: (path) => path.startsWith('/agent'),
  },
  {
    id: 'tools-models',
    label: '工具与模型',
    to: '/tools',
    icon: 'tools',
    tone: 'amber',
    match: (path) => path.startsWith('/tools') || path.startsWith('/models'),
  },
  {
    id: 'runs',
    label: '运行调试',
    to: '/runs',
    icon: 'runs',
    tone: 'green',
    match: (path) => path.startsWith('/runs'),
  },
  {
    id: 'analytics',
    label: '运行分析',
    to: '/analytics',
    icon: 'analytics',
    tone: 'rose',
    match: (path) => path.startsWith('/analytics'),
  },
  {
    id: 'workspace-members',
    label: '空间与成员',
    to: '/settings/workspace',
    icon: 'workspace',
    tone: 'neutral',
    match: (path) => path.startsWith('/settings'),
  },
];
</script>

<template>
  <nav class="floating-dock-wrap" aria-label="主空间悬浮导航坞">
    <div class="floating-dock">
      <div class="floating-dock__items">
        <RouterLink
          v-for="item in dockItems"
          :key="item.id"
          :to="item.to"
          class="dock-item"
          :class="[`dock-item--${item.tone}`, { 'dock-item--active': item.match(route.path) }]"
          :aria-current="item.match(route.path) ? 'page' : undefined"
          :aria-label="item.label"
          :title="item.label"
        >
          <span class="dock-item__icon" aria-hidden="true">
            <AppIcon :name="item.icon" :size="18" />
          </span>
          <span class="dock-item__label">{{ item.label }}</span>
          <span v-if="item.match(route.path)" class="dock-item__indicator" aria-hidden="true" />
        </RouterLink>
      </div>

      <span class="floating-dock__divider" aria-hidden="true" />

      <button
        type="button"
        class="dock-cmd-btn"
        aria-label="打开全局指令面板（Ctrl+K 或 Cmd+K）"
        title="全局指令面板（⌘K / Ctrl+K）"
        @click="emit('openCommandPalette')"
      >
        <AppIcon name="command" :size="16" />
        <span class="dock-cmd-btn__kbd">⌘K</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.floating-dock-wrap {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 18px;
  z-index: 45;
  display: flex;
  justify-content: center;
  padding: 0 16px;
  pointer-events: none;
}

.floating-dock {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  padding: 7px 10px;
  border: 1px solid rgba(231, 229, 228, 0.92);
  border-radius: 26px;
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  box-shadow: var(--af-shadow-dock);
  pointer-events: auto;
  overflow-x: auto;
  scrollbar-width: none;
}

.floating-dock::-webkit-scrollbar {
  display: none;
}

.floating-dock__items {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dock-item {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  border-radius: 18px;
  color: var(--af-color-text-muted);
  font-size: 12.5px;
  font-weight: var(--af-font-weight-semibold);
  text-decoration: none;
  white-space: nowrap;
  transition:
    transform 240ms var(--af-ease-spring),
    background-color 160ms ease,
    color 160ms ease;
}

.dock-item:hover {
  transform: translateY(-2px);
  background: var(--af-color-surface-muted);
  color: var(--af-color-text);
}

.dock-item__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.dock-item--active {
  transform: translateY(-2px) scale(1.03);
  color: var(--af-color-text);
}

.dock-item--blue.dock-item--active {
  background: #eff6ff;
  color: #2563eb;
}

.dock-item--violet.dock-item--active {
  background: #f5f3ff;
  color: #7c3aed;
}

.dock-item--teal.dock-item--active {
  background: #f0fdfa;
  color: #0d9488;
}

.dock-item--amber.dock-item--active {
  background: #fffbeb;
  color: #d97706;
}

.dock-item--green.dock-item--active {
  background: #ecfdf5;
  color: #059669;
}

.dock-item--rose.dock-item--active {
  background: #fff1f2;
  color: #e11d48;
}

.dock-item--neutral.dock-item--active {
  background: #f4f4f5;
  color: #18181b;
}

.dock-item__indicator {
  position: absolute;
  left: 50%;
  bottom: 2px;
  width: 14px;
  height: 3px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: currentColor;
}

.floating-dock__divider {
  width: 1px;
  height: 24px;
  flex-shrink: 0;
  background: var(--af-color-border);
}

.dock-cmd-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 11px;
  border: 1px solid var(--af-color-border);
  border-bottom: 3px solid var(--af-color-border-strong);
  border-radius: 16px;
  background: #18181b;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 160ms var(--af-ease-spring),
    border-bottom-width 120ms ease,
    background-color 140ms ease;
}

.dock-cmd-btn:hover {
  background: #27272a;
}

.dock-cmd-btn:active {
  transform: translateY(2px);
  border-bottom-width: 1px;
}

.dock-cmd-btn__kbd {
  font-family: var(--af-font-mono);
  font-size: 11px;
  letter-spacing: 0.02em;
}

@media (max-width: 1080px) {
  .dock-item {
    padding: 9px 11px;
  }

  .dock-item__label {
    display: none;
  }
}

@media (max-width: 640px) {
  .floating-dock-wrap {
    bottom: 10px;
    padding: 0 8px;
  }
}
</style>
