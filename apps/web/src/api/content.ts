import type {
  ApplicationSummary,
  PaginatedResult,
  WorkflowSummary,
  WorkspaceContentSummary,
} from '@agentflow/shared-types';
import type { WorkflowDefinition, WorkflowDraftLayout } from '@agentflow/workflow-schema';
import type { WorkflowDefinitionDiff } from '@agentflow/workflow-core';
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
  status?: 'draft' | 'published' | 'archived' | 'active' | 'all';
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
export interface WorkflowVersionSummary {
  id: string;
  workflowId: string;
  versionNumber: number;
  schemaVersion: string;
  definitionHash: string;
  publishedAt: string;
  createdBy: { id: string; displayName: string | null; email: string };
  nodeCount: number;
  edgeCount: number;
  runCount: number;
}

export interface WorkflowVersionDetail extends WorkflowVersionSummary {
  definition: WorkflowDefinition;
  migrationNotices?: string[];
  schemaCompatibility?:
    | { compatible: true; migratedFrom: string | null; notices: string[] }
    | { compatible: false; code: string; message: string };
}

export interface WorkflowVersionDiffResponse {
  from: {
    kind: 'version';
    id: string;
    label: string;
    schemaVersion: string;
    revisionOrVersion: number;
  };
  to: {
    kind: 'version' | 'draft';
    id: string;
    label: string;
    schemaVersion: string;
    revisionOrVersion: number;
  };
  diff: WorkflowDefinitionDiff;
  migrationNotices: string[];
}

export interface RollbackWorkflowVersionResponse {
  mode: 'draft' | 'publish';
  targetVersionId: string;
  targetVersionNumber: number;
  draft: WorkflowDraftRecord;
  publishedVersion: WorkflowVersionDetail | null;
  migrationNotices: string[];
}

export function archiveWorkflow(workspaceId: string, workflowId: string) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/archive`,
    { method: 'POST' },
  );
}

export function restoreWorkflow(workspaceId: string, workflowId: string) {
  return apiRequest<WorkflowRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/restore`,
    { method: 'POST' },
  );
}

export function deleteWorkflow(workspaceId: string, workflowId: string) {
  return apiRequest<{ id: string; deletedAt: string }>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}`,
    { method: 'DELETE' },
  );
}

export function publishWorkflow(workspaceId: string, workflowId: string, expectedRevision: number) {
  return apiRequest<WorkflowVersionDetail>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/publish`,
    { method: 'POST', body: JSON.stringify({ expectedRevision }) },
  );
}

export function listWorkflowVersions(
  workspaceId: string,
  workflowId: string,
  page = 1,
  pageSize = 20,
) {
  return apiRequest<PaginatedResult<WorkflowVersionSummary>>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/versions?page=${page}&pageSize=${pageSize}`,
  );
}

export function getWorkflowVersion(workspaceId: string, workflowId: string, versionId: string) {
  return apiRequest<WorkflowVersionDetail>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}`,
  );
}

export function diffWorkflowVersions(
  workspaceId: string,
  workflowId: string,
  fromVersionId: string,
  toVersionIdOrDraft: string,
) {
  const params = new URLSearchParams({ from: fromVersionId, to: toVersionIdOrDraft });
  return apiRequest<WorkflowVersionDiffResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/versions/diff?${params.toString()}`,
  );
}

export function rollbackWorkflowVersion(
  workspaceId: string,
  workflowId: string,
  versionId: string,
  expectedRevision: number,
  mode: 'draft' | 'publish' = 'draft',
) {
  return apiRequest<RollbackWorkflowVersionResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}/rollback`,
    { method: 'POST', body: JSON.stringify({ expectedRevision, mode }) },
  );
}
