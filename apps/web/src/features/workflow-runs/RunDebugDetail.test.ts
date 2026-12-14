import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import { apiRequest, ApiError } from '@/api/http';
import RunDebugDetail from './RunDebugDetail.vue';
import { replayRun } from './debug-data';
import type { DebugEvent } from './debug-data';
import { subscribeRun } from './run-stream';

vi.mock('@/api/http', async (original) => ({
  ...(await original<typeof import('@/api/http')>()),
  apiRequest: vi.fn(),
}));
vi.mock('./run-stream', () => ({ subscribeRun: vi.fn() }));
afterEach(() => vi.resetAllMocks());

function event(seq: number, type: string, attempt = 1, nodeId?: string): DebugEvent {
  return {
    seq,
    type,
    protocolVersion: 1,
    timestamp: '2026-11-27T08:00:00.000Z',
    runId: 'run',
    payload: { attempt, nodeId },
  };
}
const history = [
  event(1, 'run.queued'),
  event(2, 'run.started'),
  event(3, 'node.started', 1, 'llm'),
  event(4, 'node.failed', 1, 'llm'),
  event(5, 'run.started', 2),
  event(6, 'node.started', 2, 'llm'),
  event(7, 'node.completed', 2, 'llm'),
  event(8, 'node.skipped', 2, 'unused'),
  event(9, 'run.completed', 2),
];

describe('debug event history', () => {
  it('reuses the same reducer for reordered, duplicate and retried events', () => {
    const reversed = [...history, history[1]!].reverse();
    expect(replayRun('run', reversed, 4).state.nodes.get('llm')).toBe('failed');
    expect(replayRun('run', reversed, 5).state.nodes.size).toBe(0);
    const final = replayRun('run', reversed, 9);
    expect(final.gap).toBe(false);
    expect(final.state).toMatchObject({ attempt: 2, status: 'succeeded' });
    expect(final.state.nodes.get('unused')).toBe('skipped');
    expect(replayRun('run', history, 9).state).toEqual(final.state);
  });

  it('reports missing seq and preserves the contiguous prefix', () => {
    const result = replayRun(
      'run',
      history.filter(({ seq }) => seq !== 7),
      9,
    );
    expect(result.gap).toBe(true);
    expect(result.state).toMatchObject({ seq: 6, status: 'running' });
    expect(result.state.nodes.get('llm')).toBe('running');
  });
});

