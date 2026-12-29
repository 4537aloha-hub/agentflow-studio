import type {
  PublicInvitePreview,
  WorkspaceInviteSummary,
  WorkspaceMemberRole,
  WorkspaceMemberSummary,
  WorkspaceSummary,
} from '@agentflow/shared-types';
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

export function updateWorkspace(
  workspaceId: string,
  payload: string | { name?: string; description?: string | null },
): Promise<WorkspaceSummary> {
  const body = typeof payload === 'string' ? { name: payload } : payload;
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function softDeleteWorkspace(workspaceId: string): Promise<void> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'DELETE',
  });
}

export function leaveWorkspace(workspaceId: string): Promise<void> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/leave`, {
    method: 'POST',
  });
}

export function transferWorkspaceOwnership(
  workspaceId: string,
  targetMemberId: string,
): Promise<WorkspaceMemberSummary[]> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/transfer-ownership`, {
    method: 'POST',
    body: JSON.stringify({ targetMemberId }),
  });
}

export function listWorkspaceInvites(workspaceId: string): Promise<WorkspaceInviteSummary[]> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/invites`);
}

export function createWorkspaceInvite(
  workspaceId: string,
  role: 'editor' | 'viewer',
  expiresInDays = 7,
): Promise<WorkspaceInviteSummary> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
    method: 'POST',
    body: JSON.stringify({ role, expiresInDays }),
  });
}

export function revokeWorkspaceInvite(workspaceId: string, inviteId: string): Promise<void> {
  return apiRequest(
    `/workspaces/${encodeURIComponent(workspaceId)}/invites/${encodeURIComponent(inviteId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function previewInvite(token: string): Promise<PublicInvitePreview> {
  return apiRequest(`/workspaces/invites/${encodeURIComponent(token)}`, {
    authenticated: false,
  });
}

export function acceptInvite(token: string): Promise<WorkspaceSummary> {
  return apiRequest(`/workspaces/invites/${encodeURIComponent(token)}/accept`, {
    method: 'POST',
  });
}

export function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberSummary[]> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/members`);
}

export function addWorkspaceMember(
  workspaceId: string,
  email: string,
  role: Exclude<WorkspaceMemberRole, 'owner'> = 'viewer',
): Promise<WorkspaceMemberSummary> {
  return apiRequest(`/workspaces/${encodeURIComponent(workspaceId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ email, role }),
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
