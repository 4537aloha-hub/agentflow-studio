import { describe, expect, it, vi } from 'vitest';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNodeInstance,
} from '@agentflow/workflow-schema';
import type { JsonValue } from '@agentflow/shared-types';
import { compileWorkflow, executeWorkflow, ExecutionError } from '../src/index.js';
import type { ExecutionPlan } from '../src/index.js';

const options = { runId: 'run-test', snapshotId: 'fixture-v1' };
function node(
  id: string,
  kind: string,
  fields: Record<string, JsonValue> = {},
): WorkflowNodeInstance {
  return { id, type: `core.${kind}`, definitionVersion: 1, config: { name: id, ...fields } };
}
function edge(source: string, target: string, sourcePort = 'output'): WorkflowEdge {
  return {
    id: `${source}:${sourcePort}:${target}`,
    source,
    sourcePort,
    target,
    targetPort: 'input',
  };
}
function definition(nodes: WorkflowNodeInstance[], edges: WorkflowEdge[]): WorkflowDefinition {
  return {
    ...createEmptyWorkflowDefinition('fixture'),
    inputs: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        score: { type: 'number' },
        enabled: { type: 'boolean' },
        optional: { type: 'string' },
        nil: { type: 'null' },
        nested: {
          type: 'object',
          properties: { lines: { type: 'array', items: { type: 'string' } } },
          required: ['lines'],
          additionalProperties: false,
        },
      },
      required: ['message', 'score', 'enabled'],
      additionalProperties: false,
    },
    nodes,
    edges,
  };
}
const input = { message: 'Hello', score: 8, enabled: true };
function planFor(source: WorkflowDefinition): ExecutionPlan {
  const compiled = compileWorkflow(source);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
  return compiled.plan;
}
function issues(source: unknown) {
  const compiled = compileWorkflow(source);
  if (compiled.ok) throw new Error('Expected compilation failure.');
  return compiled.issues;
}
function linear(template?: string): WorkflowDefinition {
  if (template === undefined)
    return definition([node('start', 'start'), node('end', 'end')], [edge('start', 'end')]);
  return definition(
    [node('start', 'start'), node('template', 'template', { template }), node('end', 'end')],
    [edge('start', 'template'), edge('template', 'end')],
  );
}
function branching(join = false): WorkflowDefinition {
  const nodes = [
    node('start', 'start'),
    node('template', 'template', { template: 'Value: {{start.output.message}}' }),
    node('check', 'condition', {
      expression: '{{start.output.score}}',
      operator: 'greater_than',
      compareValue: '5',
    }),
    node(
      'yes',
      join ? 'template' : 'end',
      join ? { template: 'yes' } : { resultTemplate: '{{template.output.text}}' },
    ),
    node(
      'no',
      join ? 'template' : 'end',
      join ? { template: 'no' } : { resultTemplate: 'below threshold' },
    ),
  ];
  const edges = [
    edge('start', 'template'),
    edge('template', 'check'),
    edge('check', 'yes', 'true'),
    edge('check', 'no', 'false'),
  ];
  if (join) {
    nodes.push(node('join', 'end'));
    edges.push(edge('yes', 'join'), edge('no', 'join'));
  }
  return definition(nodes, edges);
}

