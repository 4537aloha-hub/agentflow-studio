import { describe, expect, it } from 'vitest';
import type { AgentTraceApproval, AgentTraceNodeRun, AgentTraceStep } from './agent-trace';
import { projectAgentTrace } from './agent-trace';

const runId = 'run-1';

function step(overrides: Partial<AgentTraceStep> = {}): AgentTraceStep {
  return {
    id: 'step-http-waiting',
    runId,
    nodeRunId: 'node-run-1',
    nodeId: 'agent',
    attempt: 1,
    stepIndex: 3,
    kind: 'tool',
    logicalCallId: 'agent-tool-2-0',
    toolCallId: 'mock-http-1',
    toolName: 'http_get',
    status: 'waiting_approval',
    input: { url: 'https://example.test/' },
    output: null,
    errorCode: null,
    durationMs: null,
    startedAt: '2026-12-07T12:00:00.000Z',
    finishedAt: null,
    ...overrides,
  };
}

function nodeRun(
  id: string,
  attempt: number,
  agentSteps: AgentTraceStep[],
  run = runId,
): AgentTraceNodeRun {
  return {
    id,
    runId: run,
    nodeId: 'agent',
    attempt,
    nodeType: 'core.agent',
    status: 'succeeded',
    agentSteps,
  };
}

function approval(overrides: Partial<AgentTraceApproval> = {}): AgentTraceApproval {
  return {
    id: 'approval-1',
    runId,
    nodeRunId: 'node-run-1',
    agentStepId: 'step-http-waiting',
    nodeId: 'agent',
    attempt: 1,
    logicalCallId: 'agent-tool-2-0',
    toolCallId: 'mock-http-1',
    status: 'pending',
    ...overrides,
  };
}

describe('Agent conversation trace projection', () => {
  it('shows one waiting step before an approval decision', () => {
    const trace = projectAgentTrace(runId, [nodeRun('node-run-1', 1, [step()])], [approval()]);

    expect(trace).toHaveLength(1);
    expect(trace[0]).toMatchObject({ id: 'step-http-waiting', status: 'waiting_approval' });
  });

  it('shows approved instead of a stale waiting state until the resumed step is persisted', () => {
    const trace = projectAgentTrace(
      runId,
      [nodeRun('node-run-1', 1, [step()])],
      [approval({ status: 'approved' })],
    );

    expect(trace).toHaveLength(1);
    expect(trace[0]).toMatchObject({ id: 'step-http-waiting', status: 'approved' });
  });

  it('replaces only the approved checkpoint step after resume and preserves earlier completed steps', () => {
    const calculator = step({
      id: 'step-calculator',
      stepIndex: 1,
      kind: 'tool',
      logicalCallId: 'agent-tool-0-0',
      toolCallId: 'mock-calculator-1',
      toolName: 'calculator',
      status: 'succeeded',
      input: { expression: '128 + 256' },
      output: { value: 384 },
      durationMs: 18,
      finishedAt: '2026-12-07T12:00:00.018Z',
    });
    const resumedHttp = step({
      id: 'step-http-resumed',
      nodeRunId: 'node-run-2',
      attempt: 2,
      status: 'succeeded',
      output: { status: 200 },
      durationMs: 1200,
      startedAt: '2026-12-07T12:00:01.000Z',
      finishedAt: '2026-12-07T12:00:02.200Z',
    });
    const finalModel = step({
      id: 'step-model-final',
      nodeRunId: 'node-run-2',
      attempt: 2,
      stepIndex: 4,
      kind: 'model',
      logicalCallId: 'agent-model-4',
      toolCallId: null,
      toolName: null,
      status: 'succeeded',
      durationMs: 45,
      startedAt: '2026-12-07T12:00:02.250Z',
      finishedAt: '2026-12-07T12:00:02.295Z',
    });

    const trace = projectAgentTrace(
      runId,
      [
        nodeRun('node-run-1', 1, [calculator, step()]),
        nodeRun('node-run-2', 2, [resumedHttp, finalModel]),
      ],
      [approval({ status: 'approved' })],
    );

    expect(trace.map(({ id }) => id)).toEqual([
      'step-calculator',
      'step-http-resumed',
      'step-model-final',
    ]);
    expect(trace.filter(({ toolName }) => toolName === 'http_get')).toHaveLength(1);
    expect(trace.find(({ id }) => id === 'step-http-resumed')?.status).toBe('succeeded');
  });

  it.each([
    ['rejected', 'failed'],
    ['expired', 'failed'],
    ['canceled', 'canceled'],
  ] as const)('projects a %s approval to a terminal step state', (approvalStatus, stepStatus) => {
    const trace = projectAgentTrace(
      runId,
      [nodeRun('node-run-1', 1, [step()])],
      [approval({ status: approvalStatus })],
    );

    expect(trace[0]).toMatchObject({ id: 'step-http-waiting', status: stepStatus });
  });

  it('does not merge different ToolCalls, NodeRuns, attempts, or Runs', () => {
    const otherCall = step({
      id: 'step-http-other-call',
      nodeRunId: 'node-run-2',
      attempt: 2,
      logicalCallId: 'agent-tool-3-0',
      toolCallId: 'mock-http-2',
      status: 'succeeded',
    });
    const wrongCall = step({
      id: 'step-http-wrong-call',
      nodeRunId: 'node-run-2',
      attempt: 2,
      toolCallId: 'different-tool-call',
      status: 'succeeded',
    });
    const foreignRunStep = step({ id: 'foreign-run-step', runId: 'run-2' });
    const trace = projectAgentTrace(
      runId,
      [
        nodeRun('node-run-1', 1, [step()]),
        nodeRun('node-run-2', 2, [otherCall, wrongCall]),
        nodeRun('foreign-node-run', 1, [foreignRunStep], 'run-2'),
      ],
      [approval({ status: 'approved' })],
    );

    expect(trace.map(({ id }) => id)).toEqual([
      'step-http-waiting',
      'step-http-other-call',
      'step-http-wrong-call',
    ]);
    expect(trace[0]).toMatchObject({ status: 'approved', attempt: 1 });
  });

  it('is idempotent across repeated snapshots and de-duplicates by stable AgentStep id', () => {
    const waiting = step();
    const rows = [nodeRun('node-run-1', 1, [waiting, { ...waiting }])];
    const first = projectAgentTrace(runId, rows, [approval()]);
    const repeated = projectAgentTrace(runId, rows, [approval()]);

    expect(first).toHaveLength(1);
    expect(repeated).toEqual(first);
  });
});
