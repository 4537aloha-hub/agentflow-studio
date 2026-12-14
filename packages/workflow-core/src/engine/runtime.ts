import { EVENT_PROTOCOL_VERSION } from '@agentflow/event-protocol';
import type { RunEvent, RunEventType } from '@agentflow/event-protocol';
import { END_NODE_TYPE, START_NODE_TYPE } from '@agentflow/node-contracts';
import type { JsonValue } from '@agentflow/shared-types';
import { classifyJoinReadiness } from '../graph.js';
import type { JoinInputState } from '../graph.js';
import { ExecutionError, ExecutionPaused } from './types.js';
import type {
  ActiveInput,
  ExecutionIssue,
  ExecutionNodeStatus,
  ExecutionOptions,
  ExecutionPlan,
  ExecutionResult,
  NodeExecutionRecord,
  NodeExecutionOutput,
  ExecutionRunStatus,
} from './types.js';
import { acceptsInput, resolvePath } from './values.js';

const transitions: Readonly<Record<ExecutionNodeStatus, readonly ExecutionNodeStatus[]>> = {
  pending: ['ready', 'skipped', 'canceled'],
  ready: ['running', 'canceled', 'skipped'],
  running: ['waiting_approval', 'succeeded', 'failed', 'canceled'],
  succeeded: [],
  failed: [],
  skipped: [],
  canceled: [],
  waiting_approval: [],
};

type MutableRecord = { -readonly [Key in keyof NodeExecutionRecord]: NodeExecutionRecord[Key] };

