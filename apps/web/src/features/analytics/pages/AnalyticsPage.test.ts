import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsErrorLogPage, AnalyticsOverview } from '@agentflow/shared-types';
import AnalyticsPage from './AnalyticsPage.vue';
import { getAnalyticsOverview, listAnalyticsErrorLogs } from '@/api/analytics';
import { useWorkspaceStore } from '@/stores/workspaces';

vi.mock('@/api/analytics', () => ({
  getAnalyticsOverview: vi.fn(),
  listAnalyticsErrorLogs: vi.fn(),
}));

function makeOverview(overrides: Partial<AnalyticsOverview> = {}): AnalyticsOverview {
  return {
    workspaceId: 'workspace-a',
    range: '7d',
    from: '2026-12-07T00:00:00.000Z',
    to: '2026-12-14T00:00:00.000Z',
    workflowId: null,
    state: 'ready',
    dataFreshness: 'fresh',
    inFlightRuns: 0,
    generatedAt: '2026-12-14T12:00:00.000Z',
    summary: {
      totalRuns: 4,
      terminalRuns: 4,
      succeededRuns: 3,
      failedRuns: 1,
      canceledRuns: 0,
      inFlightRuns: 0,
      successRate: 0.75,
      avgDurationMs: 420,
      p50DurationMs: 380,
      p95DurationMs: 800,
      maxDurationMs: 800,
    },
    usage: {
      totalPromptTokens: 200,
      totalCompletionTokens: 80,
      totalTokens: 280,
      llmCallCount: 2,
      llmCallsWithUsage: 2,
      costStatus: 'uncalculable',
      estimatedCostUsd: null,
      unpricedModels: ['mock/mock-model'],
      byModel: [
        {
          provider: 'mock',
          model: 'mock-model',
          callCount: 2,
          callsWithUsage: 2,
          promptTokens: 200,
          completionTokens: 80,
          totalTokens: 280,
          unitPriceKnown: false,
          estimatedCostUsd: null,
        },
      ],
    },
    trendGranularity: 'day',
    trend: [
      {
        bucket: '2026-12-14',
        label: '12-14',
        totalRuns: 4,
        succeededRuns: 3,
        failedRuns: 1,
        canceledRuns: 0,
        inFlightRuns: 0,
        successRate: 0.75,
        avgDurationMs: 420,
        totalTokens: 280,
      },
    ],
    durationBuckets: [
      { key: 'lt_500ms', label: '< 500ms', minMs: 0, maxMs: 500, count: 3 },
      { key: '500ms_2s', label: '0.5s - 2s', minMs: 500, maxMs: 2000, count: 1 },
      { key: '2s_5s', label: '2s - 5s', minMs: 2000, maxMs: 5000, count: 0 },
      { key: '5s_15s', label: '5s - 15s', minMs: 5000, maxMs: 15000, count: 0 },
      { key: 'gte_15s', label: '>= 15s', minMs: 15000, maxMs: null, count: 0 },
    ],
    errorBreakdown: [
      {
        errorCode: 'LLM_TIMEOUT',
        count: 1,
        percentage: 1,
        latestAt: '2026-12-14T11:30:00.000Z',
      },
    ],
    nodeHotspots: [
      {
        nodeType: 'core.llm',
        executions: 4,
        succeededCount: 3,
        failedCount: 1,
        failureRate: 0.25,
        avgDurationMs: 310,
        p95DurationMs: 650,
        maxDurationMs: 650,
      },
    ],
    workflows: [{ id: 'wf-1', name: '客服问答流', status: 'published' }],
    ...overrides,
  };
}

