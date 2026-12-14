<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string;
    description: string;
    compact?: boolean;
  }>(),
  { compact: false },
);
</script>

<template>
  <div class="empty-state" :class="{ 'empty-state--compact': compact }">
    <span class="empty-state__marker" aria-hidden="true">—</span>
    <h3 class="empty-state__title">{{ title }}</h3>
    <p class="empty-state__description">{{ description }}</p>
  </div>
</template>
