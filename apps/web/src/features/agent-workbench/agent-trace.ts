export type TraceApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'canceled';

export interface AgentTraceStep {
  id: string;
  runId: string;
  nodeRunId: string | null;
  nodeId: string;
  attempt: number;
  stepIndex: number;
  kind: 'model' | 'tool';
  logicalCallId: string;
  toolCallId: string | null;
  toolName: string | null;
  status: string;
  input: unknown;
  output: unknown;
  errorCode: string | null;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AgentTraceLlmCall {
  provider?: string | null;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
}

export interface AgentTraceNodeRun {
  id: string;
  runId: string;
  nodeId: string;
  attempt: number;
  nodeType: string | null;
  status: string;
  durationMs?: number | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  input?: unknown;
  output?: unknown;
  errorCode?: string | null;
  safeErrorMessage?: string | null;
  llmCall?: AgentTraceLlmCall | null;
  agentSteps: AgentTraceStep[];
}

export interface AgentTraceApproval {
  id: string;
  runId: string;
  nodeRunId: string;
  agentStepId: string;
  nodeId: string;
  attempt: number;
  logicalCallId: string;
  toolCallId: string;
  status: TraceApprovalStatus;
}

/**
 * Projects the persisted AgentStep history into the conversation's main trace.
 * A resumed approval is the only case where a step from a later attempt replaces
 * its waiting row: the approval's AgentStep FK and ToolCall identity must both match.
 */
export function projectAgentTrace(
  runId: string | null,
  nodeRuns: readonly AgentTraceNodeRun[],
  approvals: readonly AgentTraceApproval[],
): AgentTraceStep[] {
  if (!runId) return [];

  const uniqueSteps = new Map<string, AgentTraceStep>();
  for (const node of nodeRuns) {
    if (node.runId !== runId) continue;
    for (const step of node.agentSteps) {
      if (
        step.runId !== runId ||
        step.nodeRunId !== node.id ||
        step.nodeId !== node.nodeId ||
        step.attempt !== node.attempt
      )
        continue;
      uniqueSteps.set(step.id, step);
    }
  }

  const steps = [...uniqueSteps.values()].map((step) => ({ ...step }));
  const approvalsByStepId = new Map(
    approvals
      .filter((approval) => approval.runId === runId)
      .map((approval) => [approval.agentStepId, approval]),
  );
  const supersededStepIds = new Set<string>();

  for (const step of steps) {
    const approval = approvalsByStepId.get(step.id);
    if (
      !approval ||
      approval.status !== 'approved' ||
      step.status !== 'waiting_approval' ||
      approval.nodeRunId !== step.nodeRunId ||
      approval.nodeId !== step.nodeId ||
      approval.attempt !== step.attempt ||
      approval.logicalCallId !== step.logicalCallId ||
      approval.toolCallId !== step.toolCallId
    )
      continue;

    const resumedStepExists = steps.some(
      (candidate) =>
        candidate.runId === runId &&
        candidate.kind === 'tool' &&
        candidate.nodeId === approval.nodeId &&
        candidate.nodeRunId !== approval.nodeRunId &&
        candidate.attempt > approval.attempt &&
        candidate.logicalCallId === approval.logicalCallId &&
        candidate.toolCallId === approval.toolCallId,
    );
    if (resumedStepExists) supersededStepIds.add(step.id);
  }

  return steps
    .filter((step) => !supersededStepIds.has(step.id))
    .map((step) => {
      const approval = approvalsByStepId.get(step.id);
      if (!approval || step.status !== 'waiting_approval') return step;

      const status =
        approval.status === 'approved'
          ? 'approved'
          : approval.status === 'rejected' || approval.status === 'expired'
            ? 'failed'
            : approval.status === 'canceled'
              ? 'canceled'
              : step.status;
      const errorCode =
        step.errorCode ??
        (approval.status === 'rejected'
          ? 'APPROVAL_REJECTED'
          : approval.status === 'expired'
            ? 'APPROVAL_EXPIRED'
            : null);
      return { ...step, status, errorCode };
    })
    .sort(
      (left, right) =>
        left.stepIndex - right.stepIndex ||
        left.startedAt.localeCompare(right.startedAt) ||
        left.attempt - right.attempt,
    );
}
