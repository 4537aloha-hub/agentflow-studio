<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import type { AppIconName } from './AppIcon.vue';

export type BadgeTone =
  'blue' | 'violet' | 'green' | 'amber' | 'rose' | 'teal' | 'orange' | 'neutral';

withDefaults(
  defineProps<{
    icon?: AppIconName | undefined;
    tone?: BadgeTone;
    size?: 'xs' | 'sm' | 'md' | 'lg';
  }>(),
  {
    icon: undefined,
    tone: 'blue',
    size: 'md',
  },
);
</script>

<template>
  <span class="geometric-badge" :class="[`geometric-badge--${tone}`, `geometric-badge--${size}`]">
    <AppIcon
      v-if="icon"
      :name="icon"
      :size="size === 'lg' ? 22 : size === 'md' ? 18 : size === 'sm' ? 15 : 13"
    />
    <slot v-else />
  </span>
</template>

<style scoped>
.geometric-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid transparent;
  transition: transform 220ms var(--af-ease-spring);
}

.geometric-badge--xs {
  width: 24px;
  height: 24px;
  border-radius: 8px;
}

.geometric-badge--sm {
  width: 30px;
  height: 30px;
  border-radius: 10px;
}

.geometric-badge--md {
  width: 38px;
  height: 38px;
  border-radius: 12px;
}

.geometric-badge--lg {
  width: 46px;
  height: 46px;
  border-radius: 14px;
}

.geometric-badge--blue {
  background: #ebf0f4;
  border-color: rgba(24, 24, 27, 0.06);
  color: #3b5368;
}

.geometric-badge--violet {
  background: #f4f4f5;
  border-color: #e4e4e7;
  color: #3f3f46;
}

.geometric-badge--green {
  background: #eceeeb;
  border-color: rgba(24, 24, 27, 0.06);
  color: #3b5244;
}

.geometric-badge--amber {
  background: #f4f4f5;
  border-color: #e4e4e7;
  color: #3f3f46;
}

.geometric-badge--rose {
  background: #f5ece8;
  border-color: rgba(24, 24, 27, 0.06);
  color: #9a4d38;
}

.geometric-badge--teal {
  background: #ebf0f4;
  border-color: rgba(24, 24, 27, 0.06);
  color: #3b5368;
}

.geometric-badge--orange {
  background: #f5ece8;
  border-color: rgba(24, 24, 27, 0.06);
  color: #9a4d38;
}

.geometric-badge--neutral {
  background: #f4f4f5;
  border-color: #e4e4e7;
  color: #3f3f46;
}
</style>
