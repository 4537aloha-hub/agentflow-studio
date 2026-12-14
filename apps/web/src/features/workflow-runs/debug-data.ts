import type { JsonValue, NodeRunStatus } from '@agentflow/shared-types';
import { acceptEvent, newRunState, normalizeRunEvent } from './run-state';

export interface DebugEvent {
  seq: number;
  timestamp: string;
  runId: string;
  protocolVersion: number;
  type: string;
  payload: unknown;
}

export type AgentStepStatus =
  'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'indeterminate' | 'canceled';

export interface DebugAgentStep {
  id: string;
  nodeId: string;
  attempt: number;
  stepIndex: number;
  kind: 'model' | 'tool';
  logicalCallId: string;
  status: AgentStepStatus;
  toolCallId: string | null;
  toolName: string | null;
  input: JsonValue;
  output: JsonValue;
  usage: JsonValue;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface DebugNodeSummary {
  id: string;
  nodeId: string;
  nodeType: string | null;
  attempt: number;
  status: NodeRunStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  errorCode: string | null;
  safeErrorMessage: string | null;
  agentSteps: DebugAgentStep[];
}

export interface DebugNode extends DebugNodeSummary {
  input: JsonValue;
  output: JsonValue;
  hasInput: boolean;
  hasOutput: boolean;
  llmCall: { provider: string; model: string; status: string; errorCode: string | null } | null;
  agentSteps: DebugAgentStep[];
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface EventPage {
  items: DebugEvent[];
  nextAfterSeq: number;
  hasMore: boolean;
}

export const runLabels = {
  queued: '排队中',
  running: '运行中',
  waiting_approval: '等待审批',
  succeeded: '成功',
  failed: '失败',
  canceled: '已取消',
};

const eventLabels: Record<string, string> = {
  'run.queued': '进入队列',
  'run.started': '开始尝试',
  'run.completed': '运行成功',
  'run.failed': '运行失败',
  'run.cancel_requested': '请求取消',
  'run.canceled': '运行已取消',
  'node.started': '开始执行',
  'node.completed': '节点成功',
  'node.failed': '节点失败',
  'node.skipped': '节点跳过',
  'node.canceled': '节点已取消',
  'agent.step.started': 'Agent 开始一步',
  'agent.step.completed': 'Agent 步骤完成',
  'agent.step.failed': 'Agent 步骤失败或中断',
  'agent.step.waiting_approval': 'Agent 等待工具审批',
  'approval.required': '等待工具审批',
  'approval.approved': '工具审批已批准',
  'approval.rejected': '工具审批已拒绝',
  'approval.expired': '工具审批已过期',
  'approval.canceled': '工具审批已取消',
  'run.waiting_approval': '等待人工审批',
  'run.resumed': '审批后恢复运行',
  'node.waiting_approval': '节点等待审批',
};

export const agentStepStatusLabels = {
  running: '运行中',
  waiting_approval: '等待审批',
  succeeded: '成功',
  failed: '失败',
  indeterminate: '结果未知',
  canceled: '已取消',
} as const;

export function eventLabel(type: string) {
  return Object.hasOwn(eventLabels, type) ? eventLabels[type] : type;
}

export function replayRun(runId: string, events: readonly DebugEvent[], target: number) {
  const state = newRunState(runId);
  const ordered = events.filter((event) => event.seq <= target).sort((a, b) => a.seq - b.seq);
  for (const event of ordered) {
    if (event.runId !== runId || event.seq <= state.seq) continue;
    if (event.seq !== state.seq + 1) break;
    acceptEvent(state, normalizeRunEvent(event));
  }
  return { state, gap: state.seq !== target };
}

export function timeText(value: string | null) {
  return value ? new Date(value).toLocaleString('zh-CN') : '—';
}

export function runJson(value: JsonValue, present: boolean) {
  if (!present) return { text: '未记录', clipped: false, copyable: false };
  const text = JSON.stringify(value, null, 2);
  return { text: text.slice(0, 24_000), clipped: text.length > 24_000, copyable: true };
}
