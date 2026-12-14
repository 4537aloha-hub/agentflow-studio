<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { EChartsCoreOption } from 'echarts/core';
import type {
  AnalyticsErrorLogPage,
  AnalyticsOverview,
  AnalyticsRange,
} from '@agentflow/shared-types';
import PageHeader from '@/components/common/PageHeader.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import EmptyState from '@/components/feedback/EmptyState.vue';
import EChartBox from '@/features/analytics/components/EChartBox.vue';
import { getAnalyticsOverview, listAnalyticsErrorLogs } from '@/api/analytics';
import { ApiError } from '@/api/http';
import { useWorkspaceStore } from '@/stores/workspaces';

const router = useRouter();
const workspaceStore = useWorkspaceStore();

const range = ref<AnalyticsRange>('7d');
const customFrom = ref('');
const customTo = ref('');
const selectedWorkflowId = ref('');
const selectedErrorCode = ref('');
const traceQuery = ref('');
const logPage = ref(1);
const reloadNonce = ref(0);

const overview = shallowRef<AnalyticsOverview | null>(null);
const overviewLoading = ref(false);
const overviewError = ref('');

const errorLogs = shallowRef<AnalyticsErrorLogPage | null>(null);
const logsLoading = ref(false);
const logsError = ref('');

let overviewController: AbortController | null = null;
let logsController: AbortController | null = null;

const rangeOptions: ReadonlyArray<{ value: AnalyticsRange; label: string }> = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部时间' },
  { value: 'custom', label: '自定义范围' },
];

const workspaceId = computed(() => workspaceStore.currentWorkspaceId);

function toIsoOrUndefined(localValue: string): string | undefined {
  if (!localValue.trim()) return undefined;
  const parsed = new Date(localValue);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

function buildRangeParams() {
  if (range.value === 'custom') {
    return {
      range: 'custom' as const,
      from: toIsoOrUndefined(customFrom.value),
      to: toIsoOrUndefined(customTo.value),
      workflowId: selectedWorkflowId.value || undefined,
    };
  }
  return {
    range: range.value,
    workflowId: selectedWorkflowId.value || undefined,
  };
}

function requestErrorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return `${error.message}（HTTP ${error.status} · ${error.code}）`;
  return error instanceof Error ? error.message : fallback;
}

async function loadOverview() {
  const id = workspaceId.value;
  overviewController?.abort();
  overview.value = null;
  overviewError.value = '';
  if (!id) {
    overviewError.value = '请先选择一个工作空间。';
    return;
  }
  if (range.value === 'custom' && !toIsoOrUndefined(customFrom.value)) {
    overviewError.value = '自定义范围请选择有效的起始时间。';
    return;
  }
  const controller = new AbortController();
  overviewController = controller;
  overviewLoading.value = true;
  try {
    const data = await getAnalyticsOverview(id, buildRangeParams(), controller.signal);
    if (!controller.signal.aborted) {
      overview.value = data;
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      overviewError.value = requestErrorText(error, '运行分析统计加载失败。');
    }
  } finally {
    if (overviewController === controller) {
      overviewLoading.value = false;
    }
  }
}

async function loadErrorLogs() {
  const id = workspaceId.value;
  logsController?.abort();
  logsError.value = '';
  if (!id) {
    errorLogs.value = null;
    return;
  }
  if (range.value === 'custom' && !toIsoOrUndefined(customFrom.value)) {
    errorLogs.value = null;
    return;
  }
  const controller = new AbortController();
  logsController = controller;
  logsLoading.value = true;
  try {
    const data = await listAnalyticsErrorLogs(
      id,
      {
        ...buildRangeParams(),
        errorCode: selectedErrorCode.value || undefined,
        traceQuery: traceQuery.value.trim() || undefined,
        page: logPage.value,
        pageSize: 10,
      },
      controller.signal,
    );
    if (!controller.signal.aborted) {
      errorLogs.value = data;
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      logsError.value = requestErrorText(error, '脱敏错误日志加载失败。');
    }
  } finally {
    if (logsController === controller) {
      logsLoading.value = false;
    }
  }
}

