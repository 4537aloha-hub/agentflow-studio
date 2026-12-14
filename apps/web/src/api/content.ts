import type {
  ApplicationSummary,
  PaginatedResult,
  WorkflowSummary,
  WorkspaceContentSummary,
} from '@agentflow/shared-types';
import type { WorkflowDefinition, WorkflowDraftLayout } from '@agentflow/workflow-schema';
import { apiRequest } from './http.js';

export interface ApplicationListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: 'active' | 'archived' | 'all';
  sortBy?: 'name' | 'createdAt' | 'updatedAt';
  order?: 'asc' | 'desc';
}

export interface WorkflowListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: 'draft' | 'published' | 'archived' | 'all';
  applicationId?: string;
  sortBy?: 'name' | 'createdAt' | 'updatedAt';
  order?: 'asc' | 'desc';
}

export interface ApplicationRecord extends ApplicationSummary {
  workflowCount?: number;
}

export interface WorkflowRecord extends WorkflowSummary {
  draftDefinition: WorkflowDefinition;
  draftLayout: WorkflowDraftLayout;
  application: { id: string; name: string; archivedAt?: string | null };
}

export interface WorkflowDraftRecord {
  workflowId: string;
  revision: number;
  schemaVersion: string;
  definition: WorkflowDefinition;
  layout: WorkflowDraftLayout;
  updatedAt: string;
  updatedBy: string;
}

function queryString(values: object): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    if ((typeof value === 'string' || typeof value === 'number') && value !== '')
      query.set(key, String(value));
  }
  return query.size ? `?${query.toString()}` : '';
}

export function listApplications(workspaceId: string, params: ApplicationListParams = {}) {
  return apiRequest<PaginatedResult<ApplicationRecord>>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications${queryString(params)}`,
  );
}
export function getApplication(workspaceId: string, applicationId: string) {
  return apiRequest<ApplicationRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications/${encodeURIComponent(applicationId)}`,
  );
}
export function createApplication(
  workspaceId: string,
  input: { name: string; description?: string },
) {
  return apiRequest<ApplicationRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}
export function updateApplication(
  workspaceId: string,
  applicationId: string,
  input: { name?: string; description?: string | null },
) {
  return apiRequest<ApplicationRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications/${encodeURIComponent(applicationId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
}
export function archiveApplication(workspaceId: string, applicationId: string) {
  return apiRequest<ApplicationRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications/${encodeURIComponent(applicationId)}/archive`,
    { method: 'POST' },
  );
}
export function getWorkspaceContentSummary(workspaceId: string) {
  return apiRequest<WorkspaceContentSummary>(
    `/workspaces/${encodeURIComponent(workspaceId)}/summary`,
  );
}
export function listWorkflows(workspaceId: string, params: WorkflowListParams = {}) {
  return apiRequest<PaginatedResult<WorkflowRecord>>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows${queryString(params)}`,
  );
}
export function listApplicationWorkflows(
  workspaceId: string,
  applicationId: string,
  params: WorkflowListParams = {},
) {
  return apiRequest<PaginatedResult<WorkflowRecord>>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications/${encodeURIComponent(applicationId)}/workflows${queryString(params)}`,
  );
}
export function createWorkflow(
  workspaceId: string,
  applicationId: string,
  input: { name: string; description?: string },
) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/applications/${encodeURIComponent(applicationId)}/workflows`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}
export function getWorkflow(workspaceId: string, workflowId: string) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}`,
  );
}
export function updateWorkflow(
  workspaceId: string,
  workflowId: string,
  input: { name?: string; description?: string | null },
) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
}
export function getWorkflowDraft(workspaceId: string, workflowId: string) {
  return apiRequest<WorkflowDraftRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/draft`,
  );
}
export function saveWorkflowDraft(
  workspaceId: string,
  workflowId: string,
  input: { expectedRevision: number; definition: WorkflowDefinition; layout: WorkflowDraftLayout },
  options: { signal?: AbortSignal } = {},
) {
  return apiRequest<WorkflowDraftRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/draft`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
      ...(options.signal ? { signal: options.signal } : {}),
    },
  );
}
export function copyWorkflow(workspaceId: string, workflowId: string, name: string) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/copy`,
    { method: 'POST', body: JSON.stringify({ name }) },
  );
}
export function archiveWorkflow(workspaceId: string, workflowId: string) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/archive`,
    { method: 'POST' },
  );
}