describe('compileWorkflow', () => {
  it('compiles an immutable topological plan with predecessor and successor lookup', () => {
    const source = branching(true);
    const original = structuredClone(source);
    const plan = planFor(source);
    expect(source).toEqual(original);
    expect(plan.nodes.map(({ id }) => id)).toEqual([
      'start',
      'template',
      'check',
      'no',
      'yes',
      'join',
    ]);
    expect(plan.getNode('check')?.outgoing.map(({ sourcePort }) => sourcePort)).toEqual([
      'false',
      'true',
    ]);
    expect(plan.getNode('join')?.incoming).toHaveLength(2);
    expect(Object.isFrozen(plan.nodes)).toBe(true);
    expect(Object.isFrozen(plan.getNode('check')?.outgoing[0])).toBe(true);
  });

  it('rejects a non-1.0 definition', () => {
    expect(issues({ schemaVersion: '2' })[0]?.code).toBe('INVALID_DEFINITION');
  });

  it.each([
    [
      'GRAPH_CYCLE',
      (wf: WorkflowDefinition) => {
        wf.edges.push(edge('template', 'template'));
      },
    ],
    [
      'START_MISSING',
      (wf: WorkflowDefinition) => {
        wf.nodes.shift();
      },
    ],
    [
      'END_MISSING',
      (wf: WorkflowDefinition) => {
        wf.nodes.pop();
      },
    ],
    [
      'EDGE_SOURCE_NOT_FOUND',
      (wf: WorkflowDefinition) => {
        wf.edges.push(edge('missing', 'end'));
      },
    ],
    [
      'EDGE_INVALID_HANDLE',
      (wf: WorkflowDefinition) => {
        wf.edges.push(edge('template', 'end', 'fake'));
      },
    ],
  ] as const)('rejects graph error %s', (code, mutate) => {
    const source = linear('hi');
    mutate(source);
    expect(issues(source)[0]).toMatchObject({
      code: 'INVALID_GRAPH',
      graphIssues: expect.arrayContaining([expect.objectContaining({ code })]),
    });
  });

  it('rejects nonexistent Condition handles', () => {
    const source = branching();
    source.edges.push(edge('check', 'yes', 'maybe'));
    expect(issues(source)[0]?.graphIssues?.map(({ code }) => code)).toContain(
      'EDGE_INVALID_HANDLE',
    );
  });

  it.each(['llm', 'http_request', 'knowledge_retrieval', 'agent', 'future', 'placeholder'])(
    'rejects unsupported executor %s even when detached',
    (kind) => {
      const source = linear();
      source.nodes.push(node('unknown', kind));
      expect(issues(source)).toContainEqual(
        expect.objectContaining({ nodeId: 'unknown', code: 'EXECUTOR_NOT_IMPLEMENTED' }),
      );
    },
  );

  it('rejects invalid Zod configuration with a safe error', () => {
    expect(issues(linear(''))).toMatchObject([{ code: 'INVALID_NODE_CONFIG', nodeId: 'template' }]);
  });

  it.each([
    ['{{start.output.message', 'unclosed_reference'],
    ['{{start.output.constructor}}', 'unsafe_path'],
    ['{{start.output.missing}}', 'field_not_found'],
    ['{{template.output.text}}', 'self_reference'],
  ])('rejects invalid reference %s', (text, reason) => {
    expect(issues(linear(text))).toMatchObject([{ code: 'INVALID_VARIABLE_REFERENCE', reason }]);
  });

  it('rejects a branch-only reference at a conditional join', () => {
    const source = branching(true);
    const end = source.nodes.find(({ id }) => id === 'join')!;
    end.config = { name: 'join', resultTemplate: '{{yes.output.text}}' };
    expect(issues(source)).toMatchObject([
      { code: 'INVALID_VARIABLE_REFERENCE', reason: 'conditional', nodeId: 'join' },
    ]);
  });
});

