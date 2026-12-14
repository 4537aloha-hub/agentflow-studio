import type {
  JsonValue,
  PaginatedResult,
  PublicWebAppDescriptor,
  PublicWebAppRunResponse,
  PublishedAppAccessMode,
  PublishedAppAuditLogItem,
  PublishedAppConfigRecord,
  PublishedAppInputField,
  PublishedAppTokenCreated,
  PublishedAppUiMode,
} from '@agentflow/shared-types';
import { ApiError, apiRequest, getAccessToken } from './http';

export interface UpsertPublishedAppPayload {
  workflowVersionId: string;
  name: string;
  description?: string | null;
  icon?: string;
  slug?: string;
  uiMode?: PublishedAppUiMode;
  accessMode?: PublishedAppAccessMode;
  enabled?: boolean;
  inputConfig?: PublishedAppInputField[];
  rateLimitPerMinute?: number;
  maxInputBytes?: number;
}

export async function getPublishedAppConfig(
  workspaceId: string,
  workflowId: string,
): Promise<PublishedAppConfigRecord | null> {
  const response = await apiRequest<{ config: PublishedAppConfigRecord | null }>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/published-app`,
  );
  return response.config;
}

export function upsertPublishedAppConfig(
  workspaceId: string,
  workflowId: string,
  payload: UpsertPublishedAppPayload,
): Promise<PublishedAppConfigRecord> {
  return apiRequest<PublishedAppConfigRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/published-app`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export function createPublishedAppToken(
  workspaceId: string,
  workflowId: string,
  payload: { name: string; expiresAt?: string },
): Promise<PublishedAppTokenCreated> {
  return apiRequest<PublishedAppTokenCreated>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/published-app/tokens`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function revokePublishedAppToken(
  workspaceId: string,
  workflowId: string,
  tokenId: string,
): Promise<void> {
  return apiRequest<void>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/published-app/tokens/${encodeURIComponent(tokenId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function listPublishedAppAuditLogs(
  workspaceId: string,
  workflowId: string,
  page = 1,
  pageSize = 20,
): Promise<PaginatedResult<PublishedAppAuditLogItem>> {
  return apiRequest<PaginatedResult<PublishedAppAuditLogItem>>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/published-app/audit-logs?page=${page}&pageSize=${pageSize}`,
  );
}

async function publicAppFetch<T>(
  path: string,
  init: RequestInit & { apiToken?: string } = {},
): Promise<T> {
  const { apiToken, headers: rawHeaders, ...rest } = init;
  const headers = new Headers(rawHeaders);
  headers.set('Accept', 'application/json');
  if (rest.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const trimmedToken = apiToken?.trim();
  if (trimmedToken) {
    headers.set('X-Api-Key', trimmedToken);
  } else {
    const accessToken = getAccessToken();
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const response = await fetch(`/api${path}`, {
    ...rest,
    headers,
    credentials: 'include',
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const body =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    const code = typeof body.code === 'string' ? body.code : `HTTP_${response.status}`;
    const message =
      typeof body.message === 'string'
        ? body.message
        : Array.isArray(body.message) && typeof body.message[0] === 'string'
          ? body.message[0]
          : '请求失败，请检查权限或参数后重试。';
    throw new ApiError(message, response.status, code);
  }
  return parsed as T;
}

export function describePublicWebApp(
  slug: string,
  apiToken?: string,
): Promise<PublicWebAppDescriptor> {
  return publicAppFetch<PublicWebAppDescriptor>(
    `/published-apps/${encodeURIComponent(slug)}`,
    apiToken ? { apiToken } : {},
  );
}

export function invokePublicWebAppRun(
  slug: string,
  input: JsonValue,
  options: { apiToken?: string; idempotencyKey?: string } = {},
): Promise<PublicWebAppRunResponse> {
  const headers: Record<string, string> = {};
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  return publicAppFetch<PublicWebAppRunResponse>(
    `/published-apps/${encodeURIComponent(slug)}/runs`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ input }),
      ...(options.apiToken ? { apiToken: options.apiToken } : {}),
    },
  );
}

export function getPublicWebAppRunStatus(
  slug: string,
  runId: string,
  apiToken?: string,
): Promise<PublicWebAppRunResponse> {
  return publicAppFetch<PublicWebAppRunResponse>(
    `/published-apps/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}`,
    apiToken ? { apiToken } : {},
  );
}
