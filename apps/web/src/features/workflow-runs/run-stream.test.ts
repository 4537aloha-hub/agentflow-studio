import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch, apiRequest } from '@/api/http';
import { newRunState } from './run-state';
import { createWorkflowRun, subscribeRun } from './run-stream';

vi.mock('@/api/http', async (original) => ({
  ...(await original<typeof import('@/api/http')>()),
  apiFetch: vi.fn(),
  apiRequest: vi.fn(),
}));

afterEach(() => vi.resetAllMocks());

function frame(seq: number, type: string, nodeId?: string) {
  const body = JSON.stringify({ runId: 'run', seq, type, protocolVersion: 1, payload: { nodeId } });
  return `id: ${seq}\nevent: ${type}\ndata: ${body}\n\n`;
}

function stream(frames: string) {
  return new Response(frames, { headers: { 'Content-Type': 'text/event-stream' } });
}

it('creates a run from the exact workspace, workflow and saved draft revision', async () => {
  vi.mocked(apiRequest).mockResolvedValue({
    runId: 'run',
    workspaceId: 'space',
    workflowId: 'workflow',
  });
  await createWorkflowRun('space', 'workflow', { message: 'hello' }, 7, 'request-1');
  expect(apiRequest).toHaveBeenCalledExactlyOnceWith('/workspaces/space/workflows/workflow/runs', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'request-1' },
    body: JSON.stringify({ input: { message: 'hello' }, draftRevision: 7 }),
  });
});

it('resumes from the last applied sequence and synchronizes a terminal snapshot', async () => {
  const detail = { runId: 'run', workspaceId: 'space', workflowId: 'workflow' };
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ ...detail, status: 'queued' })
    .mockResolvedValueOnce({ ...detail, status: 'succeeded' })
    .mockResolvedValueOnce({ items: [{ nodeId: 'template', status: 'succeeded' }], total: 1 });
  vi.mocked(apiFetch)
    .mockResolvedValueOnce(stream(frame(1, 'run.started') + frame(3, 'node.completed', 'template')))
    .mockResolvedValueOnce(
      stream(
        frame(2, 'node.started', 'template') +
          frame(3, 'node.completed', 'template') +
          frame(4, 'run.completed'),
      ),
    );
  const state = newRunState('run');
  const connection = vi.fn();
  await subscribeRun('space', 'workflow', 'run', state, AbortSignal.timeout(4000), {
    detail: vi.fn(),
    state: vi.fn(),
    connection,
  });
  expect(vi.mocked(apiFetch)).toHaveBeenCalledTimes(2);
  expect(vi.mocked(apiFetch).mock.calls[1]?.[1]?.headers).toMatchObject({ 'Last-Event-ID': '1' });
  expect(connection).toHaveBeenLastCalledWith('ended');
  expect(state.seq).toBe(4);
  expect(state.nodes.get('template')).toBe('succeeded');
});

it('does not open a stream for a run belonging to another workflow', async () => {
  vi.mocked(apiRequest).mockResolvedValue({
    runId: 'run',
    workspaceId: 'space',
    workflowId: 'other',
  });
  const connection = vi.fn();
  await subscribeRun('space', 'workflow', 'run', newRunState('run'), AbortSignal.timeout(4000), {
    detail: vi.fn(),
    state: vi.fn(),
    connection,
  });
  expect(apiFetch).not.toHaveBeenCalled();
  expect(connection).toHaveBeenLastCalledWith('forbidden');
});
