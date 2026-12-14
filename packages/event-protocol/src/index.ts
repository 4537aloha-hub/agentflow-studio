import type { JsonValue } from '@agentflow/shared-types';

export const EVENT_PROTOCOL_VERSION = 1 as const;

export const RUN_EVENT_TYPES = [
  'run.queued',
  'run.started',
  'run.waiting_approval',
  'run.resumed',
  'run.cancel_requested',
  'node.started',
  'node.delta',
  'node.completed',
  'node.failed',
  'node.skipped',
  'node.canceled',
  'node.waiting_approval',
  'agent.step.started',
  'agent.step.completed',
  'agent.step.failed',
  'agent.step.waiting_approval',
  'approval.required',
  'approval.approved',
  'approval.rejected',
  'approval.expired',
  'approval.canceled',
  'run.completed',
  'run.failed',
  'run.canceled',
] as const;

export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

export function runEventChannel(prefix: string): string {
  return `${prefix}:run-events-v1`;
}

export function isTerminalRunStatus(status: string): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'canceled';
}

export interface RunEvent {
  protocolVersion: typeof EVENT_PROTOCOL_VERSION;
  runId: string;
  seq: number;
  type: RunEventType;
  timestamp: string;
  payload: JsonValue;
}
