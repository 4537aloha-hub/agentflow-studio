import type {
  JsonValue,
  McpServerRecord,
  McpToolCallAuditRecord,
  McpToolRecord,
  McpToolRiskLevel,
  McpWorkspaceOverview,
} from '@agentflow/shared-types';
import { apiRequest } from './http';

export interface CreateMcpServerPayload {
  name: string;
  description?: string | null;
  endpointUrl: string;
  authHeaderName?: string;
  authSecret?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  enabled?: boolean;
}

export interface UpdateMcpServerPayload {
  name?: string;
  description?: string | null;
  endpointUrl?: string;
  authHeaderName?: string;
  authSecret?: string;
  clearAuthSecret?: boolean;
  timeoutMs?: number;
  maxOutputBytes?: number;
  enabled?: boolean;
}

export function getMcpOverview(workspaceId: string): Promise<McpWorkspaceOverview> {
  return apiRequest<McpWorkspaceOverview>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/overview`,
  );
}

export function createMcpServer(
  workspaceId: string,
  payload: CreateMcpServerPayload,
): Promise<McpServerRecord> {
  return apiRequest<McpServerRecord>(`/workspaces/${encodeURIComponent(workspaceId)}/mcp/servers`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateMcpServer(
  workspaceId: string,
  serverId: string,
  payload: UpdateMcpServerPayload,
): Promise<McpServerRecord> {
  return apiRequest<McpServerRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/servers/${encodeURIComponent(serverId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function deleteMcpServer(workspaceId: string, serverId: string): Promise<void> {
  return apiRequest<void>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/servers/${encodeURIComponent(serverId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function syncMcpServerTools(
  workspaceId: string,
  serverId: string,
): Promise<{ server: McpServerRecord; syncedCount: number; tools: McpToolRecord[] }> {
  return apiRequest<{ server: McpServerRecord; syncedCount: number; tools: McpToolRecord[] }>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/servers/${encodeURIComponent(serverId)}/sync`,
    { method: 'POST' },
  );
}

export function updateMcpToolPolicy(
  workspaceId: string,
  toolId: string,
  payload: { riskLevel?: McpToolRiskLevel; requireApproval?: boolean; enabled?: boolean },
): Promise<McpToolRecord> {
  return apiRequest<McpToolRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/tools/${encodeURIComponent(toolId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function invokeMcpTool(
  workspaceId: string,
  toolId: string,
  args: JsonValue,
): Promise<McpToolCallAuditRecord> {
  return apiRequest<McpToolCallAuditRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/tools/${encodeURIComponent(toolId)}/invoke`,
    {
      method: 'POST',
      body: JSON.stringify({ arguments: args }),
    },
  );
}

export function approveMcpCall(
  workspaceId: string,
  callId: string,
): Promise<McpToolCallAuditRecord> {
  return apiRequest<McpToolCallAuditRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/calls/${encodeURIComponent(callId)}/approve`,
    { method: 'POST' },
  );
}

export function rejectMcpCall(
  workspaceId: string,
  callId: string,
  reason?: string,
): Promise<McpToolCallAuditRecord> {
  return apiRequest<McpToolCallAuditRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/calls/${encodeURIComponent(callId)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function retryMcpCall(workspaceId: string, callId: string): Promise<McpToolCallAuditRecord> {
  return apiRequest<McpToolCallAuditRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/mcp/calls/${encodeURIComponent(callId)}/retry`,
    { method: 'POST' },
  );
}
