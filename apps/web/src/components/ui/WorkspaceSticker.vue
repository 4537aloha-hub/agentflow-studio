<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    seed: string;
    size?: number | undefined;
    radius?: number | undefined;
  }>(),
  {
    size: 24,
    radius: undefined,
  },
);

const resolvedRadius = computed(() =>
  props.radius !== undefined ? props.radius : Math.round(props.size * 0.28),
);
</script>

<template>
  <span
    class="ws-sticker"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: `${resolvedRadius}px`,
    }"
    aria-hidden="true"
  >
    <svg class="ws-sticker__svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="4.5" y="4.5" width="7" height="7" rx="2" fill="#18181B" />
      <rect x="13" y="4.5" width="6.5" height="6.5" rx="2" fill="#18181B" fill-opacity="0.32" />
      <rect x="4.5" y="13" width="6.5" height="6.5" rx="2" fill="#18181B" fill-opacity="0.32" />
      <rect x="12.5" y="12.5" width="7" height="7" rx="2" fill="#18181B" fill-opacity="0.72" />
    </svg>
  </span>
</template>

<style scoped>
.ws-sticker {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
  background: #f4f4f5;
  border: 1px solid rgba(24, 24, 27, 0.08);
  box-sizing: border-box;
}

.ws-sticker__svg {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
