import { describe, expect, it, vi } from 'vitest';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import type { WorkflowDefinition, WorkflowNodeInstance } from '@agentflow/workflow-schema';
import { compileWorkflow, executeWorkflow } from '../src/index.js';
import type { HttpNodeResponse } from '../src/index.js';

function node(id: string, type: string, config: Record<string, unknown>): WorkflowNodeInstance {
  return { id, type: `core.${type}`, definitionVersion: 1, config };
}

function fixture(overrides: Record<string, unknown> = {}): WorkflowDefinition {
  const definition = createEmptyWorkflowDefinition('http-fixture');
  definition.inputs = {
    type: 'object',
    properties: { message: { type: 'string' }, count: { type: 'number' } },
    required: ['message', 'count'],
    additionalProperties: false,
  };
  definition.nodes = [
    node('start', 'start', { name: 'Start' }),
    node('http', 'http_request', {
      name: 'HTTP',
      method: 'POST',
      url: 'https://api.example.test/v1/{{start.output.message}}',
      queryParams: [{ key: 'count', value: '{{start.output.count}}' }],
      headers: [{ key: 'x-workflow-name', value: '{{start.output.message}}' }],
      bodyType: 'json',
      body: '{"message":"{{start.output.message}}","count":"{{start.output.count}}"}',
      responseBodyPath: '/data',
      ...overrides,
    }),
    node('end', 'end', { name: 'End', resultTemplate: '{{http.output.body.count}}' }),
  ];
  definition.edges = [
    {
      id: 'start-http',
      source: 'start',
      sourcePort: 'output',
      target: 'http',
      targetPort: 'input',
    },
    { id: 'http-end', source: 'http', sourcePort: 'output', target: 'end', targetPort: 'input' },
  ];
  return definition;
}

const response: HttpNodeResponse = {
  statusCode: 201,
  headers: { 'content-type': 'application/json' },
  body: { data: { count: 8, accepted: true } },
  text: '{"data":{"count":8,"accepted":true}}',
  durationMs: 12,
};

describe('HTTP Request workflow executor adapter', () => {
  it('resolves URL, query, headers and typed JSON body through the existing variable engine', async () => {
    const executeHttp = vi.fn(async () => response);
    const compiled = compileWorkflow(fixture(), { enableHttp: true, executeHttp });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
    expect(compiled.ok).toBe(true);
    const result = await executeWorkflow(
      compiled.plan,
      { message: 'item-42', count: 8 },
      { runId: 'http-run', snapshotId: 'http-snapshot' },
    );
    expect(result.status).toBe('succeeded');
    expect(executeHttp).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api.example.test/v1/item-42',
        queryParams: [{ key: 'count', value: '8' }],
        headers: [{ key: 'x-workflow-name', value: 'item-42' }],
        body: { message: 'item-42', count: 8 },
      }),
      expect.objectContaining({ nodeId: 'http' }),
    );
    expect(result.outputs).toEqual([
      {
        nodeId: 'http',
        value: {
          statusCode: 201,
          ok: true,
          headers: { 'content-type': 'application/json' },
          body: { count: 8, accepted: true },
          text: response.text,
          durationMs: 12,
        },
      },
      { nodeId: 'end', value: 8 },
    ]);
    expect(result.nodes.find(({ nodeId }) => nodeId === 'http')?.output?.ports.output).toEqual({
      statusCode: 201,
      ok: true,
      headers: { 'content-type': 'application/json' },
      body: { count: 8, accepted: true },
      text: response.text,
      durationMs: 12,
    });
  });

  it('rejects variable-controlled URL authorities and invalid JSON before invoking transport', () => {
    const compiled = compileWorkflow(
      fixture({ url: 'https://{{start.output.message}}.example.test/path' }),
      { enableHttp: true, executeHttp: vi.fn() },
    );
    expect(compiled).toMatchObject({
      ok: false,
      issues: [{ code: 'INVALID_NODE_CONFIG', nodeId: 'http' }],
    });

    const invalidJson = compileWorkflow(fixture({ body: '{not-json}' }), {
      enableHttp: true,
      executeHttp: vi.fn(),
    });
    expect(invalidJson).toMatchObject({
      ok: false,
      issues: [{ code: 'INVALID_NODE_CONFIG', nodeId: 'http' }],
    });
  });

  it('maps non-2xx responses to a structured node failure by default', async () => {
    const executeHttp = vi.fn(async () => ({ ...response, statusCode: 503 }));
    const compiled = compileWorkflow(fixture(), { enableHttp: true, executeHttp });
    if (!compiled.ok) throw new Error('Expected a valid HTTP fixture.');
    const result = await executeWorkflow(
      compiled.plan,
      { message: 'item-42', count: 8 },
      { runId: 'http-failure', snapshotId: 'http-snapshot' },
    );
    expect(result).toMatchObject({
      status: 'failed',
      error: { code: 'HTTP_NON_SUCCESS_STATUS', nodeId: 'http' },
    });
  });

  it('requires HTTP to be explicitly enabled and keeps the workflow core IO-agnostic', async () => {
    const disabled = compileWorkflow(fixture());
    expect(disabled).toMatchObject({
      ok: false,
      issues: [{ code: 'EXECUTOR_NOT_IMPLEMENTED', nodeId: 'http' }],
    });
    const enabled = compileWorkflow(fixture(), { enableHttp: true });
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    const result = await executeWorkflow(
      enabled.plan,
      { message: 'item-42', count: 8 },
      { runId: 'http-unconfigured', snapshotId: 'http-snapshot' },
    );
    expect(result.error?.code).toBe('HTTP_PROVIDER_NOT_CONFIGURED');
  });

  it('still fails with NO_ACTIVE_END when HTTP succeeds but no End node is reached', async () => {
    const definition = fixture();
    definition.nodes.push(
      node('cond', 'condition', {
        name: 'Check',
        expression: '{{http.output.statusCode}}',
        operator: 'equals',
        compareValue: '999',
      }),
    );
    definition.edges = [
      {
        id: 'start-http',
        source: 'start',
        sourcePort: 'output',
        target: 'http',
        targetPort: 'input',
      },
      {
        id: 'http-cond',
        source: 'http',
        sourcePort: 'output',
        target: 'cond',
        targetPort: 'input',
      },
      {
        id: 'cond-end',
        source: 'cond',
        sourcePort: 'true',
        target: 'end',
        targetPort: 'input',
      },
    ];
    const executeHttp = vi.fn(async () => response);
    const compiled = compileWorkflow(definition, { enableHttp: true, executeHttp });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
    const result = await executeWorkflow(
      compiled.plan,
      { message: 'item-42', count: 8 },
      { runId: 'http-no-end', snapshotId: 'http-snapshot' },
    );
    expect(result).toMatchObject({
      status: 'failed',
      error: { code: 'NO_ACTIVE_END' },
    });
  });
});
