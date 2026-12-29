<script setup lang="ts">
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import type { BadgeTone } from '@/components/ui/GeometricBadge.vue';

defineProps<{
  title: string;
  description?: string;
  icon?: AppIconName;
  tone?: BadgeTone;
}>();
</script>

<template>
  <header class="page-header">
    <div class="page-header__lead">
      <GeometricBadge v-if="icon" :icon="icon" :tone="tone ?? 'blue'" size="lg" />
      <div class="page-header__copy">
        <h1 class="page-header__title">{{ title }}</h1>
        <p v-if="description" class="page-header__description">{{ description }}</p>
      </div>
    </div>
    <div v-if="$slots.actions" class="page-header__actions">
      <slot name="actions" />
    </div>
  </header>
</template>
