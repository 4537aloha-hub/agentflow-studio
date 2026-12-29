<script setup lang="ts">
import GeometricBadge from '@/components/ui/GeometricBadge.vue';

withDefaults(
  defineProps<{
    title?: string;
    description: string;
    retryLabel?: string;
    actionLabel?: string | undefined;
  }>(),
  { title: '暂时无法获取信息', retryLabel: '重试', actionLabel: undefined },
);

const emit = defineEmits<{
  retry: [];
  action: [];
}>();

function handleClick() {
  emit('retry');
  emit('action');
}
</script>

<template>
  <div class="error-state" role="alert">
    <div class="error-state__lead">
      <GeometricBadge icon="alert" tone="rose" size="sm" />
      <div class="error-state__copy">
        <h3 class="error-state__title">{{ title }}</h3>
        <p class="error-state__description">{{ description }}</p>
      </div>
    </div>
    <button class="button button--secondary" type="button" @click="handleClick">
      {{ actionLabel ?? retryLabel }}
    </button>
  </div>
</template>