function makeLogs(overrides: Partial<AnalyticsErrorLogPage> = {}): AnalyticsErrorLogPage {
  return {
    workspaceId: 'workspace-a',
    page: 1,
    pageSize: 10,
    total: 1,
    generatedAt: '2026-12-14T12:00:00.000Z',
    dataFreshness: 'fresh',
    items: [
      {
        id: 'run-1:nr-1',
        traceId: 'tr_11111111111141118111111111111111',
        runId: '11111111-1111-4111-8111-111111111111',
        workflowId: 'wf-1',
        workflowName: '客服问答流',
        workflowVersionId: null,
        snapshotRevision: 2,
        runStatus: 'failed',
        nodeRunId: 'nr-1',
        nodeId: 'llm-node',
        nodeType: 'core.llm',
        attempt: 1,
        errorCode: 'LLM_TIMEOUT',
        safeMessage: '模型请求超时。',
        durationMs: 650,
        occurredAt: '2026-12-14T11:30:00.000Z',
      },
    ],
    ...overrides,
  };
}

async function mountAnalytics() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspaces = useWorkspaceStore(pinia);
  workspaces.currentWorkspaceId = 'workspace-a';

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/analytics', name: 'analytics', component: AnalyticsPage },
      { path: '/runs', name: 'run-debug', component: { template: '<div />' } },
    ],
  });
  await router.push('/analytics');
  await router.isReady();
  const wrapper = mount(AnalyticsPage, { global: { plugins: [pinia, router] } });
  await flushPromises();
  return { wrapper, router };
}

describe('AnalyticsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows uncalculable cost, delayed banner, error trace log, and navigates to run debug', async () => {
    vi.mocked(getAnalyticsOverview).mockResolvedValue(
      makeOverview({ dataFreshness: 'delayed', inFlightRuns: 2 }),
    );
    vi.mocked(listAnalyticsErrorLogs).mockResolvedValue(makeLogs());

    const { wrapper, router } = await mountAnalytics();
    expect(wrapper.text()).toContain('数据延迟提示');
    expect(wrapper.text()).toContain('成本不可计算');
    expect(wrapper.text()).toContain('mock/mock-model');
    expect(wrapper.text()).toContain('tr_11111111111141118111111111111111');
    expect(wrapper.text()).toContain('LLM_TIMEOUT');

    await wrapper.get('.analytics-table button').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('run-debug');
    expect(router.currentRoute.value.query).toEqual({
      workspaceId: 'workspace-a',
      runId: '11111111-1111-4111-8111-111111111111',
    });
    wrapper.unmount();
  });

  it('distinguishes no-data state from real-zero failure state', async () => {
    vi.mocked(getAnalyticsOverview).mockResolvedValue(
      makeOverview({
        state: 'no_data',
        summary: {
          totalRuns: 0,
          terminalRuns: 0,
          succeededRuns: 0,
          failedRuns: 0,
          canceledRuns: 0,
          inFlightRuns: 0,
          successRate: null,
          avgDurationMs: null,
          p50DurationMs: null,
          p95DurationMs: null,
          maxDurationMs: null,
        },
        usage: {
          totalPromptTokens: 0,
          totalCompletionTokens: 0,
          totalTokens: 0,
          llmCallCount: 0,
          llmCallsWithUsage: 0,
          costStatus: 'no_usage',
          estimatedCostUsd: null,
          unpricedModels: [],
          byModel: [],
        },
        trend: [],
        errorBreakdown: [],
        nodeHotspots: [],
      }),
    );
    vi.mocked(listAnalyticsErrorLogs).mockResolvedValue(makeLogs({ items: [], total: 0 }));

    const { wrapper } = await mountAnalytics();
    expect(wrapper.text()).toContain('当前筛选范围内暂无运行记录');
    wrapper.unmount();

    vi.mocked(getAnalyticsOverview).mockResolvedValue(
      makeOverview({
        summary: {
          totalRuns: 3,
          terminalRuns: 3,
          succeededRuns: 3,
          failedRuns: 0,
          canceledRuns: 0,
          inFlightRuns: 0,
          successRate: 1,
          avgDurationMs: 210,
          p50DurationMs: 200,
          p95DurationMs: 250,
          maxDurationMs: 250,
        },
        errorBreakdown: [],
      }),
    );
    const { wrapper: zeroFailWrapper } = await mountAnalytics();
    expect(zeroFailWrapper.text()).toContain('0 次失败（真实零值）');
    zeroFailWrapper.unmount();
  });
});
