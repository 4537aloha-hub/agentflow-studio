import { randomUUID } from 'node:crypto';
import { redactRunData } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';

export interface McpRpcOptions {
  endpointUrl: string;
  authHeaderName?: string;
  authSecret?: string | null;
  timeoutMs: number;
  maxOutputBytes: number;
}

export interface DiscoveredMcpTool {
  name: string;
  description: string | null;
  inputSchema: unknown;
  annotations?: Record<string, unknown>;
}

export class McpClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'McpClientError';
  }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new McpClientError(
        'MCP_OUTPUT_TOO_LARGE',
        `MCP Server 响应超过输出上限（${maxBytes} B）。`,
      );
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new McpClientError(
          'MCP_OUTPUT_TOO_LARGE',
          `MCP Server 响应超过输出上限（${maxBytes} B）。`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

async function rpcCall(
  method: string,
  params: Record<string, unknown>,
  options: McpRpcOptions,
): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (options.authSecret) {
    const headerName = options.authHeaderName?.trim() || 'Authorization';
    headers[headerName] =
      headerName.toLowerCase() === 'authorization' && !/^Bearer\s+/i.test(options.authSecret)
        ? `Bearer ${options.authSecret}`
        : options.authSecret;
  }

  let response: Response;
  try {
    response = await fetch(options.endpointUrl, {
      method: 'POST',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: randomUUID(),
        method,
        params,
      }),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new McpClientError('MCP_TIMEOUT', `调用 MCP Server 超时（${options.timeoutMs} ms）。`);
    }
    throw new McpClientError('MCP_NETWORK_ERROR', '无法连接到 MCP Server 端点。');
  }

  if (response.status >= 300 && response.status < 400) {
    throw new McpClientError('MCP_REDIRECT_BLOCKED', '服务端禁止 MCP 连接跟随 HTTP 重定向。');
  }
  if (response.status === 401 || response.status === 403) {
    throw new McpClientError(
      'MCP_AUTH_FAILED',
      `MCP Server 拒绝访问或凭据无效（HTTP ${response.status}）。`,
    );
  }
  if (!response.ok) {
    throw new McpClientError(
      'MCP_REMOTE_ERROR',
      `MCP Server 返回异常状态码（HTTP ${response.status}）。`,
    );
  }

  const rawText = await readBoundedText(response, options.maxOutputBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    throw new McpClientError('MCP_INVALID_RESPONSE', 'MCP Server 返回了非 JSON 响应。');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new McpClientError('MCP_INVALID_RESPONSE', 'MCP Server 返回的 JSON-RPC 载荷无效。');
  }
  const envelope = parsed as Record<string, unknown>;
  if (envelope.error && typeof envelope.error === 'object') {
    const rpcErr = envelope.error as Record<string, unknown>;
    const rawMsg = typeof rpcErr.message === 'string' ? rpcErr.message : 'MCP Server 执行报错。';
    const safeMsg = String(redactRunData(rawMsg, options.authSecret ?? undefined));
    throw new McpClientError('MCP_RPC_ERROR', safeMsg.slice(0, 300));
  }
  return envelope.result;
}

export async function mcpDiscoverTools(options: McpRpcOptions): Promise<DiscoveredMcpTool[]> {
  await rpcCall(
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'agentflow-studio', version: '0.1.0' },
    },
    options,
  );
  const result = await rpcCall('tools/list', {}, options);
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new McpClientError('MCP_INVALID_RESPONSE', 'MCP Server 未返回有效的 tools/list 结构。');
  }
  const rawTools = (result as Record<string, unknown>).tools;
  if (!Array.isArray(rawTools)) {
    throw new McpClientError('MCP_INVALID_RESPONSE', 'MCP Server 返回的工具清单不是数组。');
  }

  const tools: DiscoveredMcpTool[] = [];
  for (const entry of rawTools) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.name !== 'string' || !item.name.trim()) continue;
    const annotations =
      item.annotations && typeof item.annotations === 'object' && !Array.isArray(item.annotations)
        ? (item.annotations as Record<string, unknown>)
        : undefined;
    tools.push({
      name: item.name.trim().slice(0, 160),
      description:
        typeof item.description === 'string' ? item.description.trim().slice(0, 1000) : null,
      inputSchema: item.inputSchema,
      ...(annotations ? { annotations } : {}),
    });
  }
  return tools;
}

export async function mcpInvokeTool(
  toolName: string,
  args: JsonValue,
  options: McpRpcOptions,
): Promise<{ isError: boolean; output: JsonValue }> {
  const result = await rpcCall(
    'tools/call',
    {
      name: toolName,
      arguments: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
    },
    options,
  );
  const sanitized = redactRunData((result ?? null) as JsonValue, options.authSecret ?? undefined);
  const isError = Boolean(
    result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    (result as Record<string, unknown>).isError === true,
  );
  return { isError, output: sanitized };
}
