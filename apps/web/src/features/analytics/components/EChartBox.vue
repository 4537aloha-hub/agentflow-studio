<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const props = withDefaults(
  defineProps<{
    option: EChartsCoreOption;
    height?: string;
    ariaLabel?: string;
  }>(),
  {
    height: '280px',
    ariaLabel: '分析图表',
  },
);

const container = ref<HTMLDivElement | null>(null);
let chart: EChartsType | null = null;
let resizeObserver: ResizeObserver | null = null;

function canRenderCanvas(): boolean {
  if (typeof window === 'undefined' || !container.value) return false;
  if (typeof HTMLCanvasElement === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    return typeof probe.getContext === 'function' && probe.getContext('2d') !== null;
  } catch {
    return false;
  }
}

function renderChart() {
  if (!container.value || !canRenderCanvas()) return;
  if (!chart) {
    chart = echarts.init(container.value, undefined, { renderer: 'canvas' });
  }
  chart.setOption(props.option, { notMerge: true });
}

onMounted(() => {
  renderChart();
  if (container.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      chart?.resize();
    });
    resizeObserver.observe(container.value);
  }
});

watch(
  () => props.option,
  () => {
    renderChart();
  },
  { deep: true },
);

onUnmounted(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  chart?.dispose();
  chart = null;
});
</script>

<template>
  <div ref="container" class="echart-box" :style="{ height }" role="img" :aria-label="ariaLabel" />
</template>

<style scoped lang="scss">
.echart-box {
  width: 100%;
  min-height: 220px;
}
</style>