function selectRange(next: AnalyticsRange) {
  range.value = next;
  logPage.value = 1;
  if (next === 'custom' && !customFrom.value) {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    customFrom.value = weekAgo.toISOString().slice(0, 16);
    customTo.value = now.toISOString().slice(0, 16);
  }
}

function refreshAll() {
  reloadNonce.value += 1;
}

function searchLogs() {
  logPage.value = 1;
  void loadErrorLogs();
}

function openRunDebug(runId: string) {
  if (!workspaceId.value) return;
  void router.push({
    name: 'run-debug',
    query: { workspaceId: workspaceId.value, runId },
  });
}

watch(
  () => [workspaceId.value, range.value, selectedWorkflowId.value, reloadNonce.value] as const,
  ([id], prev) => {
    const prevId = prev?.[0];
    if (prev && id !== prevId) {
      selectedWorkflowId.value = '';
      selectedErrorCode.value = '';
      traceQuery.value = '';
      logPage.value = 1;
    }
    if (range.value !== 'custom' || customFrom.value) {
      void loadOverview();
      void loadErrorLogs();
    }
  },
  { immediate: true },
);

watch([selectedErrorCode, logPage], () => {
  void loadErrorLogs();
});

onUnmounted(() => {
  overviewController?.abort();
  logsController?.abort();
});

const dateTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormat.format(date);
}

function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '暂无数据';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined) return '暂无数据';
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '成本不可计算';
  if (amount === 0) return '$0.0000';
  if (amount < 0.0001) return `$${amount.toFixed(6)}`;
  return `$${amount.toFixed(4)}`;
}

const costHeadline = computed(() => {
  const data = overview.value;
  if (!data || data.state === 'no_data') return '暂无数据';
  const { costStatus, estimatedCostUsd } = data.usage;
  if (costStatus === 'calculated') return formatUsd(estimatedCostUsd);
  if (costStatus === 'partial') return `${formatUsd(estimatedCostUsd)}（部分）`;
  return '成本不可计算';
});

const costSubtext = computed(() => {
  const data = overview.value;
  if (!data || data.state === 'no_data') return '当前筛选范围内无真实运行记录';
  const { costStatus, unpricedModels, llmCallCount } = data.usage;
  if (costStatus === 'calculated') return '全部模型均命中已配置单价表';
  if (costStatus === 'partial') {
    return `以下模型单价未知，总成本不可完整计算：${unpricedModels.join('、')}`;
  }
  if (costStatus === 'uncalculable') {
    return `模型单价未知（${unpricedModels.join('、')}），系统不编造估算成本`;
  }
  return llmCallCount === 0
    ? '真实零模型调用（无 Token 消耗，成本不可计算）'
    : '供应商未返回 Token 用量，成本不可计算';
});

const successRateHeadline = computed(() => {
  const data = overview.value;
  if (!data || data.state === 'no_data') return '暂无数据';
  if (data.summary.terminalRuns === 0) return '等待终态';
  return formatPercent(data.summary.successRate);
});

const successRateDetail = computed(() => {
  const data = overview.value;
  if (!data || data.state === 'no_data') return '当前筛选范围内无运行';
  if (data.summary.terminalRuns === 0) {
    return `数据延迟：${data.summary.inFlightRuns} 次运行进行中`;
  }
  const zeroFailNote = data.summary.failedRuns === 0 ? '（真实零失败）' : '';
  return `成功 ${data.summary.succeededRuns} · 失败 ${data.summary.failedRuns}${zeroFailNote} · 取消 ${data.summary.canceledRuns}`;
});

const tokenHeadline = computed(() => {
  const data = overview.value;
  if (!data || data.state === 'no_data') return '暂无数据';
  return data.usage.totalTokens.toLocaleString('zh-CN');
});

const tokenDetail = computed(() => {
  const data = overview.value;
  if (!data || data.state === 'no_data') return '暂无模型用量记录';
  if (data.usage.totalTokens === 0) {
    return `真实零值 · ${data.usage.llmCallCount} 次模型调用`;
  }
  return `输入 ${data.usage.totalPromptTokens.toLocaleString('zh-CN')} · 输出 ${data.usage.totalCompletionTokens.toLocaleString('zh-CN')} · ${data.usage.llmCallCount} 次调用`;
});

