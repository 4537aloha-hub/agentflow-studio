import { AGENT_TOOL_DEFINITIONS } from '@agentflow/node-contracts';
import type { JsonValue } from '@agentflow/shared-types';
import type {
  HttpNodeRequest,
  HttpNodeResponse,
  LlmToolDefinition,
  NodeExecutionContext,
} from '@agentflow/workflow-core';
import { z } from 'zod';

export type AgentToolErrorCode =
  | 'AGENT_TOOL_NOT_ALLOWED'
  | 'AGENT_TOOL_INVALID_ARGUMENTS'
  | 'AGENT_TOOL_INVALID_OUTPUT'
  | 'AGENT_TOOL_TIMEOUT'
  | 'AGENT_TOOL_OUTPUT_TOO_LARGE'
  | 'HTTP_CALL_INDETERMINATE'
  | 'HTTP_URL_NOT_ALLOWED'
  | 'HTTP_SSRF_BLOCKED'
  | 'HTTP_DNS_VALIDATION_FAILED'
  | 'HTTP_REDIRECT_BLOCKED'
  | 'HTTP_TIMEOUT'
  | 'HTTP_RESPONSE_TOO_LARGE'
  | 'HTTP_INVALID_RESPONSE'
  | 'HTTP_NETWORK_ERROR'
  | 'HTTP_REQUEST_MISMATCH';

export type AgentToolApprovalPolicy = 'allow' | 'require_approval' | 'deny';

export class AgentToolError extends Error {
  constructor(
    readonly code: AgentToolErrorCode,
    readonly indeterminate = false,
  ) {
    super(code);
    this.name = 'AgentToolError';
  }
}

export interface AgentTool {
  readonly id: string;
  readonly definition: LlmToolDefinition;
  readonly inputSchema: z.ZodType;
  readonly outputSchema: z.ZodType;
  readonly riskCategory: 'deterministic' | 'external-read';
  readonly approvalPolicy: AgentToolApprovalPolicy;
  readonly execute: (
    input: JsonValue,
    context: NodeExecutionContext,
    logicalCallId: string,
  ) => Promise<JsonValue>;
}

export type AgentHttpExecutor = (
  request: HttpNodeRequest,
  context: NodeExecutionContext,
  callId?: string,
) => Promise<HttpNodeResponse>;

const calculatorInput = z
  .object({
    operation: z.enum(['add', 'subtract', 'multiply', 'divide']),
    a: z.number().finite(),
    b: z.number().finite(),
  })
  .strict();
const calculatorOutput = z.object({ value: z.number().finite() }).strict();
const httpGetInput = z.object({ url: z.string().min(1).max(2_048) }).strict();
const httpGetOutput = z
  .object({
    statusCode: z.number().int().min(100).max(599),
    ok: z.boolean(),
    body: z.unknown(),
    text: z.string().max(16_000),
  })
  .strict();

function calculate(input: z.infer<typeof calculatorInput>): JsonValue {
  if (input.operation === 'divide' && input.b === 0)
    throw new AgentToolError('AGENT_TOOL_INVALID_ARGUMENTS');
  const value =
    input.operation === 'add'
      ? input.a + input.b
      : input.operation === 'subtract'
        ? input.a - input.b
        : input.operation === 'multiply'
          ? input.a * input.b
          : input.a / input.b;
  if (!Number.isFinite(value)) throw new AgentToolError('AGENT_TOOL_INVALID_ARGUMENTS');
  return { value };
}

export function createAgentToolRegistry(
  executeHttp: AgentHttpExecutor,
  options: { httpGetApprovalPolicy?: AgentToolApprovalPolicy } = {},
) {
  const httpGetApprovalPolicy = options.httpGetApprovalPolicy ?? 'allow';
  if (!['allow', 'require_approval', 'deny'].includes(httpGetApprovalPolicy))
    throw new Error('Agent HTTP GET approval policy is invalid.');
  const tools: AgentTool[] = [
    {
      id: 'calculator',
      definition: {
        name: AGENT_TOOL_DEFINITIONS[0].name,
        description: AGENT_TOOL_DEFINITIONS[0].description,
        inputSchema: AGENT_TOOL_DEFINITIONS[0].inputSchema,
      },
      inputSchema: calculatorInput,
      outputSchema: calculatorOutput,
      riskCategory: 'deterministic',
      approvalPolicy: 'allow',
      async execute(value) {
        const parsed = calculatorInput.safeParse(value);
        if (!parsed.success) throw new AgentToolError('AGENT_TOOL_INVALID_ARGUMENTS');
        return calculate(parsed.data);
      },
    },
    {
      id: 'http_get',
      definition: {
        name: AGENT_TOOL_DEFINITIONS[1].name,
        description: AGENT_TOOL_DEFINITIONS[1].description,
        inputSchema: AGENT_TOOL_DEFINITIONS[1].inputSchema,
      },
      inputSchema: httpGetInput,
      outputSchema: httpGetOutput,
      riskCategory: 'external-read',
      approvalPolicy: httpGetApprovalPolicy,
      async execute(value, context, logicalCallId) {
        const parsed = httpGetInput.safeParse(value);
        if (!parsed.success) throw new AgentToolError('AGENT_TOOL_INVALID_ARGUMENTS');
        const timeoutMs = Math.min(8_000, context.remainingMs);
        if (timeoutMs < 100) throw new AgentToolError('AGENT_TOOL_TIMEOUT');
        try {
          const response = await executeHttp(
            {
              method: 'GET',
              url: parsed.data.url,
              queryParams: [],
              headers: [],
              bodyType: 'none',
              contentType: 'application/json',
              timeoutMs,
              maxResponseBytes: 16_384,
              responseBodyPath: '',
              failOnNon2xx: false,
              maxAttempts: 1,
            },
            context,
            logicalCallId,
          );
          return {
            statusCode: response.statusCode,
            ok: response.statusCode >= 200 && response.statusCode < 300,
            body: response.body,
            text: response.text.slice(0, 16_000),
          };
        } catch (error) {
          if (error instanceof Error && error.name === 'ExecutionError' && 'issue' in error) {
            const code = (error as Error & { issue?: { code?: string } }).issue?.code;
            if (code && code.startsWith('HTTP_'))
              throw new AgentToolError(
                code as AgentToolErrorCode,
                code === 'HTTP_CALL_INDETERMINATE',
              );
          }
          throw error;
        }
      },
    },
  ];
  const byId = new Map<string, AgentTool>();
  const byName = new Map<string, AgentTool>();
  for (const tool of tools) {
    if (byId.has(tool.id) || byName.has(tool.definition.name))
      throw new Error('Agent tool registry contains a duplicate name.');
    byId.set(tool.id, tool);
    byName.set(tool.definition.name, tool);
  }
  return Object.freeze({
    byId(id: string) {
      return byId.get(id);
    },
    byName(name: string) {
      return byName.get(name);
    },
    resolve(ids: readonly string[]) {
      if (new Set(ids).size !== ids.length) throw new AgentToolError('AGENT_TOOL_NOT_ALLOWED');
      const selected = ids.map((id) => byId.get(id));
      if (selected.some((tool) => !tool)) throw new AgentToolError('AGENT_TOOL_NOT_ALLOWED');
      return selected as AgentTool[];
    },
  });
}
