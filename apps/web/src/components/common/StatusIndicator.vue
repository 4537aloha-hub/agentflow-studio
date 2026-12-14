<script setup lang="ts">
import { computed } from 'vue';
import type { HealthCheckStatus } from '@/api/health';

const props = defineProps<{
  status: HealthCheckStatus;
  label?: string;
}>();

const statusLabel = computed(() => {
  if (props.label) return props.label;
  const labels: Record<HealthCheckStatus, string> = {
    loading: '检查中',
    available: '正常',
    unavailable: '不可用',
    error: '请求失败',
  };
  return labels[props.status];
});
</script>

<template>
  <span class="status-indicator" :class="`status-indicator--${status}`">
    <span class="status-indicator__dot" aria-hidden="true" />
    <span>{{ statusLabel }}</span>
  </span>
</template>
