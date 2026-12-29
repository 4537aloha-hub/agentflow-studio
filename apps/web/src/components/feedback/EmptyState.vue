<script setup lang="ts">
import AppIcon from '@/components/ui/AppIcon.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';

withDefaults(
  defineProps<{
    title: string;
    description: string;
    compact?: boolean;
    icon?: AppIconName;
    tone?: 'indigo' | 'amber' | 'mint' | 'blue' | 'rose';
  }>(),
  { compact: false, icon: 'layers', tone: 'indigo' },
);
</script>

<template>
  <div class="empty-state" :class="{ 'empty-state--compact': compact }">
    <div class="empty-state__badge" :class="`empty-state__badge--${tone}`" aria-hidden="true">
      <AppIcon :name="icon" :size="compact ? 24 : 28" />
    </div>
    <h3 class="empty-state__title">{{ title }}</h3>
    <p class="empty-state__description">{{ description }}</p>
    <div v-if="$slots.actions" class="empty-state__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.empty-state__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 16px;
  border: 1px solid transparent;
  box-shadow: 0 4px 12px -4px rgba(24, 24, 27, 0.08);
}

.empty-state--compact .empty-state__badge {
  width: 48px;
  height: 48px;
  border-radius: 14px;
}

.empty-state__badge--indigo {
  background: #eef2ff;
  border-color: #e0e7ff;
  color: #4f46e5;
}

.empty-state__badge--blue {
  background: #eff6ff;
  border-color: #dbeafe;
  color: #2563eb;
}

.empty-state__badge--amber {
  background: #fef3c7;
  border-color: #fde68a;
  color: #d97706;
}

.empty-state__badge--mint {
  background: #ecfdf5;
  border-color: #d1fae5;
  color: #059669;
}

.empty-state__badge--rose {
  background: #fff1f2;
  border-color: #ffe4e6;
  color: #e11d48;
}

.empty-state__actions {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
</style>