function mountDetail(
  canCancel = false,
  status = 'succeeded',
  nodeType: 'core.llm' | 'core.agent' = 'core.llm',
  approvalStatus?: 'pending' | 'approved',
) {
  const summary = {
    runId: 'run',
    workspaceId: 'workspace',
    workflowId: 'wf',
    workflow: { name: '固定流程' },
    status,
    executionAttempt: 2,
    snapshotId: 'snapshot',
    snapshotRevision: 2,
    cancelRequestedAt: null,
    createdBy: { id: 'user', displayName: '发起者' },
    createdAt: '2026-11-27T08:00:00.000Z',
    startedAt: '2026-11-27T08:00:00.000Z',
    finishedAt: null,
    error: null,
    result: [
      { nodeId: 'end-1', value: 1 },
      { nodeId: 'end-2', value: 2 },
    ],
  };
  const definition = createEmptyWorkflowDefinition('wf');
  definition.nodes = [
    {
      id: 'llm',
      type: nodeType,
      definitionVersion: 1,
      config: { name: nodeType === 'core.agent' ? 'Agent 节点' : '模型节点' },
    },
  ];
  const payload = { text: '<img src=x onerror=alert(1)>', long: 'x'.repeat(25_000) };
  let currentApproval: Record<string, unknown> | undefined = approvalStatus
    ? {
        id: 'approval-1',
        workspaceId: 'workspace',
        runId: 'run',
        workflowId: 'wf',
        workflowName: '固定流程',
        nodeRunId: 'node-run',
        agentStepId: 'step-approval',
        checkpointId: 'checkpoint-1',
        nodeId: 'llm',
        attempt: 1,
        stepIndex: 1,
        logicalCallId: 'agent-tool-0-0',
        toolCallId: 'call-http-1',
        toolName: 'http_get',
        parameters: { url: 'https://fixture.test/health', authorization: '[redacted]' },
        riskCategory: 'network_read',
        status: approvalStatus,
        expiresAt: '2026-11-27T08:30:00.000Z',
        decidedBy: null,
        decidedAt: null,
        decisionReason: null,
        createdAt: '2026-11-27T08:00:00.000Z',
      }
    : undefined;
  vi.mocked(apiRequest).mockImplementation(async <T>(url: string, options?: RequestInit) => {
    let data: unknown = summary;
    if (url.endsWith('/snapshot')) data = { definition, layout: null };
    if (url.includes('/events?')) data = { items: history, hasMore: false, nextAfterSeq: 9 };
    if (url.includes('/approvals?'))
      data = {
        items: currentApproval ? [currentApproval] : [],
        total: currentApproval ? 1 : 0,
        page: 1,
        pageSize: 20,
      };
    if (url.includes('/nodes?'))
      data = {
        total: 1,
        items: [
          {
            id: 'node',
            nodeId: 'llm',
            nodeType: 'core.llm',
            attempt: 2,
            status: 'succeeded',
            startedAt: null,
            finishedAt: null,
            durationMs: 3,
            errorCode: null,
            safeErrorMessage: null,
            input: null,
            hasInput: true,
            output: payload,
            hasOutput: true,
            llmCall: null,
            agentSteps:
              nodeType === 'core.agent'
                ? [
                    {
                      id: 'step-model',
                      nodeId: 'llm',
                      attempt: 2,
                      stepIndex: 0,
                      kind: 'model',
                      logicalCallId: 'agent-model-0',
                      status: 'succeeded',
                      toolCallId: null,
                      toolName: null,
                      input: { messages: [] },
                      output: { finishReason: 'tool_calls' },
                      usage: { totalTokens: 5 },
                      errorCode: null,
                      startedAt: '2026-11-27T08:00:00.000Z',
                      finishedAt: '2026-11-27T08:00:00.010Z',
                      durationMs: 10,
                    },
                    {
                      id: 'step-tool',
                      nodeId: 'llm',
                      attempt: 2,
                      stepIndex: 1,
                      kind: 'tool',
                      logicalCallId: 'agent-tool-0-0',
                      status: 'succeeded',
                      toolCallId: 'call-calculator-1',
                      toolName: 'calculator',
                      input: { operation: 'add', a: 128, b: 256 },
                      output: { value: 384 },
                      usage: null,
                      errorCode: null,
                      startedAt: '2026-11-27T08:00:00.010Z',
                      finishedAt: '2026-11-27T08:00:00.011Z',
                      durationMs: 1,
                    },
                  ]
                : [],
          },
        ],
      };
    if (options?.method === 'POST' && url.endsWith('/approve') && currentApproval) {
      currentApproval = {
        ...currentApproval,
        status: 'approved',
        decidedBy: { id: 'editor', displayName: 'Editor' },
        decidedAt: '2026-11-27T08:01:00.000Z',
      };
      data = currentApproval;
    } else if (options?.method === 'POST') {
      data = { ...summary, cancelRequestedAt: summary.createdAt };
    }
    return data as T;
  });
  return mount(RunDebugDetail, {
    props: { workspaceId: 'workspace', runId: 'run', canCancel },
    global: {
      stubs: {
        WorkflowCanvas: {
          props: ['nodes', 'edges', 'viewport', 'canEdit'],
          methods: { focusNode() {} },
          template: '<div :data-editable="canEdit" />',
        },
      },
    },
  });
}

async function expandDebugJsonPanels(wrapper: ReturnType<typeof mountDetail>) {
  for (const details of wrapper.findAll('details.debug-json')) {
    (details.element as HTMLDetailsElement).open = true;
    await details.trigger('toggle');
  }
}

it('shows read-only snapshot, multiple outputs and escaped bounded node values for viewer', async () => {
  const wrapper = mountDetail();
  await flushPromises();
  expect(wrapper.text()).toContain('固定流程');
  await expandDebugJsonPanels(wrapper);
  expect(wrapper.text()).toContain('end-1');
  expect(wrapper.text()).toContain('end-2');
  expect(wrapper.find('[data-editable="false"]').exists()).toBe(true);
  expect(wrapper.text()).not.toContain('取消运行');
  const node = wrapper
    .findAll('button.timeline-node')
    .findLast((button) => button.text() === '模型节点');
  expect(node).toBeDefined();
  await node!.trigger('click');
  await flushPromises();
  expect(
    wrapper.get('aside[aria-label="节点执行详情"]').findAll('details.debug-json pre'),
  ).toHaveLength(0);
  await expandDebugJsonPanels(wrapper);
  expect(wrapper.text()).toContain('Token usage 未提供');
  expect(wrapper.text()).toContain('24,000');
  expect(wrapper.text()).toContain('<img');
  expect(wrapper.find('img').exists()).toBe(false);
  const replay = wrapper.get('[aria-label="回放到事件 3"]');
  await replay.trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('回放至 #3');
  expect(wrapper.text()).not.toContain('<img');
  expect(
    vi.mocked(apiRequest).mock.calls.every(([, options]) => options?.method === undefined),
  ).toBe(true);
  wrapper.unmount();
  expect(vi.mocked(subscribeRun).mock.calls[0]?.[4].aborted).toBe(true);
});

