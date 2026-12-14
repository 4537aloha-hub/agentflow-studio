<script setup lang="ts">
withDefaults(defineProps<{ message?: string }>(), { message: '正在加载…' });
</script>

<template>
  <div class="loading-state" role="status" aria-live="polite">
    <span class="loading-state__spinner" aria-hidden="true" />
    <span>{{ message }}</span>
  </div>
</template>