export async function executeWorkflow(
  plan: ExecutionPlan,
  input: unknown,
  options: ExecutionOptions,
): Promise<ExecutionResult> {
  const { runId, snapshotId } = options;
  const { workflowId } = plan;
  const signal = options.signal ?? new AbortController().signal;
  const records = new Map<string, MutableRecord>();
  const edgeStates = new Map<string, JoinInputState>();
  const events: RunEvent[] = [];
  const outputs: Array<{ nodeId: string; value: JsonValue }> = [];
  let activeEndCount = 0;
  let status: ExecutionRunStatus = 'pending';
  const started = performance.now();
  for (const node of plan.nodes) {
    records.set(node.id, { nodeId: node.id, type: node.type, status: 'pending' });
    for (const edge of node.outgoing) edgeStates.set(edge.id, 'pending');
  }

  function emit(type: RunEventType, nodeId?: string, code?: string): RunEvent {
    const event: RunEvent = {
      protocolVersion: EVENT_PROTOCOL_VERSION,
      runId,
      seq: events.length + 1,
      type,
      timestamp: new Date().toISOString(),
      payload: {
        ...(nodeId === undefined ? {} : { nodeId }),
        ...(code === undefined ? {} : { code }),
      },
    };
    events.push(event);
    return event;
  }

  function transition(
    record: MutableRecord,
    status: ExecutionNodeStatus,
    reason?: string,
  ): void | Promise<void> {
    if (!transitions[record.status].includes(status))
      throw new Error('Illegal node status transition.');
    record.status = status;
    const type =
      status === 'running'
        ? 'node.started'
        : status === 'succeeded'
          ? 'node.completed'
          : status === 'failed'
            ? 'node.failed'
            : status === 'skipped'
              ? 'node.skipped'
              : status === 'canceled'
                ? 'node.canceled'
                : undefined;
    if (!type) return;
    const event = emit(type, record.nodeId, record.error?.code ?? reason);
    return options.onNodeEvent?.(event, { ...record });
  }

  async function finish(
    terminal: ExecutionResult['status'],
    error?: ExecutionIssue,
  ): Promise<ExecutionResult> {
    if (status !== 'running' && !(status === 'pending' && terminal !== 'succeeded')) {
      throw new Error('Illegal workflow status transition.');
    }
    status = terminal;
    for (const record of records.values()) {
      if (record.status === 'pending' || record.status === 'ready') {
        await transition(
          record,
          status === 'canceled' ? 'canceled' : 'skipped',
          status === 'failed' ? 'RUN_STOPPED' : undefined,
        );
      }
    }
    emit(
      status === 'succeeded'
        ? 'run.completed'
        : status === 'canceled'
          ? 'run.canceled'
          : 'run.failed',
      undefined,
      error?.code,
    );
    return {
      runId,
      workflowId,
      snapshotId,
      status,
      outputs,
      nodes: [...records.values()],
      events,
      ...(error ? { error } : {}),
    };
  }

  function interrupted(): ExecutionIssue | undefined {
    if (signal.aborted) return { code: 'EXECUTION_CANCELED', message: '工作流已取消。' };
    if (performance.now() - started >= plan.timeoutMs)
      return { code: 'EXECUTION_TIMEOUT', message: '工作流超过运行时限。' };
    return undefined;
  }

  const initial = interrupted();
  if (initial)
    return finish(initial.code === 'EXECUTION_CANCELED' ? 'canceled' : 'failed', initial);
  status = 'running';
  emit('run.started');
  let workflowInput: unknown;
  try {
    workflowInput = structuredClone(input);
  } catch {
    workflowInput = undefined;
  }
  let steps = 0;
  for (const node of plan.nodes) {
    const interruption = interrupted();
    if (interruption)
      return finish(
        interruption.code === 'EXECUTION_CANCELED' ? 'canceled' : 'failed',
        interruption,
      );
    const record = records.get(node.id)!;
    const readiness =
      node.type === START_NODE_TYPE
        ? 'ready'
        : classifyJoinReadiness(node.incoming.map((edge) => edgeStates.get(edge.id) ?? 'pending'));
    if (readiness === 'skipped') {
      const observation = transition(record, 'skipped', 'BRANCH_NOT_ACTIVATED');
      if (observation) await observation;
      for (const edge of node.outgoing) edgeStates.set(edge.id, 'skipped');
      continue;
    }
    if (readiness !== 'ready') {
      return finish('failed', {
        code: 'INVALID_GRAPH',
        nodeId: node.id,
        message: '节点依赖没有按拓扑顺序完成。',
      });
    }
    if (steps >= plan.maxSteps) {
      return finish('failed', {
        code: 'STEP_LIMIT_EXCEEDED',
        nodeId: node.id,
        message: '工作流超过节点执行步数限制。',
      });
    }
    steps++;
    transition(record, 'ready');
    const startedObservation = transition(record, 'running');
    if (startedObservation) await startedObservation;
    const incoming: ActiveInput[] = [];
    const variables: JsonValue[] = [];
    let output: NodeExecutionOutput;
    try {
      const before = interrupted();
      if (before) throw new ExecutionError(before);
      for (const edge of node.incoming) {
        if (edgeStates.get(edge.id) !== 'succeeded') continue;
        const portValue = records.get(edge.source)?.output?.ports[edge.sourcePort];
        if (portValue === undefined) throw new Error('Active edge has no value.');
        incoming.push({
          edgeId: edge.id,
          sourceId: edge.source,
          sourcePort: edge.sourcePort,
          targetPort: edge.targetPort,
          value: portValue,
        });
      }
      if (node.type === START_NODE_TYPE) {
        if (!acceptsInput(workflowInput))
          throw new ExecutionError({
            code: 'INVALID_INPUT',
            message: '运行输入必须为有效 JSON 数据。',
          });
        record.input = workflowInput;
      } else {
        record.input = { incoming: incoming.map((entry) => ({ ...entry })), variables };
      }
      output = await node.execute({
        runId,
        workflowId,
        snapshotId,
        nodeId: node.id,
        signal,
        get remainingMs() {
          return Math.max(0, Math.floor(plan.timeoutMs - (performance.now() - started)));
        },
        workflowInput: node.type === START_NODE_TYPE ? (record.input ?? null) : null,
        incoming,
        resolve(reference) {
          const ports = records.get(reference.nodeId)?.output?.ports;
          const value = resolvePath(
            ports && Object.hasOwn(ports, reference.outputPort)
              ? ports[reference.outputPort]
              : undefined,
            reference,
          );
          variables.push({ nodeId: reference.nodeId, port: reference.outputPort, value });
          return value;
        },
      });
      const after = interrupted();
      if (after) throw new ExecutionError(after);
    } catch (cause) {
      if (cause instanceof ExecutionPaused) {
        record.status = 'waiting_approval';
        status = 'waiting_approval';
        return {
          runId,
          workflowId,
          snapshotId,
          status,
          outputs,
          nodes: [...records.values()],
          events,
        };
      }
      const issue: ExecutionIssue = {
        ...((cause instanceof ExecutionError && cause.issue.code.startsWith('LLM_')
          ? cause.issue
          : interrupted()) ??
          (cause instanceof ExecutionError
            ? cause.issue
            : { code: 'NODE_EXECUTION_FAILED', message: '节点执行异常。' })),
        nodeId: node.id,
      };
      record.error = issue;
      const canceled = issue.code === 'EXECUTION_CANCELED';
      await transition(record, canceled ? 'canceled' : 'failed');
      return finish(canceled || signal.aborted ? 'canceled' : 'failed', issue);
    }
    record.output = output;
    const completedObservation = transition(record, 'succeeded');
    if (completedObservation) await completedObservation;
    if (output.result !== undefined) outputs.push({ nodeId: node.id, value: output.result });
    if (node.type === END_NODE_TYPE) activeEndCount += 1;
    for (const edge of node.outgoing) {
      edgeStates.set(
        edge.id,
        Object.hasOwn(output.ports, edge.sourcePort) ? 'succeeded' : 'skipped',
      );
    }
  }
  return activeEndCount > 0
    ? finish('succeeded')
    : finish('failed', { code: 'NO_ACTIVE_END', message: '本次执行没有到达任何 End 节点。' });
}