it('shows persisted Agent model and tool steps with the actual tool result', async () => {
  const wrapper = mountDetail(false, 'succeeded', 'core.agent');
  await flushPromises();
  const node = wrapper
    .findAll('button.timeline-node')
    .findLast((button) => button.text() === 'Agent 节点');
  expect(node).toBeDefined();
  await node!.trigger('click');
  await flushPromises();
  await expandDebugJsonPanels(wrapper);
  expect(wrapper.text()).toContain('Agent Step Trace');
  expect(wrapper.text()).toContain('模型调用');
  expect(wrapper.text()).toContain('calculator');
  expect(wrapper.text()).toContain('call-calculator-1');
  expect(wrapper.text()).toContain('384');
  expect(wrapper.text()).toContain('尝试 2');
  wrapper.unmount();
});

it('shows approval details as read-only to viewers', async () => {
  const wrapper = mountDetail(false, 'waiting_approval', 'core.agent', 'pending');
  await flushPromises();
  await expandDebugJsonPanels(wrapper);
  expect(wrapper.get('[aria-label="人工审批"]').text()).toContain('http_get');
  expect(wrapper.text()).toContain('已校验工具参数（敏感值已脱敏）');
  expect(wrapper.text()).toContain('[redacted]');
  expect(wrapper.text()).not.toContain('批准并恢复');
  expect(wrapper.text()).toContain('当前角色只能查看审批信息。');
  expect(vi.mocked(apiRequest).mock.calls.some(([, options]) => options?.method === 'POST')).toBe(
    false,
  );
  wrapper.unmount();
});

it('allows an authorized editor to approve and displays the persisted decision', async () => {
  const wrapper = mountDetail(true, 'waiting_approval', 'core.agent', 'pending');
  await flushPromises();
  const approve = wrapper.findAll('button').find((button) => button.text() === '批准并恢复');
  expect(approve).toBeDefined();
  await approve!.trigger('click');
  await flushPromises();
  expect(wrapper.get('[aria-label="人工审批"]').text()).toContain('已批准');
  expect(wrapper.text()).toContain('Editor');
  expect(
    vi
      .mocked(apiRequest)
      .mock.calls.some(
        ([url, options]) =>
          url.endsWith('/approvals/approval-1/approve') && options?.method === 'POST',
      ),
  ).toBe(true);
  expect(wrapper.text()).not.toContain('批准并恢复');
  wrapper.unmount();
});

it('shows the accepted cancellation request without claiming a terminal state', async () => {
  const wrapper = mountDetail(true, 'running');
  await flushPromises();
  const cancel = wrapper.findAll('button').find((button) => button.text() === '取消运行');
  expect(cancel).toBeDefined();
  await cancel!.trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('取消请求已接受');
  expect(cancel!.attributes('disabled')).toBeDefined();
  expect(wrapper.find('header').text()).not.toContain('已取消');
  expect(
    vi.mocked(apiRequest).mock.calls.filter(([, options]) => options?.method === 'POST'),
  ).toHaveLength(1);
  wrapper.unmount();
});

it('keeps a missing run local to its workspace without a retry or stream', async () => {
  vi.mocked(apiRequest).mockRejectedValue(new ApiError('运行不存在。', 404, 'RUN_NOT_FOUND'));
  const wrapper = mount(RunDebugDetail, {
    props: { workspaceId: 'secondary', runId: 'missing', canCancel: false },
  });
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain('运行不存在');
  expect(wrapper.find('.snapshot-canvas').exists()).toBe(false);
  expect(wrapper.text()).not.toContain('重试');
  expect(vi.mocked(apiRequest).mock.calls.map(([url]) => url)).toEqual([
    '/workspaces/secondary/runs/missing',
    '/workspaces/secondary/runs/missing/snapshot',
  ]);
  expect(subscribeRun).not.toHaveBeenCalled();
  wrapper.unmount();
});
