import { isIP } from 'node:net';
import type {
  BuiltinToolDescriptor,
  JsonSchema,
  JsonValue,
  McpToolRiskLevel,
} from '@agentflow/shared-types';

export const BUILTIN_CONTROLLED_TOOLS: readonly BuiltinToolDescriptor[] = [
  {
    name: 'calculator',
    title: '受控计算器',
    description: 'Agent 节点内置纯数学计算工具（加/减/乘/除），无外部网络或状态副作用。',
    riskLevel: 'low',
    requireApproval: false,
    inputSchema: {
      type: 'object',
      required: ['operation', 'a', 'b'],
      properties: {
        operation: { type: 'string' },
        a: { type: 'number' },
        b: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'http_get',
    title: '受控 HTTP GET',
    description:
      '通过 SafeHttpClient（DNS Pinning / SSRF 防护 / 白名单）发起外部只读请求，支持 4C 人工审批拦截。',
    riskLevel: 'high',
    requireApproval: true,
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
];

export function parseMcpAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.MCP_ALLOWED_ORIGINS?.trim();
  if (!raw) return [];
  const origins: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        origins.push(url.origin);
      }
    } catch {
      // Ignore malformed origin entries safely.
    }
  }
  return [...new Set(origins)];
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    const [a, b] = lower.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVersion === 6) {
    return (
      lower === '::' ||
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80')
    );
  }
  return false;
}

export function validateMcpEndpointUrl(
  rawUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; normalizedUrl: string } | { ok: false; code: string; message: string } {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: 'MCP_ENDPOINT_INVALID',
      message: 'MCP Server Endpoint URL 格式无效。',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'MCP_ENDPOINT_INVALID',
      message: 'MCP Server Endpoint 不得在 URL 中内嵌凭据。',
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      code: 'MCP_ENDPOINT_INVALID',
      message: '仅支持 HTTP(S) 协议的 MCP Server Endpoint。',
    };
  }

  const allowedOrigins = parseMcpAllowedOrigins(env);
  if (allowedOrigins.length > 0) {
    if (!allowedOrigins.includes(parsed.origin)) {
      return {
        ok: false,
        code: 'MCP_ORIGIN_NOT_ALLOWED',
        message: `目标 Origin（${parsed.origin}）不在服务端 MCP_ALLOWED_ORIGINS 白名单中，已拒绝连接。`,
      };
    }
    return { ok: true, normalizedUrl: parsed.toString() };
  }

  // Without explicit allowlist, enforce strict public-HTTPS-only policy (no SSRF / no loopback).
  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'MCP_ORIGIN_NOT_ALLOWED',
      message: '未配置 MCP_ALLOWED_ORIGINS 白名单时，仅允许公网 HTTPS 地址。',
    };
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return {
      ok: false,
      code: 'MCP_ORIGIN_NOT_ALLOWED',
      message: '禁止连接未经白名单授权的本机回环或私网 MCP Server（SSRF 防护）。',
    };
  }
  return { ok: true, normalizedUrl: parsed.toString() };
}

const HIGH_RISK_PATTERN =
  /(?:delete|remove|drop|destroy|refund|transfer|pay|charge|revoke|exec|shell|write|update|mutate|grant|disable)/i;
const MEDIUM_RISK_PATTERN = /(?:create|post|send|notify|sync|trigger|submit|publish)/i;

export function inferMcpToolRisk(
  toolName: string,
  description: string | null | undefined,
  annotations?: Record<string, unknown>,
): { riskLevel: McpToolRiskLevel; requireApproval: boolean } {
  if (annotations?.destructiveHint === true) {
    return { riskLevel: 'high', requireApproval: true };
  }
  const combined = `${toolName} ${description ?? ''}`;
  if (HIGH_RISK_PATTERN.test(combined)) {
    return { riskLevel: 'high', requireApproval: true };
  }
  if (annotations?.readOnlyHint === true) {
    return { riskLevel: 'low', requireApproval: false };
  }
  if (MEDIUM_RISK_PATTERN.test(combined)) {
    return { riskLevel: 'medium', requireApproval: false };
  }
  return { riskLevel: 'low', requireApproval: false };
}

export function normalizeMcpInputSchema(raw: unknown): JsonSchema {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { type: 'object', properties: {}, additionalProperties: true };
  }
  const obj = raw as Record<string, unknown>;
  const properties: Record<string, JsonSchema> = {};
  if (obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)) {
    for (const [key, val] of Object.entries(obj.properties as Record<string, unknown>)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        const prop = val as Record<string, unknown>;
        const propType = prop.type;
        if (
          propType === 'string' ||
          propType === 'number' ||
          propType === 'integer' ||
          propType === 'boolean' ||
          propType === 'object' ||
          propType === 'array' ||
          propType === 'null'
        ) {
          properties[key] = { type: propType };
        } else {
          properties[key] = { type: 'string' };
        }
      }
    }
  }
  const required = Array.isArray(obj.required)
    ? obj.required.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: obj.additionalProperties !== false,
  };
}

export function validateMcpToolArguments(
  args: JsonValue,
  schema: JsonSchema,
): { ok: true } | { ok: false; message: string } {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, message: '工具调用参数必须是一个 JSON 对象。' };
  }
  const record = args as Record<string, JsonValue>;
  const required = schema.required ?? [];
  for (const field of required) {
    const val = record[field];
    if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
      return { ok: false, message: `缺少必填参数 "${field}"。` };
    }
  }
  const properties = schema.properties ?? {};
  for (const [key, val] of Object.entries(record)) {
    const prop = properties[key];
    if (!prop) {
      if (schema.additionalProperties === false) {
        return { ok: false, message: `参数 "${key}" 未在工具 Schema 中声明。` };
      }
      continue;
    }
    if (val === undefined) continue;
    if (prop.type === 'string' && typeof val !== 'string') {
      return { ok: false, message: `参数 "${key}" 必须为字符串类型。` };
    }
    if (prop.type === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) {
      return { ok: false, message: `参数 "${key}" 必须为数字类型。` };
    }
    if (prop.type === 'integer' && (typeof val !== 'number' || !Number.isInteger(val))) {
      return { ok: false, message: `参数 "${key}" 必须为整数类型。` };
    }
    if (prop.type === 'boolean' && typeof val !== 'boolean') {
      return { ok: false, message: `参数 "${key}" 必须为布尔类型。` };
    }
    if (prop.type === 'array' && !Array.isArray(val)) {
      return { ok: false, message: `参数 "${key}" 必须为数组类型。` };
    }
    if (prop.type === 'object' && (!val || typeof val !== 'object' || Array.isArray(val))) {
      return { ok: false, message: `参数 "${key}" 必须为对象类型。` };
    }
  }
  return { ok: true };
}
