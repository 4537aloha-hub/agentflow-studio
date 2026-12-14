import { ApiError, apiFetch, apiRequest } from '@/api/http';
import { readSse } from '@agentflow/stream-client';
import type { NodeRunStatus, WorkflowRunStatus } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';
import { createFrameBatcher } from './event-batcher';
import { acceptEvent, decodeRunEvent, newRunState, runIsTerminal } from './run-state';
import type { RunState } from './run-state';

export interface RunSummary {
  runId: string;
  workspaceId: string;
  workflowId: string;
  workflowVersionId: string | null;
  snapshotRevision: number;
  executionAttempt: number;
  status: WorkflowRunStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  cancelRequestedAt: string | null;
  snapshotId: string;
  workflow: { name: string };
  createdBy: { id: string; displayName: string | null };
  result: JsonValue;
  error: { code: string; message: string | null } | null;
}
export type ConnectionStatus =
  'connecting' | 'connected' | 'reconnecting' | 'offline' | 'forbidden' | 'ended';

export function runHistory(workspaceId: string, workflowId: string, signal: AbortSignal) {
  return apiRequest<{ items: RunSummary[] }>(
    `/workspaces/${workspaceId}/workflows/${workflowId}/runs?pageSize=12`,
    { signal },
  );
}

export function createWorkflowRun(
  workspaceId: string,
  workflowId: string,
  input: unknown,
  draftRevision: number,
  idempotencyKey: string,
  workflowVersionId?: string,
) {
  return apiRequest<RunSummary>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/runs`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(
        workflowVersionId ? { input, workflowVersionId } : { input, draftRevision },
      ),
    },
  );
}

export function runRequestError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return `${error.message}（HTTP ${error.status} · ${error.code}）`;
  return error instanceof Error ? error.message : fallback;
}

function pause(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

export async function subscribeRun(
  workspaceId: string,
  workflowId: string,
  runId: string,
  state: RunState,
  signal: AbortSignal,
  callbacks: {
    detail: (value: RunSummary) => void;
    state: () => void;
    connection: (value: ConnectionStatus) => void;
  },
) {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/runs/${encodeURIComponent(runId)}`;
  let failures = 0;
  let rewound = false;
  let initialized = false;
  let synchronized = false;
  const stateBatcher = createFrameBatcher(() => {
    if (!signal.aborted) callbacks.state();
  });

  async function snapshots() {
    const detail = await apiRequest<RunSummary>(base, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (
      detail.workspaceId !== workspaceId ||
      detail.workflowId !== workflowId ||
      detail.runId !== runId
    )
      throw new ApiError('运行不属于本工作流。', 404, 'RUN_SCOPE');
    if (!signal.aborted) callbacks.detail(detail);
    return detail;
  }

  async function syncTerminal() {
    const detail = await snapshots();
    if (!runIsTerminal(detail.status)) throw new Error('Unexpected stream end.');
    const nodes = new Map<string, NodeRunStatus>();
    const attemptFilter = detail.executionAttempt > 0 ? `&attempt=${detail.executionAttempt}` : '';
    for (let page = 1; page <= 2; page++) {
      const batch = await apiRequest<{
        items: { nodeId: string; status: NodeRunStatus }[];
        total: number;
      }>(`${base}/nodes?page=${page}&pageSize=50&view=summary${attemptFilter}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      for (const node of batch.items) nodes.set(node.nodeId, node.status);
      if (page * 50 >= batch.total) break;
    }
    if (signal.aborted) return;
    state.status = detail.status;
    if (nodes.size) state.nodes = nodes;
    synchronized = true;
    stateBatcher.cancel();
    callbacks.state();
    callbacks.connection('ended');
  }

  while (!signal.aborted && !synchronized) {
    const attempt = new AbortController();
    const cleanup = () => {
      stateBatcher.cancel();
      attempt.abort();
    };
    signal.addEventListener('abort', cleanup, { once: true });
    let idle: ReturnType<typeof setTimeout> | undefined;
    const keepalive = () => {
      clearTimeout(idle);
      idle = setTimeout(cleanup, 36_000);
    };
    const before = state.seq;
    try {
      callbacks.connection(failures ? 'reconnecting' : 'connecting');
      keepalive();
      if (!initialized) {
        await snapshots();
        initialized = true;
      }
      if (runIsTerminal(state.status)) {
        await syncTerminal();
        return;
      }
      const result = await apiFetch(`${base}/stream?cursorRunId=${encodeURIComponent(runId)}`, {
        signal: attempt.signal,
        redirect: 'error',
        headers: { Accept: 'text/event-stream', 'Last-Event-ID': String(state.seq) },
      });
      if (result.status === 204) {
        await syncTerminal();
        return;
      }
      if (
        !result.body ||
        !/^text\/event-stream(?:;|$)/i.test(result.headers.get('content-type') ?? '')
      ) {
        await result.body?.cancel();
        throw new Error('Unexpected run stream content type.');
      }
      callbacks.connection('connected');
      const reader = result.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            keepalive();
            controller.enqueue(chunk);
          },
        }),
      );
      for await (const message of readSse(reader)) {
        if (signal.aborted) return;
        const previous = state.seq;
        const decoded = decodeRunEvent(message);
        acceptEvent(state, decoded);
        if (state.seq !== previous && decoded.type !== 'node.delta') {
          stateBatcher.schedule();
        }
        if (runIsTerminal(state.status)) break;
      }
      if (runIsTerminal(state.status)) {
        await syncTerminal();
        return;
      }
      stateBatcher.flushNow();
      if (signal.aborted) return;
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && [400, 401, 403, 404].includes(error.status)) {
        callbacks.connection('forbidden');
        return;
      }
      if (error instanceof ApiError && error.code === 'RUN_CURSOR_AHEAD' && !rewound) {
        Object.assign(state, newRunState(runId));
        callbacks.state();
        rewound = true;
      }
      if (error instanceof Error && error.message === 'Event gap exceeds buffer limit.') {
        state.pending.clear();
      }
    } finally {
      stateBatcher.cancel();
      clearTimeout(idle);
      attempt.abort();
      signal.removeEventListener('abort', cleanup);
    }
    failures = state.seq > before ? 0 : failures + 1;
    if (failures >= 6) {
      callbacks.connection('offline');
      return;
    }
    callbacks.connection('reconnecting');
    await pause(Math.min(8_000, 400 * 2 ** failures), signal);
  }
}