const trendOption = computed<EChartsCoreOption>(() => {
  const points = overview.value?.trend ?? [];
  return {
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0 },
    grid: { left: 42, right: 48, top: 20, bottom: 42 },
    xAxis: {
      type: 'category',
      data: points.map((p) => p.label),
      axisLabel: { color: '#64748b' },
    },
    yAxis: [
      { type: 'value', name: '运行数', minInterval: 1, axisLabel: { color: '#64748b' } },
      {
        type: 'value',
        name: '成功率%',
        min: 0,
        max: 100,
        axisLabel: { color: '#64748b', formatter: '{value}%' },
      },
    ],
    series: [
      {
        name: '成功',
        type: 'bar',
        stack: 'runs',
        itemStyle: { color: '#16a34a' },
        data: points.map((p) => p.succeededRuns),
      },
      {
        name: '失败',
        type: 'bar',
        stack: 'runs',
        itemStyle: { color: '#dc2626' },
        data: points.map((p) => p.failedRuns),
      },
      {
        name: '取消',
        type: 'bar',
        stack: 'runs',
        itemStyle: { color: '#94a3b8' },
        data: points.map((p) => p.canceledRuns),
      },
      {
        name: '成功率',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        connectNulls: false,
        itemStyle: { color: '#2563eb' },
        data: points.map((p) =>
          p.successRate === null ? null : Math.round(p.successRate * 1000) / 10,
        ),
      },
    ],
  };
});

const hotspotOption = computed<EChartsCoreOption>(() => {
  const hotspots = [...(overview.value?.nodeHotspots ?? [])].slice(0, 8).reverse();
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { bottom: 0 },
    grid: { left: 140, right: 24, top: 16, bottom: 40 },
    xAxis: { type: 'value', name: '耗时 (ms)', axisLabel: { color: '#64748b' } },
    yAxis: {
      type: 'category',
      data: hotspots.map((item) => item.nodeType),
      axisLabel: { color: '#334155', width: 125, overflow: 'truncate' },
    },
    series: [
      {
        name: '平均耗时',
        type: 'bar',
        itemStyle: { color: '#3b82f6' },
        data: hotspots.map((item) => item.avgDurationMs ?? 0),
      },
      {
        name: 'P95 耗时',
        type: 'bar',
        itemStyle: { color: '#f59e0b' },
        data: hotspots.map((item) => item.p95DurationMs ?? 0),
      },
    ],
  };
});

const durationOption = computed<EChartsCoreOption>(() => {
  const buckets = overview.value?.durationBuckets ?? [];
  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 42, right: 20, top: 20, bottom: 32 },
    xAxis: {
      type: 'category',
      data: buckets.map((b) => b.label),
      axisLabel: { color: '#64748b' },
    },
    yAxis: { type: 'value', minInterval: 1, name: '次数', axisLabel: { color: '#64748b' } },
    series: [
      {
        name: '运行次数',
        type: 'bar',
        barMaxWidth: 38,
        itemStyle: { color: '#0ea5e9', borderRadius: [4, 4, 0, 0] },
        data: buckets.map((b) => b.count),
      },
    ],
  };
});

const errorBreakdownOption = computed<EChartsCoreOption>(() => {
  const items = overview.value?.errorBreakdown ?? [];
  return {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, type: 'scroll' },
    series: [
      {
        name: '错误类型',
        type: 'pie',
        radius: ['42%', '70%'],
        center: ['50%', '44%'],
        label: { show: false },
        data: items.map((item) => ({ name: item.errorCode, value: item.count })),
      },
    ],
  };
});

const totalLogPages = computed(() => {
  const pageData = errorLogs.value;
  if (!pageData || pageData.total <= 0) return 1;
  return Math.max(1, Math.ceil(pageData.total / pageData.pageSize));
});
</script>

