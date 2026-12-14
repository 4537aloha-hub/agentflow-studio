import { describe, expect, it } from 'vitest';
import { ExecutionError, ExecutionPaused } from '@agentflow/workflow-core';
import type {
  AgentNodeRequest,
  LlmNodeRequest,
  NodeExecutionContext,
} from '@agentflow/workflow-core';
import type { JsonValue } from '@agentflow/shared-types';
import type { LlmResponse } from '../src/llm/provider.js';
import { createAgentExecutor } from '../src/agent/executor.js';
import { createAgentToolRegistry } from '../src/agent/tool-registry.js';
import type { createAgentStepLedger } from '../src/agent/step-ledger.js';
import type { AgentExecutionControl } from '../src/agent/executor.js';

function setup(options: {
  model: (
    request: LlmNodeRequest,
    callId: string,
    context: NodeExecutionContext,
  ) => Promise<LlmResponse>;
  http?: () => Promise<JsonValue>;
  abortAfterTool?: AbortController;
  approvalPolicy?: 'allow' | 'require_approval' | 'deny';
  control?: AgentExecutionControl;
}) {
  const calls: string[] = [];
  const requests: LlmNodeRequest[] = [];
  const modelCallIds: string[] = [];
  const trace: Array<{ input: unknown; outcome?: unknown }> = [];
  const registry = createAgentToolRegistry(
    async (request, _context, callId) => {
      calls.push(`${request.method}:${callId}`);
      const result = options.http
        ? await options.http()
        : {
            statusCode: 200,
            ok: true,
            body: { message: 'fixture-value' },
            text: '{"message":"fixture-value"}',
          };
      return {
        statusCode: 200,
        headers: {},
        body: result,
        text: JSON.stringify(result),
        durationMs: 4,
      };
    },
    {
      ...(options.approvalPolicy ? { httpGetApprovalPolicy: options.approvalPolicy } : {}),
    },
  );
  const ledger = {
    async begin(input: unknown) {
      trace.push({ input });
      return { id: `step-${trace.length}`, status: 'running' as const, attempt: 1 };
    },
    async finish(_handle: unknown, _step: unknown, _context: unknown, outcome: unknown) {
      const last = trace.at(-1);
      if (last) last.outcome = outcome;
      if (options.abortAfterTool && (last?.input as { kind?: string })?.kind === 'tool')
        options.abortAfterTool.abort();
    },
  } as unknown as ReturnType<typeof createAgentStepLedger>;
  const execute = createAgentExecutor(
    registry,
    async (request, context, callId) => {
      requests.push(request);
      modelCallIds.push(callId);
      return options.model(request, callId, context);
    },
    ledger,
    options.control,
  );
  const context: NodeExecutionContext = {
    runId: '00000000-0000-4000-8000-000000000001',
    workflowId: 'workflow-1',
    snapshotId: 'snapshot-1',
    nodeId: 'agent-1',
    signal: options.abortAfterTool?.signal ?? new AbortController().signal,
    workflowInput: { task: 'calculate and read fixture' },
    remainingMs: 5_000,
    incoming: [],
    resolve: () => null,
  };
  return { execute, context, calls, requests, modelCallIds, trace };
}

function request(overrides: Partial<AgentNodeRequest> = {}): AgentNodeRequest {
  return {
    modelProfileId: 'default',
    instructions: 'Use only the approved tools.',
    prompt: 'Calculate 128 + 256.',
    toolIds: ['calculator'],
    temperature: 0.7,
    maxTokens: 256,
    maxSteps: 6,
    maxToolCalls: 4,
    timeoutMs: 4_000,
    tokenBudget: 1024,
    ...overrides,
  };
}

function response(value: Partial<LlmResponse> & Pick<LlmResponse, 'text'>): LlmResponse {
  return {
    text: value.text,
    ...(value.toolCalls ? { toolCalls: value.toolCalls } : {}),
    model: 'mock-model',
    responseId: null,
    requestId: null,
    finishReason: value.finishReason ?? 'stop',
    usage:
      value.usage === undefined
        ? { promptTokens: 3, completionTokens: 2, totalTokens: 5 }
        : value.usage,
  };
}

