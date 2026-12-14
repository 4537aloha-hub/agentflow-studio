import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/http';
import type { RunSummary } from './run-stream';
import { createWorkflowRun, runHistory } from './run-stream';
import WorkflowRunMonitor from './WorkflowRunMonitor.vue';

vi.mock('./run-stream', async (original) => ({
  ...(await original<typeof import('./run-stream')>()),
  createWorkflowRun: vi.fn(),
  runHistory: vi.fn(),
  subscribeRun: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const props = {
  workspaceId: 'workspace-a',
  workflowId: 'workflow-a',
  runId: '',
  draftRevision: 3,
  dirty: false,
  canRun: true,
};

const created: RunSummary = {
  runId: 'run-a',
  workspaceId: 'workspace-a',
  workflowId: 'workflow-a',
  workflowVersionId: null,
  snapshotRevision: 3,
  executionAttempt: 0,
  status: 'queued',
  createdAt: '2026-11-30T00:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
  snapshotId: 'run-a',
  workflow: { name: 'Agent workflow' },
  createdBy: { id: 'owner', displayName: 'Owner' },
  result: null,
  error: null,
};

async function mountMonitor(overrides: Partial<typeof props> = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/monitor', name: 'monitor', component: WorkflowRunMonitor },
      { path: '/runs', name: 'run-debug', component: { template: '<div />' } },
    ],
  });
  await router.push('/monitor');
  const wrapper = mount(WorkflowRunMonitor, {
    props: { ...props, ...overrides },
    global: { plugins: [router] },
  });
  await flushPromises();
  return { wrapper, router };
}

it('creates a run with the saved revision and selects its returned run ID', async () => {
  vi.mocked(runHistory).mockResolvedValue({ items: [] });
  vi.mocked(createWorkflowRun).mockResolvedValue(created);
  vi.stubGlobal('crypto', { randomUUID: () => 'idempotency-key' });
  const { wrapper } = await mountMonitor();
  await wrapper.get('#run-monitor-input').setValue('{"message":"calculate 128 + 256"}');
  await wrapper.get('form').trigger('submit.prevent');
  await flushPromises();

  expect(createWorkflowRun).toHaveBeenCalledExactlyOnceWith(
    'workspace-a',
    'workflow-a',
    { message: 'calculate 128 + 256' },
    3,
    'idempotency-key',
  );
  expect(wrapper.emitted('select')).toEqual([['run-a']]);
  expect(wrapper.text()).not.toContain('运行历史加载失败');
  wrapper.unmount();
});

it('does not run unsaved edits and reports invalid JSON without a request', async () => {
  vi.mocked(runHistory).mockResolvedValue({ items: [] });
  const dirty = await mountMonitor({ dirty: true });
  expect(dirty.wrapper.get('button[aria-label="运行工作流"]').attributes('disabled')).toBeDefined();
  await dirty.wrapper.get('form').trigger('submit.prevent');
  expect(createWorkflowRun).not.toHaveBeenCalled();
  dirty.wrapper.unmount();

  const clean = await mountMonitor();
  await clean.wrapper.get('#run-monitor-input').setValue('{invalid');
  await clean.wrapper.get('form').trigger('submit.prevent');
  expect(clean.wrapper.get('[role="alert"]').text()).toContain('运行输入必须是有效 JSON');
  expect(createWorkflowRun).not.toHaveBeenCalled();
  clean.wrapper.unmount();
});

it('shows the actual API status and error code when workflow history fails', async () => {
  vi.mocked(runHistory).mockRejectedValue(
    new ApiError('当前无权读取工作流。', 403, 'WORKSPACE_FORBIDDEN'),
  );
  const { wrapper } = await mountMonitor();
  const error = wrapper.get('[role="alert"]').text();
  expect(error).toContain('HTTP 403');
  expect(error).toContain('WORKSPACE_FORBIDDEN');
  wrapper.unmount();
});

it('reloads history when the workspace or workflow changes in place', async () => {
  vi.mocked(runHistory).mockResolvedValue({ items: [] });
  const { wrapper } = await mountMonitor();
  await wrapper.setProps({ workspaceId: 'workspace-b', workflowId: 'workflow-b' });
  await flushPromises();
  expect(runHistory).toHaveBeenCalledTimes(2);
  expect(vi.mocked(runHistory).mock.calls[1]?.slice(0, 2)).toEqual(['workspace-b', 'workflow-b']);
  wrapper.unmount();
});
