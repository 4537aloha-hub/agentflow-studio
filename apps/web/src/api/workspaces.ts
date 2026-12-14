import type { WorkspaceMemberSummary, WorkspaceSummary } from '@agentflow/shared-types';
import { apiRequest } from './http.js';

export function listWorkspaces(): Promise<WorkspaceSummary[]> {
  return apiRequest('/workspaces');
}

export function createWorkspace(name: string): Promise<WorkspaceSummary> {
  return apiRequest('/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
}

export function getWorkspace(workspaceId: string): Promise<WorkspaceSummary> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`);
}

export function updateWorkspace(workspaceId: string, name: string): Promise<WorkspaceSummary> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberSummary[]> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/members`);
}

export function addWorkspaceMember(
  workspaceId: string,
  email: string,
): Promise<WorkspaceMemberSummary> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function updateWorkspaceMember(
  workspaceId: string,
  memberId: string,
  role: WorkspaceMemberSummary['role'],
): Promise<WorkspaceMemberSummary> {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    },
  );
}

export function removeWorkspaceMember(workspaceId: string, memberId: string): Promise<void> {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'DELETE',
    },
  );
}
