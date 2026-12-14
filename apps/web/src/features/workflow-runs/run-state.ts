import type { SseMessage } from '@agentflow/stream-client';
import type { NodeRunStatus, WorkflowRunStatus } from '@agentflow/shared-types';

export interface StreamEvent {
  runId: string;
  seq: number;
  type: string;
  protocolVersion: number;
  nodeId?: string;
  attempt?: number;
  code?: string;
}

export interface RunState {
  readonly runId: string;
  seq: number;
  status: WorkflowRunStatus;
  attempt: number;
  cancelRequested: boolean;
  nodes: Map<string, NodeRunStatus>;
  pending: Map<number, StreamEvent>;
}

export const nodeStatusLabels: Record<NodeRunStatus, string> = {
  pending: '等待',
  running: '运行中',
  succeeded: '成功',
  failed: '失败',
  skipped: '跳过',
  canceled: '已取消',
  waiting_approval: '等待审批',
};

export function newRunState(runId: string): RunState {
  return {
    runId,
    seq: 0,
    status: 'queued',
    attempt: 0,
    cancelRequested: false,
    nodes: new Map(),
    pending: new Map(),
  };
}

export function decodeRunEvent(message: SseMessage): StreamEvent {
  const body: unknown = JSON.parse(message.data);
  if (!body || typeof body !== 'object') throw new Error('Invalid run event.');
  const row = body as Record<string, unknown>;
  if (
    typeof row.runId !== 'string' ||
    typeof row.seq !== 'number' ||
    !Number.isSafeInteger(row.seq) ||
    row.seq < 1 ||
    typeof row.type !== 'string' ||
    row.type !== message.event ||
    String(row.seq) !== message.id ||
    typeof row.protocolVersion !== 'number'
  )
    throw new Error('Invalid run event envelope.');
  return normalizeRunEvent({
    runId: row.runId,
    seq: row.seq,
    type: row.type,
    protocolVersion: row.protocolVersion,
    payload: row.payload,
  });
}

export function normalizeRunEvent(
  row: Omit<StreamEvent, 'nodeId' | 'attempt' | 'code'> & { payload: unknown },
): StreamEvent {
  const payload = row.payload as { nodeId?: unknown; attempt?: unknown; code?: unknown } | null;
  return {
    runId: row.runId,
    seq: row.seq,
    type: row.type,
    protocolVersion: row.protocolVersion,
    ...(typeof payload?.nodeId === 'string' ? { nodeId: payload.nodeId } : {}),
    ...(typeof payload?.attempt === 'number' ? { attempt: payload.attempt } : {}),
    ...(typeof payload?.code === 'string' ? { code: payload.code } : {}),
  };
}

export function runIsTerminal(status: WorkflowRunStatus) {
  return status === 'succeeded' || status === 'failed' || status === 'canceled';
}

const nodeTransitions: Record<string, NodeRunStatus> = {
  'node.started': 'running',
  'node.completed': 'succeeded',
  'node.failed': 'failed',
  'node.skipped': 'skipped',
  'node.canceled': 'canceled',
  'node.waiting_approval': 'waiting_approval',
};

export function acceptEvent(state: RunState, event: StreamEvent) {
  if (event.runId !== state.runId || event.seq <= state.seq || state.pending.has(event.seq)) return;
  if (event.seq > state.seq + 128 || state.pending.size >= 128)
    throw new Error('Event gap exceeds buffer limit.');
  state.pending.set(event.seq, event);
  while (true) {
    const next = state.pending.get(state.seq + 1);
    if (!next) break;
    state.pending.delete(next.seq);
    state.seq = next.seq;
    if (next.protocolVersion !== 1 || runIsTerminal(state.status)) continue;
    switch (next.type) {
      case 'run.queued':
        state.status = 'queued';
        break;
      case 'run.started':
        state.status = 'running';
        state.attempt = next.attempt ?? state.attempt + 1;
        state.nodes.clear();
        break;
      case 'run.waiting_approval':
        state.status = 'waiting_approval';
        break;
      case 'run.resumed':
        state.status = 'queued';
        break;
      case 'run.cancel_requested':
        state.cancelRequested = true;
        break;
      case 'run.completed':
        state.status = 'succeeded';
        break;
      case 'run.failed':
        state.status = 'failed';
        break;
      case 'run.canceled':
        state.status = 'canceled';
        break;
      default: {
        const status = Object.hasOwn(nodeTransitions, next.type)
          ? nodeTransitions[next.type]
          : undefined;
        if (
          status &&
          next.nodeId &&
          (next.attempt === undefined || state.attempt === next.attempt) &&
          (state.nodes.has(next.nodeId) || state.nodes.size < 100)
        ) {
          state.nodes.set(next.nodeId, status);
        }
      }
    }
  }
}