<template>
  <div class="analytics-page">
    <PageHeader
      title="运行分析与可观测性"
      description="基于真实持久化运行记录聚合成功率、耗时分布、节点热点、Token 用量、成本状态与脱敏错误日志。"
    >
      <template #actions>
        <button
          type="button"
          class="button button--secondary"
          :disabled="overviewLoading || logsLoading"
          @click="refreshAll"
        >
          刷新数据
        </button>
      </template>
    </PageHeader>

    <SectionCard title="筛选条件" subtitle="所有统计严格限定于当前已授权工作空间。">
      <div class="analytics-filters">
        <div class="analytics-filters__group" role="group" aria-label="时间范围">
          <button
            v-for="opt in rangeOptions"
            :key="opt.value"
            type="button"
            class="filter-pill"
            :class="{ 'filter-pill--active': range === opt.value }"
            @click="selectRange(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>

        <div v-if="range === 'custom'" class="analytics-filters__custom">
          <label>
            起始
            <input v-model="customFrom" type="datetime-local" aria-label="自定义起始时间" />
          </label>
          <label>
            结束
            <input v-model="customTo" type="datetime-local" aria-label="自定义结束时间" />
          </label>
          <button type="button" class="button button--primary" @click="refreshAll">应用范围</button>
        </div>

        <div class="analytics-filters__select">
          <label for="analytics-workflow-filter">工作流</label>
          <select id="analytics-workflow-filter" v-model="selectedWorkflowId">
            <option value="">全部工作流</option>
            <option v-for="wf in overview?.workflows ?? []" :key="wf.id" :value="wf.id">
              {{ wf.name }}
            </option>
          </select>
        </div>

        <span v-if="overview" class="analytics-filters__meta">
          统计生成于 {{ formatTimestamp(overview.generatedAt) }}
        </span>
      </div>
    </SectionCard>

    <div
      v-if="overview?.dataFreshness === 'delayed'"
      class="analytics-banner analytics-banner--delayed"
      role="status"
    >
      <strong>数据延迟提示：</strong>
      当前筛选范围内存在 {{ overview.inFlightRuns }} 次进行中（排队 / 执行 /
      待审批）运行，终态成功率与耗时分布将在其落盘后更新。
    </div>

    <LoadingState v-if="overviewLoading && !overview" message="正在聚合真实运行指标…" />
    <ErrorState
      v-else-if="overviewError"
      title="运行分析加载失败"
      :description="overviewError"
      @retry="refreshAll"
    />

    <template v-else-if="overview">
      <div class="analytics-kpi-grid" aria-label="核心运行指标">
        <article class="kpi-card">
          <div class="kpi-card__label">总运行次数</div>
          <div class="kpi-card__value">
            {{ overview.state === 'no_data' ? '暂无数据' : overview.summary.totalRuns }}
          </div>
          <div class="kpi-card__detail">
            <template v-if="overview.state === 'no_data'">当前范围无运行记录</template>
            <template v-else>
              终态 {{ overview.summary.terminalRuns }} · 进行中 {{ overview.summary.inFlightRuns }}
            </template>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__label">终态成功率</div>
          <div class="kpi-card__value">{{ successRateHeadline }}</div>
          <div class="kpi-card__detail">{{ successRateDetail }}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__label">耗时分布（平均 / P95）</div>
          <div class="kpi-card__value">
            <template
              v-if="overview.state === 'no_data' || overview.summary.avgDurationMs === null"
            >
              暂无数据
            </template>
            <template v-else>
              {{ formatDuration(overview.summary.avgDurationMs) }} /
              {{ formatDuration(overview.summary.p95DurationMs) }}
            </template>
          </div>
          <div class="kpi-card__detail">
            <template v-if="overview.summary.p50DurationMs !== null">
              P50 {{ formatDuration(overview.summary.p50DurationMs) }} · 最大
              {{ formatDuration(overview.summary.maxDurationMs) }}
            </template>
            <template v-else>等待终态运行落盘耗时</template>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__label">Token 总用量</div>
          <div class="kpi-card__value">{{ tokenHeadline }}</div>
          <div class="kpi-card__detail">{{ tokenDetail }}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card__label">估算成本（USD）</div>
          <div
            class="kpi-card__value"
            :class="{
              'kpi-card__value--warn':
                overview.state !== 'no_data' && overview.usage.costStatus !== 'calculated',
            }"
          >
            {{ costHeadline }}
          </div>
          <div class="kpi-card__detail">{{ costSubtext }}</div>
        </article>
      </div>

      <SectionCard
        v-if="overview.state === 'no_data'"
        title="暂无运行数据"
        subtitle="区分“暂无数据”与“真实零值”：当前筛选条件下没有任何运行记录，系统不会绘制伪造的 0% 趋势线。"
      >
        <EmptyState
          title="当前筛选范围内暂无运行记录"
          description="请切换更宽的时间范围（例如“全部时间”或“近 30 天”），或在工作流编辑器中发起一次真实运行后再查看分析图表。"
        />
      </SectionCard>

      <template v-else>
        <div class="analytics-charts-grid">
          <SectionCard
            title="运行次数与成功率趋势"
            :subtitle="`按${overview.trendGranularity === 'hour' ? '小时' : '天'}聚合真实运行状态`"
          >
            <EChartBox :option="trendOption" height="290px" aria-label="运行次数与成功率趋势图" />
          </SectionCard>

          <SectionCard
            title="节点耗时与失败热点"
            subtitle="按节点类型聚合真实 NodeRun 执行耗时（平均与 P95）"
          >
            <EmptyState
              v-if="!overview.nodeHotspots.length"
              title="暂无节点执行记录"
              description="当前筛选范围内的运行尚未落盘节点执行数据。"
            />
            <EChartBox
              v-else
              :option="hotspotOption"
              height="290px"
              aria-label="节点耗时与失败热点图"
            />
          </SectionCard>

          <SectionCard title="运行耗时分布" subtitle="终态运行端到端耗时分桶统计">
            <EmptyState
              v-if="overview.summary.avgDurationMs === null"
              title="暂无终态耗时样本"
              description="当前运行尚在进行中，待完成后自动统计耗时分桶。"
            />
            <EChartBox v-else :option="durationOption" height="270px" aria-label="运行耗时分布图" />
          </SectionCard>

          <SectionCard title="错误类型分布" subtitle="按真实错误码统计失败运行占比">
            <div v-if="overview.summary.failedRuns === 0" class="real-zero-box">
              <strong>0 次失败（真实零值）</strong>
              <p>当前筛选范围内的 {{ overview.summary.totalRuns }} 次运行未出现任何失败错误码。</p>
            </div>
            <EChartBox
              v-else
              :option="errorBreakdownOption"
              height="270px"
              aria-label="错误类型分布图"
            />
          </SectionCard>
        </div>

        <SectionCard title="节点热点与故障率明细" subtitle="帮助快速定位高耗时、高失败率节点类型">
          <EmptyState
            v-if="!overview.nodeHotspots.length"
            title="暂无节点热点记录"
            description="当前范围内未记录任何节点执行。"
          />
          <div v-else class="analytics-table-wrap">
            <table class="analytics-table">
              <thead>
                <tr>
                  <th>节点类型</th>
                  <th>执行次数</th>
                  <th>成功 / 失败</th>
                  <th>失败率</th>
                  <th>平均耗时</th>
                  <th>P95 耗时</th>
                  <th>最大耗时</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="node in overview.nodeHotspots" :key="node.nodeType">
                  <td>
                    <code>{{ node.nodeType }}</code>
                  </td>
                  <td>{{ node.executions }}</td>
                  <td>{{ node.succeededCount }} / {{ node.failedCount }}</td>
                  <td>{{ formatPercent(node.failureRate) }}</td>
                  <td>{{ formatDuration(node.avgDurationMs) }}</td>
                  <td>{{ formatDuration(node.p95DurationMs) }}</td>
                  <td>{{ formatDuration(node.maxDurationMs) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </SectionCard>

        <SectionCard
          title="模型 Token 用量与成本明细"
          subtitle="仅对已配置明确单价的商业模型计算成本；Mock 或未知单价模型严格显示“成本不可计算”"
        >
          <div v-if="!overview.usage.byModel.length" class="real-zero-box">
            <strong>0 次模型调用（真实零值）</strong>
            <p>当前筛选范围内的运行未触发任何 LLM 模型调用。</p>
          </div>
          <div v-else class="analytics-table-wrap">
            <table class="analytics-table">
              <thead>
                <tr>
                  <th>供应商 / 模型</th>
                  <th>调用次数（含用量）</th>
                  <th>输入 Tokens</th>
                  <th>输出 Tokens</th>
                  <th>总 Tokens</th>
                  <th>估算成本</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in overview.usage.byModel" :key="`${item.provider}:${item.model}`">
                  <td>
                    <code>{{ item.provider }}/{{ item.model }}</code>
                  </td>
                  <td>{{ item.callCount }}（{{ item.callsWithUsage }}）</td>
                  <td>{{ item.promptTokens.toLocaleString('zh-CN') }}</td>
                  <td>{{ item.completionTokens.toLocaleString('zh-CN') }}</td>
                  <td>{{ item.totalTokens.toLocaleString('zh-CN') }}</td>
                  <td>
                    <span v-if="item.unitPriceKnown && item.estimatedCostUsd !== null">
                      {{ formatUsd(item.estimatedCostUsd) }}
                    </span>
                    <span v-else class="cost-unknown-tag">成本不可计算</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </SectionCard>
      </template>

      <SectionCard
        title="Trace 关联与脱敏错误日志"
        subtitle="通过 traceId / runId 快速定位异常工作流与故障节点；日志仅展示服务端脱敏后的安全信息，不暴露 Prompt 或凭据。"
      >
        <div class="error-logs-toolbar">
          <div class="error-logs-toolbar__search">
            <input
              v-model="traceQuery"
              type="search"
              placeholder="输入 Trace ID（tr_...）或 Run ID 检索"
              aria-label="按 Trace ID 或 Run ID 检索"
              @keyup.enter="searchLogs"
            />
            <button type="button" class="button button--secondary" @click="searchLogs">检索</button>
          </div>

          <div class="error-logs-toolbar__filter">
            <label for="analytics-error-code-filter">错误码</label>
            <select id="analytics-error-code-filter" v-model="selectedErrorCode">
              <option value="">全部错误码</option>
              <option
                v-for="err in overview.errorBreakdown"
                :key="err.errorCode"
                :value="err.errorCode"
              >
                {{ err.errorCode }}（{{ err.count }}）
              </option>
            </select>
          </div>
        </div>

        <LoadingState v-if="logsLoading && !errorLogs" message="正在读取脱敏错误日志…" />
        <ErrorState
          v-else-if="logsError"
          title="错误日志加载失败"
          :description="logsError"
          @retry="loadErrorLogs"
        />
        <div v-else-if="errorLogs && !errorLogs.items.length" class="real-zero-box">
          <strong>{{
            overview.state === 'no_data' ? '暂无数据' : '0 条异常日志（真实零值）'
          }}</strong>
          <p>当前筛选条件下未匹配到异常运行记录。</p>
        </div>
        <template v-else-if="errorLogs">
          <div class="analytics-table-wrap">
            <table class="analytics-table">
              <thead>
                <tr>
                  <th>Trace ID / Run ID</th>
                  <th>工作流</th>
                  <th>故障节点</th>
                  <th>错误码</th>
                  <th>脱敏错误说明</th>
                  <th>发生时间</th>
                  <th>定位</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="log in errorLogs.items" :key="log.id">
                  <td class="trace-cell">
                    <div>
                      <code>{{ log.traceId }}</code>
                    </div>
                    <div class="trace-cell__run">Run: {{ log.runId.slice(0, 8) }}…</div>
                  </td>
                  <td>{{ log.workflowName }}</td>
                  <td>
                    <template v-if="log.nodeId">
                      <div>
                        <code>{{ log.nodeId }}</code>
                      </div>
                      <div class="trace-cell__run">{{ log.nodeType ?? 'unknown' }}</div>
                    </template>
                    <span v-else class="trace-cell__run">运行级异常</span>
                  </td>
                  <td>
                    <code class="error-code-badge">{{ log.errorCode }}</code>
                  </td>
                  <td class="safe-message-cell">{{ log.safeMessage }}</td>
                  <td>{{ formatTimestamp(log.occurredAt) }}</td>
                  <td>
                    <button
                      type="button"
                      class="button button--secondary button--sm"
                      @click="openRunDebug(log.runId)"
                    >
                      定位调试
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="logs-pagination">
            <span
              >共 {{ errorLogs.total }} 条 · 第 {{ errorLogs.page }} / {{ totalLogPages }} 页</span
            >
            <div class="logs-pagination__actions">
              <button
                type="button"
                class="button button--secondary button--sm"
                :disabled="logPage <= 1 || logsLoading"
                @click="logPage--"
              >
                上一页
              </button>
              <button
                type="button"
                class="button button--secondary button--sm"
                :disabled="logPage >= totalLogPages || logsLoading"
                @click="logPage++"
              >
                下一页
              </button>
            </div>
          </div>
        </template>
      </SectionCard>
    </template>
  </div>
</template>

<style scoped lang="scss">
.analytics-page {
  display: grid;
  gap: 18px;
}

.analytics-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
}

.analytics-filters__group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.filter-pill {
  padding: 6px 12px;
  border: 1px solid var(--af-color-border, #d8dee9);
  border-radius: 6px;
  background: var(--af-color-surface, #fff);
  color: inherit;
  cursor: pointer;
  font-size: 13px;
}

.filter-pill--active {
  border-color: var(--af-color-primary, #2563eb);
  background: var(--af-color-primary, #2563eb);
  color: #fff;
}

.analytics-filters__custom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 13px;

  input {
    margin-left: 4px;
    padding: 4px 8px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 4px;
  }
}

.analytics-filters__select {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;

  select {
    padding: 6px 10px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 6px;
    background: var(--af-color-surface, #fff);
  }
}

.analytics-filters__meta {
  margin-left: auto;
  font-size: 12px;
  color: var(--af-color-muted, #64748b);
}

.analytics-banner {
  padding: 12px 16px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
}

.analytics-banner--delayed {
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #92400e;
}

.analytics-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}

.kpi-card {
  padding: 16px;
  border: 1px solid var(--af-color-border, #e2e8f0);
  border-radius: 10px;
  background: var(--af-color-surface, #fff);
  display: grid;
  gap: 6px;
}

.kpi-card__label {
  font-size: 13px;
  color: var(--af-color-muted, #64748b);
}

.kpi-card__value {
  font-size: 22px;
  font-weight: 700;
  color: var(--af-color-text, #0f172a);
}

.kpi-card__value--warn {
  color: #b45309;
  font-size: 18px;
}

.kpi-card__detail {
  font-size: 12px;
  color: var(--af-color-muted, #64748b);
  line-height: 1.4;
}

.analytics-charts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
  gap: 16px;
}

.real-zero-box {
  padding: 20px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px dashed #cbd5e1;
  text-align: center;
  color: #334155;

  strong {
    display: block;
    margin-bottom: 6px;
    font-size: 15px;
  }

  p {
    margin: 0;
    font-size: 13px;
    color: #64748b;
  }
}

.analytics-table-wrap {
  overflow-x: auto;
}

.analytics-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;

  th,
  td {
    padding: 10px 12px;
    border-bottom: 1px solid var(--af-color-border, #e2e8f0);
    text-align: left;
    vertical-align: top;
  }

  th {
    font-weight: 600;
    color: var(--af-color-muted, #475569);
    background: #f8fafc;
    white-space: nowrap;
  }
}

.cost-unknown-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  font-size: 12px;
  font-weight: 500;
}

.error-logs-toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.error-logs-toolbar__search {
  display: flex;
  gap: 8px;
  flex: 1 1 300px;

  input {
    flex: 1;
    min-width: 200px;
    padding: 6px 10px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 6px;
  }
}

.error-logs-toolbar__filter {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;

  select {
    padding: 6px 10px;
    border: 1px solid var(--af-color-border, #d8dee9);
    border-radius: 6px;
    background: var(--af-color-surface, #fff);
  }
}

.trace-cell__run {
  margin-top: 2px;
  font-size: 12px;
  color: var(--af-color-muted, #64748b);
}

.error-code-badge {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 4px;
  background: #fee2e2;
  color: #991b1b;
  font-size: 12px;
}

.safe-message-cell {
  max-width: 360px;
  word-break: break-word;
}

.logs-pagination {
  margin-top: 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  color: var(--af-color-muted, #64748b);
}

.logs-pagination__actions {
  display: flex;
  gap: 8px;
}

.button--sm {
  padding: 4px 10px;
  font-size: 12px;
}
</style>
