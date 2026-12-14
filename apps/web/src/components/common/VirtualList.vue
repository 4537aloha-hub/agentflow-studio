<script setup lang="ts" generic="T">
import { computed, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    items: readonly T[];
    itemHeight: number;
    height: number;
    overscan?: number;
    getKey: (item: T, index: number) => string | number;
  }>(),
  {
    overscan: 6,
  },
);

const container = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
let rafId: number | null = null;

const totalHeight = computed(() => props.items.length * props.itemHeight);

const range = computed(() => {
  const count = props.items.length;
  if (count === 0) return { start: 0, end: 0 };
  const visibleCount = Math.ceil(props.height / props.itemHeight);
  const start = Math.max(0, Math.floor(scrollTop.value / props.itemHeight) - props.overscan);
  const end = Math.min(count, start + visibleCount + props.overscan * 2);
  return { start, end };
});

const visibleEntries = computed(() => {
  const { start, end } = range.value;
  const slice: Array<{ item: T; index: number; key: string | number }> = [];
  for (let index = start; index < end; index += 1) {
    const item = props.items[index]!;
    slice.push({ item, index, key: props.getKey(item, index) });
  }
  return slice;
});

const offsetTop = computed(() => range.value.start * props.itemHeight);

function syncScrollTop() {
  rafId = null;
  if (!container.value) return;
  scrollTop.value = container.value.scrollTop;
}

function onScroll() {
  if (rafId !== null) return;
  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(syncScrollTop);
  } else {
    syncScrollTop();
  }
}

watch(
  () => props.items.length,
  () => {
    const maxScroll = Math.max(0, totalHeight.value - props.height);
    if (scrollTop.value > maxScroll) {
      scrollTop.value = maxScroll;
      if (container.value) container.value.scrollTop = maxScroll;
    }
  },
);

onBeforeUnmount(() => {
  if (rafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
});
</script>

<template>
  <div
    ref="container"
    class="virtual-list"
    :style="{ height: `${height}px` }"
    @scroll.passive="onScroll"
  >
    <div class="virtual-list__spacer" :style="{ height: `${totalHeight}px` }">
      <div
        class="virtual-list__viewport"
        :style="{ transform: `translate3d(0, ${offsetTop}px, 0)` }"
      >
        <div
          v-for="entry in visibleEntries"
          :key="entry.key"
          class="virtual-list__row"
          :style="{ height: `${itemHeight}px` }"
        >
          <slot :item="entry.item" :index="entry.index" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.virtual-list {
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  contain: strict;
}
.virtual-list__spacer {
  position: relative;
  width: 100%;
}
.virtual-list__viewport {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  will-change: transform;
}
.virtual-list__row {
  box-sizing: border-box;
}
</style>