describe('Agent executor', () => {
  it('returns a direct final answer and supports one Calculator call', async () => {
    const direct = setup({ model: async () => response({ text: 'No tool is needed.' }) });
    const directOutput = await direct.execute(request(), direct.context);
    expect(directOutput.ports.output).toEqual({ result: 'No tool is needed.' });
    expect(direct.trace).toHaveLength(1);

    const scripted = [
      response({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            toolCallId: 'calc-one',
            toolName: 'calculator',
            argumentsJson: '{"operation":"multiply","a":12,"b":8}',
          },
        ],
      }),
      response({ text: '12 times 8 is 96.' }),
    ];
    const single = setup({ model: async () => scripted.shift()! });
    const singleOutput = await single.execute(request(), single.context);
    expect(singleOutput.ports.output).toEqual({ result: '12 times 8 is 96.' });
    expect(single.requests[1]?.messages).toContainEqual(
      expect.objectContaining({ role: 'tool', content: '{"value":96}' }),
    );
  });

  it('runs Calculator then the real registered HTTP executor, feeds both results back, and returns a final answer', async () => {
    const script = [
      response({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            toolCallId: 'calc-1',
            toolName: 'calculator',
            argumentsJson: '{"operation":"add","a":128,"b":256}',
          },
        ],
      }),
      response({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            toolCallId: 'http-1',
            toolName: 'http_get',
            argumentsJson: '{"url":"https://approved.example/echo"}',
          },
        ],
      }),
      response({ text: '128 + 256 = 384; fixture message received.' }),
    ];
    const setupResult = setup({
      model: async (modelRequest, callId) => {
        expect(modelRequest.tools?.length).toBe(2);
        if (callId === 'agent-model-2') {
          expect(modelRequest.messages).toContainEqual(
            expect.objectContaining({ role: 'tool', content: '{"value":384}' }),
          );
        }
        if (callId === 'agent-model-4') {
          expect(
            modelRequest.messages.some(
              (message) => message.role === 'tool' && message.content.includes('fixture-value'),
            ),
          ).toBe(true);
        }
        return script.shift()!;
      },
    });

    const output = await setupResult.execute(
      request({ toolIds: ['calculator', 'http_get'] }),
      setupResult.context,
    );

    expect(output.ports.output).toEqual({ result: '128 + 256 = 384; fixture message received.' });
    expect(setupResult.calls).toEqual(['GET:agent-tool-2-0']);
    expect(setupResult.trace.map(({ input }) => (input as { kind: string }).kind)).toEqual([
      'model',
      'tool',
      'model',
      'tool',
      'model',
    ]);
    expect(
      setupResult.trace.every(
        ({ outcome }) => (outcome as { status: string }).status === 'succeeded',
      ),
    ).toBe(true);
  });

  it('pauses before a protected tool and resumes from the saved checkpoint without replaying completed model calls or tools', async () => {
    const script = [
      response({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            toolCallId: 'calc-before-approval',
            toolName: 'calculator',
            argumentsJson: '{"operation":"add","a":128,"b":256}',
          },
        ],
      }),
      response({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            toolCallId: 'http-needs-approval',
            toolName: 'http_get',
            argumentsJson: '{"url":"https://approved.example/echo"}',
          },
        ],
      }),
    ];
    let approval: Parameters<NonNullable<AgentExecutionControl['requestApproval']>>[0] | undefined;
    const first = setup({
      model: async () => script.shift()!,
      approvalPolicy: 'require_approval',
      control: {
        requestApproval: async (input) => {
          approval = input;
          throw new ExecutionPaused();
        },
      },
    });

    await expect(
      first.execute(request({ toolIds: ['calculator', 'http_get'] }), first.context),
    ).rejects.toBeInstanceOf(ExecutionPaused);
    expect(first.modelCallIds).toEqual(['agent-model-0', 'agent-model-2']);
    expect(first.calls).toEqual([]);
    expect(approval).toMatchObject({
      logicalCallId: 'agent-tool-2-0',
      toolCallId: 'http-needs-approval',
      checkpoint: { stepIndex: 3, toolCallCount: 1, modelCallIndex: 2, nextToolIndex: 0 },
    });
    expect(approval?.checkpoint.messages).toContainEqual(
      expect.objectContaining({ role: 'tool', content: '{"value":384}' }),
    );

    const resumed = setup({
      model: async (modelRequest, callId) => {
        expect(callId).toBe('agent-model-4');
        expect(modelRequest.messages).toContainEqual(
          expect.objectContaining({ role: 'tool', content: '{"value":384}' }),
        );
        expect(
          modelRequest.messages.some(
            (message) => message.role === 'tool' && message.content.includes('fixture-value'),
          ),
        ).toBe(true);
        return response({ text: 'Approved HTTP result; Calculator remains 384.' });
      },
      approvalPolicy: 'require_approval',
      control: {
        resume: {
          checkpointId: 'checkpoint-1',
          nodeId: 'agent-1',
          logicalCallId: approval!.logicalCallId,
          toolCallId: approval!.toolCallId,
          state: approval!.checkpoint,
        },
      },
    });
    const result = await resumed.execute(
      request({ toolIds: ['calculator', 'http_get'] }),
      resumed.context,
    );
    expect(result.ports.output).toEqual({
      result: 'Approved HTTP result; Calculator remains 384.',
    });
    expect(resumed.modelCallIds).toEqual(['agent-model-4']);
    expect(resumed.calls).toEqual(['GET:agent-tool-2-0']);
  });

  it('rejects unknown tools, invalid arguments and a tool call beyond the configured budget', async () => {
    const cases = [
      {
        toolName: 'not-registered',
        argumentsJson: '{}',
        code: 'AGENT_TOOL_NOT_ALLOWED',
      },
      {
        toolName: 'calculator',
        argumentsJson: '{"operation":"divide","a":10,"b":0}',
        code: 'AGENT_TOOL_INVALID_ARGUMENTS',
      },
    ] as const;
    for (const scenario of cases) {
      const { execute, context } = setup({
        model: async () =>
          response({
            text: '',
            toolCalls: [
              {
                toolCallId: 'tool-1',
                toolName: scenario.toolName,
                argumentsJson: scenario.argumentsJson,
              },
            ],
          }),
      });
      await expect(execute(request(), context)).rejects.toMatchObject({
        issue: { code: scenario.code },
      });
    }
    const budget = setup({
      model: async () =>
        response({
          text: '',
          toolCalls: [
            {
              toolCallId: 'tool-1',
              toolName: 'calculator',
              argumentsJson: '{"operation":"add","a":1,"b":2}',
            },
          ],
        }),
    });
    await expect(
      budget.execute(request({ maxToolCalls: 0 }), budget.context),
    ).rejects.toMatchObject({ issue: { code: 'AGENT_MAX_TOOL_CALLS_EXCEEDED' } });

    const invalidJson = setup({
      model: async () =>
        response({
          text: '',
          toolCalls: [{ toolCallId: 'bad-json', toolName: 'calculator', argumentsJson: '{' }],
        }),
    });
    await expect(invalidJson.execute(request(), invalidJson.context)).rejects.toMatchObject({
      issue: { code: 'AGENT_TOOL_INVALID_ARGUMENTS' },
    });

    const duplicateIds = setup({
      model: async () =>
        response({
          text: '',
          toolCalls: [
            {
              toolCallId: 'duplicate',
              toolName: 'calculator',
              argumentsJson: '{"operation":"add","a":1,"b":2}',
            },
            {
              toolCallId: 'duplicate',
              toolName: 'calculator',
              argumentsJson: '{"operation":"add","a":3,"b":4}',
            },
          ],
        }),
    });
    await expect(duplicateIds.execute(request(), duplicateIds.context)).rejects.toMatchObject({
      issue: { code: 'AGENT_INVALID_RESPONSE' },
    });
  });

  it('enforces max steps and stops a queued tool after cancellation', async () => {
    const overSteps = setup({
      model: async () =>
        response({
          text: '',
          toolCalls: [
            {
              toolCallId: 'tool-1',
              toolName: 'calculator',
              argumentsJson: '{"operation":"add","a":1,"b":2}',
            },
          ],
        }),
    });
    await expect(
      overSteps.execute(request({ maxSteps: 1 }), overSteps.context),
    ).rejects.toMatchObject({ issue: { code: 'AGENT_MAX_STEPS_EXCEEDED' } });

    const abort = new AbortController();
    const canceled = setup({
      abortAfterTool: abort,
      model: async () =>
        response({
          text: '',
          toolCalls: [
            {
              toolCallId: 'calc-1',
              toolName: 'calculator',
              argumentsJson: '{"operation":"add","a":1,"b":2}',
            },
            {
              toolCallId: 'http-1',
              toolName: 'http_get',
              argumentsJson: '{"url":"https://approved.example/echo"}',
            },
          ],
        }),
    });
    await expect(
      canceled.execute(request({ toolIds: ['calculator', 'http_get'] }), canceled.context),
    ).rejects.toBeInstanceOf(ExecutionError);
    expect(canceled.calls).toHaveLength(0);
  });

  it('does not fabricate usage and refuses another model round when usage is unknown', async () => {
    const script = [
      response({
        text: '',
        toolCalls: [
          {
            toolCallId: 'calc-1',
            toolName: 'calculator',
            argumentsJson: '{"operation":"add","a":1,"b":2}',
          },
        ],
        usage: null,
      }),
    ];
    const setupResult = setup({ model: async () => script.shift()! });
    await expect(setupResult.execute(request(), setupResult.context)).rejects.toMatchObject({
      issue: { code: 'AGENT_TOKEN_BUDGET_UNKNOWN' },
    });
  });

  it('enforces the reported token budget and stops after the Agent deadline', async () => {
    const overBudget = setup({
      model: async () =>
        response({
          text: 'This output exceeds the configured budget.',
          usage: { promptTokens: 8, completionTokens: 8, totalTokens: 16 },
        }),
    });
    await expect(
      overBudget.execute(request({ tokenBudget: 10 }), overBudget.context),
    ).rejects.toMatchObject({ issue: { code: 'AGENT_TOKEN_BUDGET_EXCEEDED' } });

    const timedOut = setup({
      model: async (_modelRequest, _callId, context) => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (context.signal.aborted)
          throw new ExecutionError({
            code: 'LLM_TIMEOUT',
            nodeId: context.nodeId,
            message: 'Model request timed out.',
          });
        return response({ text: 'late answer' });
      },
    });
    await expect(
      timedOut.execute(request({ timeoutMs: 100 }), timedOut.context),
    ).rejects.toMatchObject({ issue: { code: 'LLM_TIMEOUT' } });
    expect(timedOut.trace[0]?.outcome).toMatchObject({ status: 'failed' });
  });
});