describe('executeWorkflow', () => {
  it('passes real Start input directly to a legacy End', async () => {
    const result = await executeWorkflow(planFor(linear()), input, options);
    expect(result.status).toBe('succeeded');
    expect(result.outputs).toEqual([{ nodeId: 'end', value: input }]);
    expect(result.nodes[0]).toMatchObject({
      status: 'succeeded',
      input,
      output: { ports: { output: input } },
    });
    expect(result.nodes[1]?.input).toMatchObject({ incoming: [{ value: input }] });
  });

  it('interpolates multiple real values including nested array items, numbers, booleans and null', async () => {
    const plan = planFor(
      linear(
        '{{start.output.nested.lines[0]}}:{{start.output.score}}/{{start.output.enabled}}/{{start.output.nil}}',
      ),
    );
    const result = await executeWorkflow(
      plan,
      { ...input, nested: { lines: ['one'] }, nil: null },
      options,
    );
    expect(result.outputs).toEqual([{ nodeId: 'end', value: { text: 'one:8/true/' } }]);
  });

  it.each([
    { message: 'only' },
    { ...input, score: '8' },
    { ...input, extra: true },
    { ...input, score: NaN },
  ])('fails invalid Start input %j', async (value) => {
    const result = await executeWorkflow(planFor(linear('hi')), value, options);
    expect(result).toMatchObject({
      status: 'failed',
      error: { code: 'INVALID_INPUT', nodeId: 'start' },
    });
    expect(result.nodes.map(({ status }) => status)).toEqual(['failed', 'skipped', 'skipped']);
    expect(result.events.filter(({ type }) => type === 'node.started')).toHaveLength(1);
  });

  it.each([
    ['{{start.output.optional}}', input],
    ['{{start.output.nested.lines[1]}}', { ...input, nested: { lines: ['one'] } }],
  ] as const)('fails cleanly for absent value %s', async (text, value) => {
    const result = await executeWorkflow(planFor(linear(text)), value, options);
    expect(result).toMatchObject({
      status: 'failed',
      error: { code: 'VARIABLE_UNAVAILABLE', nodeId: 'template' },
    });
    expect(result.nodes[0]?.output).toBeDefined();
    expect(result.nodes[2]?.output).toBeUndefined();
  });

  it('rejects object interpolation without leaking the input into events', async () => {
    const result = await executeWorkflow(
      planFor(linear('{{start.output.nested}}')),
      { ...input, nested: { lines: ['fixture-sensitive-text'] } },
      options,
    );
    expect(result.error?.code).toBe('INVALID_OPERANDS');
    expect(JSON.stringify(result.events)).not.toContain('fixture-sensitive-text');
  });

  it.each([
    [8, 'yes', 'no', 'Value: Hello', 'true'],
    [3, 'no', 'yes', 'below threshold', 'false'],
  ] as const)(
    'executes Start → Template → Condition → End with score %i',
    async (score, selected, skipped, value, port) => {
      const result = await executeWorkflow(planFor(branching()), { ...input, score }, options);
      expect(result.status).toBe('succeeded');
      expect(result.outputs).toEqual([{ nodeId: selected, value }]);
      expect(result.nodes.find(({ nodeId }) => nodeId === 'check')?.output).toEqual({
        ports: { [port]: { result: port === 'true' } },
      });
      const inactive = result.nodes.find(({ nodeId }) => nodeId === skipped);
      expect(inactive?.status).toBe('skipped');
      expect(inactive?.output).toBeUndefined();
      expect(result.events.map(({ seq }) => seq)).toEqual(
        result.events.map((_, index) => index + 1),
      );
      expect(result.events.every(({ runId }) => runId === options.runId)).toBe(true);
      expect(result.events.filter(({ type }) => type === 'run.completed')).toHaveLength(1);
    },
  );

  it.each([
    [8, 'yes'],
    [3, 'no'],
  ] as const)('joins once using only the active input at score %i', async (score, branch) => {
    const source = branching(true);
    source.nodes.push(node('detached', 'end'));
    const result = await executeWorkflow(planFor(source), { ...input, score }, options);
    expect(result.outputs).toEqual([{ nodeId: 'join', value: { text: branch } }]);
    expect(result.nodes.find(({ nodeId }) => nodeId === 'detached')?.status).toBe('skipped');
    expect(
      result.events.filter(
        ({ type, payload }) =>
          type === 'node.started' && JSON.stringify(payload) === '{"nodeId":"join"}',
      ),
    ).toHaveLength(1);
  });

  it('waits for both active paths and collects all reached Ends', async () => {
    const source = linear();
    source.nodes.push(
      node('other', 'end'),
      node('a', 'template', { template: 'a' }),
      node('b', 'template', { template: 'b' }),
    );
    source.edges = [
      edge('start', 'a'),
      edge('start', 'b'),
      edge('a', 'end'),
      edge('b', 'end'),
      edge('start', 'other'),
    ];
    const result = await executeWorkflow(planFor(source), input, options);
    expect(result.outputs).toEqual([
      { nodeId: 'end', value: { 'a:output:end': { text: 'a' }, 'b:output:end': { text: 'b' } } },
      { nodeId: 'other', value: input },
    ]);
  });

  it.each([
    ['equals', '{{start.output.enabled}}', 'true'],
    ['not_equals', '{{start.output.score}}', '"8"'],
    ['less_than', '{{start.output.score}}', '10'],
    ['contains', '{{start.output.message}}', 'ell'],
    ['is_empty', 'null', ''],
    ['is_not_empty', 'false', ''],
  ])('evaluates %s without implicit conversion', async (operator, expression, compareValue) => {
    const source = branching();
    source.nodes.find(({ id }) => id === 'check')!.config = {
      name: 'check',
      operator,
      expression,
      compareValue,
    };
    const result = await executeWorkflow(planFor(source), input, options);
    expect(result.outputs[0]?.nodeId).toBe('yes');
  });

  it('fails a numeric comparison with text and stops downstream', async () => {
    const source = branching(true);
    source.nodes.find(({ id }) => id === 'check')!.config = {
      name: 'check',
      operator: 'greater_than',
      expression: '{{start.output.message}}',
      compareValue: '5',
    };
    const failed = await executeWorkflow(planFor(source), input, options);
    expect(failed).toMatchObject({
      status: 'failed',
      error: { code: 'INVALID_OPERANDS', nodeId: 'check' },
    });
    expect(failed.nodes.find(({ nodeId }) => nodeId === 'join')).toMatchObject({
      status: 'skipped',
    });
    expect(failed.events.filter(({ type }) => type === 'run.failed')).toHaveLength(1);
  });

  it('fails when the selected port has no path to an active End', async () => {
    const source = branching();
    source.edges = source.edges.filter(({ sourcePort }) => sourcePort !== 'false');
    const result = await executeWorkflow(planFor(source), { ...input, score: 1 }, options);
    expect(result).toMatchObject({ status: 'failed', error: { code: 'NO_ACTIVE_END' } });
  });

  it('cancels before executing any node', async () => {
    const result = await executeWorkflow(planFor(linear()), input, {
      ...options,
      signal: AbortSignal.abort(),
    });
    expect(result.status).toBe('canceled');
    expect(result.nodes.every(({ status }) => status === 'canceled')).toBe(true);
    expect(result.events.map(({ type }) => type)).toEqual([
      'node.canceled',
      'node.canceled',
      'run.canceled',
    ]);
    expect(result.events.slice(0, -1).map(({ payload }) => payload)).toEqual(
      result.nodes.map(({ nodeId }) => ({ nodeId })),
    );
  });

  it('waits for a node start observer before invoking the executor', async () => {
    const ready = Promise.withResolvers<void>();
    const committed = Promise.withResolvers<void>();
    const plan = planFor(linear());
    const start = plan.nodes[0]!;
    const execute = vi.fn(start.execute);
    const running = executeWorkflow(
      { ...plan, nodes: [{ ...start, execute }, ...plan.nodes.slice(1)] },
      input,
      {
        ...options,
        onNodeEvent(event, record) {
          if (event.type !== 'node.started' || record.nodeId !== start.id) return;
          expect(record.status).toBe('running');
          ready.resolve();
          return committed.promise;
        },
      },
    );
    await ready.promise;
    expect(execute).not.toHaveBeenCalled();
    committed.resolve();
    expect((await running).status).toBe('succeeded');
    expect(execute).toHaveBeenCalledOnce();
  });

  it('propagates observer failures without turning them into a node error', async () => {
    const observed: string[] = [];
    const unavailable = new Error('observer unavailable');
    await expect(
      executeWorkflow(planFor(linear()), input, {
        ...options,
        async onNodeEvent(event) {
          observed.push(event.type);
          if (event.type === 'node.completed') throw unavailable;
        },
      }),
    ).rejects.toBe(unavailable);
    expect(observed).toEqual(['node.started', 'node.completed']);
  });

  it('cancels during execution and retains completed predecessors', async () => {
    const controller = new AbortController();
    const running = executeWorkflow(planFor(linear('value')), input, {
      ...options,
      signal: controller.signal,
    });
    queueMicrotask(() => controller.abort('private reason'));
    const result = await running;
    expect(result.status).toBe('canceled');
    expect(result.nodes.map(({ status }) => status)).toEqual(['succeeded', 'canceled', 'canceled']);
    expect(result.nodes[0]?.output).toBeDefined();
    expect(result.nodes[1]?.output).toBeUndefined();
    expect(result.events.filter(({ type }) => type === 'node.started')).toHaveLength(2);
    expect(result.events.filter(({ type }) => type === 'run.canceled')).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('private reason');
  });

  it('keeps an indeterminate external call error and cancels the unstarted successors', async () => {
    const controller = new AbortController();
    const plan = planFor(linear('value'));
    const [first, active, ...rest] = plan.nodes;
    const result = await executeWorkflow(
      {
        ...plan,
        nodes: [
          first!,
          {
            ...active!,
            execute() {
              controller.abort();
              throw new ExecutionError({
                code: 'LLM_CALL_INDETERMINATE',
                message: 'Result unknown.',
              });
            },
          },
          ...rest,
        ],
      },
      input,
      { ...options, signal: controller.signal },
    );
    expect(result).toMatchObject({ status: 'canceled', error: { code: 'LLM_CALL_INDETERMINATE' } });
    expect(result.nodes.map(({ status }) => status)).toEqual(['succeeded', 'failed', 'canceled']);
    expect(result.events.at(-1)?.type).toBe('run.canceled');
  });

  it('enforces the execution step limit', async () => {
    const source = linear();
    source.settings.maxSteps = 1;
    expect(await executeWorkflow(planFor(source), input, options)).toMatchObject({
      status: 'failed',
      error: { code: 'STEP_LIMIT_EXCEEDED', nodeId: 'end' },
    });
  });

  it('enforces the elapsed timeout at execution boundaries', async () => {
    const now = vi
      .spyOn(performance, 'now')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValue(40_000);
    try {
      const result = await executeWorkflow(planFor(linear()), input, options);
      expect(result).toMatchObject({
        status: 'failed',
        error: { code: 'EXECUTION_TIMEOUT', nodeId: 'start' },
        nodes: [{ status: 'failed' }, { status: 'skipped' }],
      });
    } finally {
      now.mockRestore();
    }
  });

  it('isolates concurrent executions from input, result and draft mutations', async () => {
    const source = branching();
    const plan = planFor(source);
    const mutableInput = { ...input };
    const first = executeWorkflow(plan, mutableInput, options);
    mutableInput.message = 'modified input';
    source.nodes.find(({ id }) => id === 'template')!.config = {
      name: 'template',
      template: 'modified draft',
    };
    source.edges.length = 0;
    const [a, b] = await Promise.all([
      first,
      executeWorkflow(plan, { ...input, message: 'Other' }, { ...options, runId: 'b' }),
    ]);
    expect(a.outputs[0]?.value).toBe('Value: Hello');
    expect(b.outputs[0]?.value).toBe('Value: Other');
    const again = await executeWorkflow(plan, input, options);
    expect(again.nodes).toEqual(a.nodes);
    expect(again.outputs).toEqual(a.outputs);
  });
});

