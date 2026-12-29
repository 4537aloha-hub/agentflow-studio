<script setup lang="ts">
import AppIcon from '@/components/ui/AppIcon.vue';

defineProps<{
  active: 'models' | 'tools';
}>();
</script>

<template>
  <div class="resource-subnav-bar" aria-label="模型与工具切换">
    <nav class="resource-subnav-tabs" aria-label="模型与工具切换">
      <RouterLink
        to="/models"
        class="resource-subnav-tab"
        :class="{ 'is-active': active === 'models' }"
        :aria-current="active === 'models' ? 'page' : undefined"
      >
        <AppIcon name="models" :size="15" />
        <span>模型供应商</span>
      </RouterLink>
      <RouterLink
        to="/tools"
        class="resource-subnav-tab"
        :class="{ 'is-active': active === 'tools' }"
        :aria-current="active === 'tools' ? 'page' : undefined"
      >
        <AppIcon name="tools" :size="15" />
        <span>MCP 与受控工具</span>
      </RouterLink>
    </nav>

    <div class="resource-subnav-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.resource-subnav-bar {
  position: relative;
  max-width: 1180px;
  width: 100%;
  height: 44px;
  margin: 0 auto 22px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.resource-subnav-tabs {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px;
  background: transparent;
  white-space: nowrap;
  filter: var(--paper-drop-sm);
}

.resource-subnav-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  clip-path: var(--clip-torn-btn);
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink-muted, #6c665d);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 140ms ease,
    color 140ms ease;
}

.resource-subnav-tab:hover:not(.is-active) {
  color: var(--paper-ink, #23211e);
  background: #ffffff;
  transform: translateY(-1.5px) rotate(-0.4deg);
}

.resource-subnav-tab.is-active {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-weight: 600;
}

.resource-subnav-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

@media (max-width: 680px) {
  .resource-subnav-bar {
    height: auto;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
  }

  .resource-subnav-tabs {
    position: static;
    transform: none;
  }
}
</style>
