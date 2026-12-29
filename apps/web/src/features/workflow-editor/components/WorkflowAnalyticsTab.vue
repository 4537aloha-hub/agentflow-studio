<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type {
  AnalyticsErrorLogPage,
  AnalyticsOverview,
  AnalyticsRange,
  AnalyticsTrendPoint,
} from '@agentflow/shared-types';
import { getAnalyticsOverview, listAnalyticsErrorLogs } from '@/api/analytics';
import LoadingState from '@/components/feedback/LoadingState.vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import type { AppIconName } from '@/components/ui/AppIcon.vue';
import GeometricBadge from '@/components/ui/GeometricBadge.vue';
import type { BadgeTone } from '@/components/ui/GeometricBadge.vue';
import { getNodeTheme } from '../theme/NODE_THEME_MAP';

const props = defineProps<{
  workspaceId: string;
  workflowId: string;
}>();

const emit = defineEmits<{
  inspectRun: [runId: string];
}>();

const range = ref<AnalyticsRange>('7d');
const loading = ref(false);
const overview = ref<AnalyticsOverview | null>(null);
const errorLogs = ref<AnalyticsErrorLogPage | null>(null);
const hoveredPoint = ref<AnalyticsTrendPoint | null>(null);

const rangeTabs: readonly { value: AnalyticsRange; label: string }[] = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部时间' },
];

const placeholderBarHeights = [34, 58, 42, 74, 50, 82, 46];

async function refresh() {
  loading.value = true;
  try {
    const [ov, logs] = await Promise.all([
      getAnalyticsOverview(props.workspaceId, {
        range: range.value,
        workflowId: props.workflowId,
      }),
      listAnalyticsErrorLogs(props.workspaceId, {
        range: range.value,
        workflowId: props.workflowId,
        page: 1,
        pageSize: 15,
      }),
    ]);
    overview.value = ov;
    errorLogs.value = logs;
  } catch {
    overview.value = null;
    errorLogs.value = null;
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.workspaceId, props.workflowId, range.value] as const,
  () => void refresh(),
  { immediate: true },
);

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--s';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

function formatUpdatedTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `更新于 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function nodeVisualMeta(nodeType: string): {
  label: string;
  color: string;
  icon: AppIconName;
  tone: BadgeTone;
} {
  const theme = getNodeTheme(nodeType);
  const key = nodeType.replace('core.', '');
  const shortLabelMap: Record<string, string> = {
    start: 'Start',
    end: 'End',
    agent: 'Agent',
    llm: 'LLM',
    condition: 'Condition',
    http_request: 'HTTP',
    template: 'Template',
    knowledge_retrieval: 'Knowledge',
  };
  return {
    label: shortLabelMap[key] ?? theme.label,
    color: theme.color,
    icon: theme.icon,
    tone: theme.tone,
  };
}

const hasData = computed(() => Boolean(overview.value && overview.value.state !== 'no_data'));

const trendBars = computed(() => {
  const points = overview.value?.trend ?? [];
  if (!points.length || !hasData.value) return [];
  const maxRuns = Math.max(1, ...points.map((p) => p.totalRuns));
  return points.slice(-14).map((point) => {
    const totalPct = Math.max(8, Math.round((point.totalRuns / maxRuns) * 100));
    const okRatio = point.totalRuns > 0 ? point.succeededRuns / point.totalRuns : 0;
    const failRatio = point.totalRuns > 0 ? point.failedRuns / point.totalRuns : 0;
    return {
      point,
      totalPct,
      okHeightPct: Math.round(totalPct * okRatio),
      failHeightPct: Math.round(totalPct * failRatio),
    };
  });
});

const nodeShares = computed(() => {
  const list = overview.value?.nodeHotspots ?? [];
  const totalWeight = list.reduce(
    (sum, item) => sum + (item.avgDurationMs ?? 0) * Math.max(1, item.executions),
    0,
  );
  if (!list.length || totalWeight <= 0) return [];
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  let accumulated = 0;

  return [...list]
    .sort(
      (a, b) =>
        (b.avgDurationMs ?? 0) * Math.max(1, b.executions) -
        (a.avgDurationMs ?? 0) * Math.max(1, a.executions),
    )
    .slice(0, 5)
    .map((item) => {
      const weight = (item.avgDurationMs ?? 0) * Math.max(1, item.executions);
      const ratio = weight / totalWeight;
      const dash = ratio * circumference;
      const offset = -accumulated;
      accumulated += dash;
      const meta = nodeVisualMeta(item.nodeType);
      return {
        nodeType: item.nodeType,
        label: meta.label,
        color: meta.color,
        pct: Math.round(ratio * 100),
        dasharray: `${dash} ${circumference - dash}`,
        dashoffset: offset,
      };
    });
});

const slowNodes = computed(() => {
  const list = [...(overview.value?.nodeHotspots ?? [])].sort(
    (a, b) => (b.avgDurationMs ?? 0) - (a.avgDurationMs ?? 0),
  );
  const maxMs = Math.max(1, ...list.map((item) => item.avgDurationMs ?? 0));
  return list.slice(0, 5).map((item) => ({
    ...item,
    meta: nodeVisualMeta(item.nodeType),
    pct: Math.max(8, Math.round(((item.avgDurationMs ?? 0) / maxMs) * 100)),
  }));
});
</script>

<template>
  <div class="wf-analytics-tab">
    <!-- 顶部时间筛选栏（纯白浮起胶囊激活态，消除双黑撞车） -->
    <div class="wf-analytics-bar">
      <div class="wf-range-slot" role="group" aria-label="统计时间范围">
        <button
          v-for="tab in rangeTabs"
          :key="tab.value"
          type="button"
          class="wf-range-pill"
          :class="{ 'wf-range-pill--active': range === tab.value }"
          @click="range = tab.value"
        >
          {{ tab.label }}
        </button>
      </div>

      <div class="wf-analytics-bar__right">
        <span v-if="overview?.generatedAt" class="wf-scope-hint mono">
          {{ formatUpdatedTime(overview.generatedAt) }}
        </span>
        <button type="button" class="wf-refresh-btn" :disabled="loading" @click="refresh">
          <AppIcon name="refresh" :size="14" />
          <span>刷新</span>
        </button>
      </div>
    </div>

    <LoadingState v-if="loading && !overview" message="正在聚合当前工作流指标…" />

    <template v-else-if="overview">
      <!-- 第 1 层：4 张紧凑马卡龙渐变光晕 KPI 指标卡 -->
      <div class="wf-kpi-grid">
        <article class="wf-kpi-card wf-kpi-card--indigo">
          <div class="wf-kpi-card__top">
            <span class="wf-kpi-card__label">运行次数</span>
            <span class="wf-kpi-badge wf-kpi-badge--indigo">
              <AppIcon name="pulse" :size="18" />
            </span>
          </div>
          <div class="wf-kpi-card__value-row">
            <strong class="tabular-nums" :class="{ 'wf-kpi-muted': !hasData }">
              {{ hasData ? overview.summary.totalRuns : 0 }}
            </strong>
            <span v-if="hasData" class="wf-kpi-mini-pill">
              成功 {{ overview.summary.succeededRuns }} · 失败 {{ overview.summary.failedRuns }}
            </span>
          </div>
          <p class="wf-kpi-card__sub">
            {{ hasData ? '当前周期累计触发' : '等待首次试运行' }}
          </p>
        </article>

        <article class="wf-kpi-card wf-kpi-card--mint">
          <div class="wf-kpi-card__top">
            <span class="wf-kpi-card__label">成功率</span>
            <span class="wf-kpi-badge wf-kpi-badge--mint">
              <AppIcon name="check" :size="18" />
            </span>
          </div>
          <div class="wf-kpi-card__value-row">
            <strong
              class="tabular-nums"
              :class="{ 'wf-kpi-muted': !hasData || overview.summary.successRate === null }"
            >
              {{
                !hasData || overview.summary.successRate === null
                  ? '--%'
                  : `${(overview.summary.successRate * 100).toFixed(1)}%`
              }}
            </strong>
            <span v-if="hasData && overview.summary.terminalRuns > 0" class="wf-kpi-mini-pill">
              {{ overview.summary.succeededRuns }} / {{ overview.summary.terminalRuns }}
            </span>
          </div>
          <p class="wf-kpi-card__sub">成功 / 总运行</p>
        </article>

        <article class="wf-kpi-card wf-kpi-card--violet">
          <div class="wf-kpi-card__top">
            <span class="wf-kpi-card__label">平均耗时</span>
            <span class="wf-kpi-badge wf-kpi-badge--violet">
              <AppIcon name="clock" :size="18" />
            </span>
          </div>
          <div class="wf-kpi-card__value-row">
            <strong class="tabular-nums" :class="{ 'wf-kpi-muted': !hasData }">
              {{ hasData ? formatDuration(overview.summary.avgDurationMs) : '--s' }}
            </strong>
            <span
              v-if="hasData && overview.summary.p95DurationMs !== null"
              class="wf-kpi-mini-pill"
            >
              P95 {{ formatDuration(overview.summary.p95DurationMs) }}
            </span>
          </div>
          <p class="wf-kpi-card__sub">平均单次耗时</p>
        </article>

        <article class="wf-kpi-card wf-kpi-card--amber">
          <div class="wf-kpi-card__top">
            <span class="wf-kpi-card__label">Token 消耗</span>
            <span class="wf-kpi-badge wf-kpi-badge--amber">
              <AppIcon name="sparkles" :size="18" />
            </span>
          </div>
          <div class="wf-kpi-card__value-row">
            <strong class="tabular-nums" :class="{ 'wf-kpi-muted': !hasData }">
              {{ hasData ? overview.usage.totalTokens.toLocaleString('zh-CN') : 0 }}
            </strong>
            <span v-if="hasData && overview.usage.totalTokens > 0" class="wf-kpi-mini-pill">
              入 {{ overview.usage.totalPromptTokens }} · 出
              {{ overview.usage.totalCompletionTokens }}
            </span>
          </div>
          <p class="wf-kpi-card__sub">累计输入与输出</p>
        </article>
      </div>

      <!-- 第 2 层：核心图表层（8 列运行走势 + 4 列节点耗时占比） -->
      <div class="wf-charts-grid">
        <section class="wf-bento-card wf-chart-card--trend">
          <div class="wf-card-head">
            <h3>运行走势图</h3>
            <div v-if="hoveredPoint" class="wf-trend-tooltip mono">
              <span>{{ hoveredPoint.label }}</span>
              <span>{{ hoveredPoint.totalRuns }} 次</span>
              <span v-if="hoveredPoint.successRate !== null">
                {{ Math.round(hoveredPoint.successRate * 100) }}%
              </span>
              <span>{{ formatDuration(hoveredPoint.avgDurationMs) }}</span>
            </div>
          </div>

          <div v-if="trendBars.length" class="wf-trend-stage">
            <div class="wf-trend-gridlines" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div class="wf-trend-bars">
              <div
                v-for="bar in trendBars"
                :key="bar.point.bucket"
                class="wf-trend-bar-col"
                @mouseenter="hoveredPoint = bar.point"
                @mouseleave="hoveredPoint = null"
              >
                <div class="wf-trend-bar-track">
                  <div
                    v-if="bar.failHeightPct > 0"
                    class="wf-trend-seg wf-trend-seg--fail"
                    :style="{ height: `${bar.failHeightPct}%` }"
                  />
                  <div
                    v-if="bar.okHeightPct > 0"
                    class="wf-trend-seg wf-trend-seg--ok"
                    :style="{ height: `${bar.okHeightPct}%` }"
                  />
                </div>
                <span class="wf-trend-label mono">{{ bar.point.label.slice(-5) }}</span>
              </div>
            </div>
          </div>

          <!-- 无数据占位轮廓柱：上下分层，无白底遮罩与重复按钮 -->
          <div v-else class="wf-trend-empty">
            <div class="wf-trend-skeleton-bars" aria-hidden="true">
              <span
                v-for="(h, idx) in placeholderBarHeights"
                :key="idx"
                class="wf-trend-skeleton-bar"
                :style="{ height: `${h}%` }"
              />
            </div>
            <span class="wf-trend-empty__hint">试运行后自动生成运行走势</span>
          </div>
        </section>

        <section class="wf-bento-card wf-chart-card--donut">
          <div class="wf-card-head">
            <h3>节点耗时占比</h3>
          </div>

          <div v-if="nodeShares.length" class="wf-donut-wrap">
            <svg class="wf-donut-svg" viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="38" fill="none" stroke="#f4f4f5" stroke-width="11" />
              <circle
                v-for="seg in nodeShares"
                :key="seg.nodeType"
                cx="50"
                cy="50"
                r="38"
                fill="none"
                :stroke="seg.color"
                stroke-width="11"
                stroke-linecap="round"
                :stroke-dasharray="seg.dasharray"
                :stroke-dashoffset="seg.dashoffset"
                transform="rotate(-90 50 50)"
              />
            </svg>
            <ul class="wf-donut-legend">
              <li v-for="seg in nodeShares" :key="seg.nodeType">
                <span class="wf-donut-dot" :style="{ background: seg.color }" />
                <span class="wf-donut-name">{{ seg.label }}</span>
                <span class="wf-donut-pct mono">{{ seg.pct }}%</span>
              </li>
            </ul>
          </div>

          <div v-else class="wf-donut-empty">
            <svg class="wf-donut-svg" viewBox="0 0 100 100" aria-hidden="true">
              <circle
                cx="50"
                cy="50"
                r="38"
                fill="none"
                stroke="#e4e4e7"
                stroke-width="7"
                stroke-dasharray="36 14"
                stroke-linecap="round"
                transform="rotate(-90 50 50)"
              />
            </svg>
            <span>暂无节点分布</span>
          </div>
        </section>
      </div>

      <!-- 第 3 层：底部双卡（直接平铺，无内部虚线套框） -->
      <div class="wf-analytics-panels">
        <section class="wf-bento-card">
          <div class="wf-card-head">
            <h3>慢节点耗时排行</h3>
          </div>

          <div v-if="!slowNodes.length" class="wf-flat-empty">
            <GeometricBadge icon="clock" tone="violet" size="lg" />
            <strong>还没有耗时记录</strong>
            <p>完成试运行后会自动统计各节点速度</p>
          </div>

          <div v-else class="slow-node-list">
            <div v-for="node in slowNodes" :key="node.nodeType" class="slow-node-row">
              <div class="slow-node-row__top">
                <div class="slow-node-row__title">
                  <GeometricBadge :icon="node.meta.icon" :tone="node.meta.tone" size="sm" />
                  <strong>{{ node.meta.label }}</strong>
                </div>
                <div class="slow-node-row__metrics">
                  <span class="mono">{{ formatDuration(node.avgDurationMs) }}</span>
                  <span class="slow-node-p95 mono">
                    P95 {{ formatDuration(node.p95DurationMs) }}
                  </span>
                </div>
              </div>
              <div class="slow-node-bar">
                <div
                  class="slow-node-bar__fill"
                  :style="{ width: `${node.pct}%`, background: node.meta.color }"
                />
              </div>
            </div>
          </div>
        </section>

        <section class="wf-bento-card">
          <div class="wf-card-head">
            <h3>异常与故障定位</h3>
          </div>

          <div v-if="!errorLogs?.items.length" class="wf-flat-empty">
            <GeometricBadge
              icon="shield"
              :tone="!hasData || overview.summary.totalRuns === 0 ? 'neutral' : 'green'"
              size="lg"
            />
            <strong>
              {{
                !hasData || overview.summary.totalRuns === 0 ? '暂无异常记录' : '运行平稳，暂无异常'
              }}
            </strong>
            <p>
              {{
                !hasData || overview.summary.totalRuns === 0
                  ? '试运行后会自动检测失败节点'
                  : '当前时间范围内未出现失败节点'
              }}
            </p>
          </div>

          <ul v-else class="error-agg-list">
            <li v-for="log in errorLogs.items" :key="log.id">
              <button type="button" class="error-agg-row" @click="emit('inspectRun', log.runId)">
                <div class="error-agg-row__head">
                  <span class="error-code-pill mono">{{ log.errorCode }}</span>
                  <span class="error-agg-row__jump">定位运行记录 →</span>
                </div>
                <p>{{ log.safeMessage }}</p>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.wf-analytics-tab {
  max-width: 1152px;
  margin: 0 auto;
  display: grid;
  gap: 16px;
}

.wf-analytics-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.wf-range-slot {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 16px;
  background: #f4f4f5;
  border: 1px solid rgba(212, 212, 216, 0.85);
}

.wf-range-pill {
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: #71717a;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease,
    box-shadow 140ms ease;

  &:hover {
    color: #18181b;
  }
}

.wf-range-pill--active {
  background: #ffffff;
  color: #18181b;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(24, 24, 27, 0.08);
}

.wf-analytics-bar__right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.wf-scope-hint {
  font-size: 12px;
  color: #a1a1aa;
}

.wf-refresh-btn {
  height: 34px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(228, 228, 231, 0.9);
  border-radius: 12px;
  background: #ffffff;
  color: #52525b;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover:not(:disabled) {
    background: #f4f4f5;
    color: #18181b;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

/* 4 张手撕档案纸 KPI 卡 */
.wf-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  filter: var(--paper-drop-md);
}

.wf-kpi-card {
  position: relative;
  isolation: isolate;
  display: grid;
  gap: 8px;
  padding: 18px 22px;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-card);
  box-shadow: none;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image: var(--paper-texture-url);
    background-size: 360px 360px;
    mix-blend-mode: multiply;
    opacity: 0.4;
    pointer-events: none;
    z-index: 0;
  }

  > * {
    position: relative;
    z-index: 1;
  }
}

.wf-kpi-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.wf-kpi-card__label {
  font-size: 12.5px;
  font-weight: 600;
  color: #52525b;
}

.wf-kpi-badge {
  width: 34px;
  height: 34px;
  clip-path: var(--clip-torn-btn);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;

  &--indigo {
    background: #eaeef7;
    color: #46568c;
  }

  &--mint {
    background: #e6f1ed;
    color: #3d7a68;
  }

  &--violet {
    background: #efebf2;
    color: #6e5b7b;
  }

  &--amber {
    background: #f7f0e1;
    color: #b5842a;
  }
}

.wf-kpi-card__value-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;

  strong {
    font-size: 26px;
    font-weight: 700;
    line-height: 1.15;
    color: #18181b;
  }
}

.wf-kpi-muted {
  color: #a1a1aa !important;
}

.wf-kpi-mini-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #52525b;
  font-size: 11px;
  font-weight: 600;
}

.wf-kpi-card__sub {
  margin: 0;
  font-size: 11.5px;
  color: #a1a1aa;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

/* 第 2 层：核心图表层 */
.wf-charts-grid {
  display: grid;
  grid-template-columns: minmax(0, 8fr) minmax(0, 4fr);
  gap: 16px;
  filter: var(--paper-drop-md);
}

.wf-bento-card {
  position: relative;
  isolation: isolate;
  padding: 20px 22px;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-card);
  box-shadow: none;
  display: grid;
  gap: 14px;
  align-content: start;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image: var(--paper-texture-url);
    background-size: 360px 360px;
    mix-blend-mode: multiply;
    opacity: 0.4;
    pointer-events: none;
    z-index: 0;
  }

  > * {
    position: relative;
    z-index: 1;
  }
}

.wf-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 24px;

  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: #18181b;
  }
}

.wf-trend-tooltip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 2px 10px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #3f3f46;
  font-size: 11px;
  font-weight: 600;
}

.wf-trend-stage {
  position: relative;
  height: 148px;
  display: flex;
  align-items: flex-end;
}

.wf-trend-gridlines {
  position: absolute;
  inset: 0 0 22px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;

  span {
    display: block;
    width: 100%;
    border-top: 1px dashed #f4f4f5;
  }
}

.wf-trend-bars {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.wf-trend-bar-col {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.wf-trend-bar-track {
  flex: 1;
  width: 100%;
  max-width: 26px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  gap: 2px;
}

.wf-trend-seg {
  width: 100%;
  border-radius: 2px 2px 0 0;
  transition: opacity 140ms ease;

  &--ok {
    background: #3d7a68;
  }

  &--fail {
    background: #b85d43;
  }
}

.wf-trend-label {
  font-size: 10px;
  color: #a1a1aa;
  white-space: nowrap;
}

.wf-trend-empty {
  height: 148px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding-top: 8px;
}

.wf-trend-skeleton-bars {
  width: 100%;
  flex: 1;
  min-height: 0;
  padding: 4px 16px 0;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  pointer-events: none;
}

.wf-trend-skeleton-bar {
  flex: 1;
  max-width: 34px;
  border-radius: 10px 10px 4px 4px;
  background: rgba(228, 228, 231, 0.55);
}

.wf-trend-empty__hint {
  font-size: 12px;
  font-weight: 500;
  color: #a1a1aa;
  text-align: center;
}

/* 右侧环形占比图 */
.wf-donut-wrap {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 148px;
}

.wf-donut-svg {
  width: 108px;
  height: 108px;
  flex-shrink: 0;
}

.wf-donut-legend {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 7px;

  li {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
  }
}

.wf-donut-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.wf-donut-name {
  flex: 1;
  min-width: 0;
  color: #3f3f46;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wf-donut-pct {
  color: #71717a;
  font-size: 11.5px;
}

.wf-donut-empty {
  min-height: 148px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;

  span {
    font-size: 12px;
    color: #a1a1aa;
    font-weight: 500;
  }
}

/* 第 3 层：底部双卡 */
.wf-analytics-panels {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.wf-flat-empty {
  padding: 32px 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;

  strong {
    margin-top: 4px;
    font-size: 14px;
    font-weight: 700;
    color: #18181b;
  }

  p {
    margin: 0;
    font-size: 12.5px;
    color: #71717a;
  }
}

.slow-node-list {
  display: grid;
  gap: 10px;
}

.slow-node-row {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 14px;
  background: #fafaf9;
}

.slow-node-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.slow-node-row__title {
  display: flex;
  align-items: center;
  gap: 8px;

  strong {
    font-size: 12.5px;
    font-weight: 700;
    color: #18181b;
  }
}

.slow-node-row__metrics {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #3f3f46;
}

.slow-node-p95 {
  padding: 2px 7px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #71717a;
  font-size: 11px;
}

.slow-node-bar {
  height: 6px;
  border-radius: 999px;
  background: #e4e4e7;
  overflow: hidden;
}

.slow-node-bar__fill {
  height: 100%;
  border-radius: 999px;
}

.error-agg-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.error-agg-row {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #ffe4e6;
  border-radius: 14px;
  background: #fff1f2;
  text-align: left;
  cursor: pointer;
  display: grid;
  gap: 4px;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;

  &:hover {
    background: #ffe4e6;
    border-color: #fda4af;
  }

  p {
    margin: 0;
    font-size: 12px;
    color: #52525b;
  }
}

.error-agg-row__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.error-agg-row__jump {
  font-size: 11.5px;
  font-weight: 600;
  color: #e11d48;
}

.error-code-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: #ffffff;
  color: #e11d48;
  font-size: 11px;
  font-weight: 700;
}

@media (max-width: 1024px) {
  .wf-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .wf-charts-grid,
  .wf-analytics-panels {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  .wf-kpi-grid {
    grid-template-columns: 1fr;
  }
}
</style>