describe('injected LLM execution', () => {
  function modelGraph(prompt = '{{start.output.message}}', maxTokens = 16) {
    return definition(
      [
        node('start', 'start'),
        node('llm', 'llm', { modelProfileId: 'default', prompt, maxTokens }),
        node('end', 'end', { resultTemplate: '{{llm.output.text}}' }),
      ],
      [edge('start', 'llm'), edge('llm', 'end')],
    );
  }
  it('rejects invalid prompt references and token budgets before execution', () => {
    expect(
      compileWorkflow(modelGraph('{{start.output.missing}}'), { enableLlm: true }),
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'INVALID_VARIABLE_REFERENCE', nodeId: 'llm' }],
    });
    expect(compileWorkflow(modelGraph('hello', 4097), { enableLlm: true })).toMatchObject({
      ok: false,
      issues: [{ code: 'LLM_INVALID_PARAMETERS', nodeId: 'llm' }],
    });
  });
  it('fails a missing variable value before calling the injected executor', async () => {
    const executeLlm = vi.fn(async () => ({ ports: { output: { text: 'unexpected' } } }));
    const compiled = compileWorkflow(modelGraph('{{start.output.optional}}'), {
      enableLlm: true,
      executeLlm,
    });
    if (!compiled.ok) throw new Error('Fixture failed to compile.');
    expect(await executeWorkflow(compiled.plan, input, options)).toMatchObject({
      status: 'failed',
      error: { code: 'VARIABLE_UNAVAILABLE', nodeId: 'llm' },
    });
    expect(executeLlm).not.toHaveBeenCalled();
  });
});
