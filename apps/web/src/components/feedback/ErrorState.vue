<script setup lang="ts">
withDefaults(
  defineProps<{
    title?: string;
    description: string;
    retryLabel?: string;
  }>(),
  { title: '暂时无法获取信息', retryLabel: '重试' },
);

const emit = defineEmits<{
  retry: [];
}>();
</script>

<template>
  <div class="error-state" role="alert">
    <div class="error-state__copy">
      <h3 class="error-state__title">{{ title }}</h3>
      <p class="error-state__description">{{ description }}</p>
    </div>
    <button class="button button--secondary" type="button" @click="emit('retry')">
      {{ retryLabel }}
    </button>
  </div>
</template>
