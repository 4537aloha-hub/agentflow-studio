import type { LlmNodeRequest, LlmToolCall, ExecutionIssue } from '@agentflow/workflow-core';

export type ProviderCode = Extract<ExecutionIssue['code'], `LLM_${string}`>;
export class ProviderError extends Error {
  constructor(
    readonly code: ProviderCode,
    readonly uncertain = false,
  ) {
    super(code);
  }
}
export interface LlmResponse {
  text: string;
  toolCalls?: readonly LlmToolCall[];
  model: string | null;
  responseId: string | null;
  requestId: string | null;
  finishReason: string | null;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
}
export interface LlmProvider {
  readonly kind: 'mock' | 'openai-compatible';
  readonly supportsToolCalls: boolean;
  generate(
    request: LlmNodeRequest & { model: string; timeoutMs: number; signal: AbortSignal },
  ): Promise<LlmResponse>;
}

export class MockLlmProvider implements LlmProvider {
  readonly kind = 'mock';
  readonly supportsToolCalls = true;
  constructor(
    private readonly options: {
      text?: string;
      delayMs?: number;
      failure?: ProviderError;
      omitUsage?: boolean;
      responses?: readonly {
        text?: string;
        toolCalls?: readonly LlmToolCall[];
        finishReason?: string | null;
      }[];
    } = {},
  ) {}

  async generate(request: Parameters<LlmProvider['generate']>[0]): Promise<LlmResponse> {
    const { setTimeout: sleep } = await import('node:timers/promises');
    if (request.signal.aborted) throw new ProviderError('LLM_CANCELED_BEFORE_SEND');
    if (this.options.delayMs) {
      try {
        await sleep(Math.min(this.options.delayMs, request.timeoutMs), undefined, {
          signal: request.signal,
        });
      } catch {
        throw new ProviderError('LLM_CALL_INDETERMINATE', true);
      }
      if (this.options.delayMs >= request.timeoutMs) throw new ProviderError('LLM_TIMEOUT', true);
    }
    if (this.options.failure) throw this.options.failure;
    // Derive the script position from the conversation, so a shared mock profile remains
    // deterministic across concurrent runs and Worker retries.
    const responseIndex = request.messages.filter(
      (message) => message.role === 'assistant' && Boolean(message.toolCalls?.length),
    ).length;
    const scripted = this.options.responses?.[responseIndex];
    const text =
      scripted?.text ?? this.options.text ?? `Mock: ${request.messages.at(-1)?.content ?? ''}`;
    const toolCalls = scripted?.toolCalls;
    if (toolCalls?.length && !request.tools?.length)
      throw new ProviderError('LLM_TOOL_CALLING_UNSUPPORTED');
    return {
      text,
      ...(toolCalls ? { toolCalls } : {}),
      model: request.model,
      responseId: null,
      requestId: null,
      finishReason: scripted?.finishReason ?? (toolCalls?.length ? 'tool_calls' : 'stop'),
      usage: this.options.omitUsage
        ? null
        : { promptTokens: 3, completionTokens: 2, totalTokens: 5 },
    };
  }
}
