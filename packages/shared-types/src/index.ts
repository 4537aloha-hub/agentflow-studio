export { containsRunCredentials, isSensitiveCredentialName, redactRunData } from './run-data.js';

export type Identifier = string;

export interface AuthenticatedUser {
  id: Identifier;
  email: string;
  displayName: string | null;
}

export interface AuthSessionResponse {
  accessToken: string;
  user: AuthenticatedUser;
}

export type JsonPrimitive = string | number | boolean | null;

export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: string[];
  additionalProperties?: boolean;
}

export const WORKSPACE_MEMBER_ROLES = ['owner', 'editor', 'viewer'] as const;
export type WorkspaceMemberRole = (typeof WORKSPACE_MEMBER_ROLES)[number];

export const WORKSPACE_PERMISSIONS = [
  'workspace:read',
  'workspace:update',
  'members:read',
  'members:manage',
  'content:read',
  'content:write',
] as const;
export type WorkspacePermission = (typeof WORKSPACE_PERMISSIONS)[number];

export const WORKSPACE_ROLE_PERMISSIONS = {
  owner: [
    'workspace:read',
    'workspace:update',
    'members:read',
    'members:manage',
    'content:read',
    'content:write',
  ],
  editor: ['workspace:read', 'members:read', 'content:read', 'content:write'],
  viewer: ['workspace:read', 'members:read', 'content:read'],
} as const satisfies Record<WorkspaceMemberRole, readonly WorkspacePermission[]>;

export function hasWorkspacePermission(
  role: WorkspaceMemberRole,
  permission: WorkspacePermission,
): boolean {
  return WORKSPACE_ROLE_PERMISSIONS[role].some((candidate) => candidate === permission);
}

export interface WorkspaceSummary {
  id: Identifier;
  name: string;
  slug: string;
  createdAt: string;
  role: WorkspaceMemberRole;
}

export interface WorkspaceMemberSummary {
  id: Identifier;
  userId: Identifier;
  email: string;
  displayName: string | null;
  role: WorkspaceMemberRole;
  createdAt: string;
}

export interface ApplicationSummary {
  id: Identifier;
  workspaceId: Identifier;
  name: string;
  slug: string;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  workflowCount?: number;
}

export interface WorkflowSummary {
  id: Identifier;
  workspaceId: Identifier;
  applicationId: Identifier;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  draftRevision: number;
  draftSchemaVersion: string;
  createdAt: string;
  updatedAt: string;
  application?: Pick<ApplicationSummary, 'id' | 'name'>;
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface WorkspaceContentSummary {
  applicationCount: number;
  workflowCount: number;
  recentWorkflows: Array<
    Pick<WorkflowSummary, 'id' | 'name' | 'status' | 'updatedAt'> & {
      application: Pick<ApplicationSummary, 'id' | 'name'>;
    }
  >;
}

export const WORKFLOW_STATUSES = ['draft', 'published', 'archived'] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const WORKFLOW_RUN_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
  'succeeded',
  'failed',
  'canceled',
] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export const NODE_RUN_STATUSES = [
  'pending',
  'running',
  'waiting_approval',
  'succeeded',
  'failed',
  'skipped',
  'canceled',
] as const;
export type NodeRunStatus = (typeof NODE_RUN_STATUSES)[number];

export const DOCUMENT_STATUSES = [
  'uploading',
  'pending',
  'processing',
  'ready',
  'failed',
  'completed',
  'deleting',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const KNOWLEDGE_DOCUMENT_STATUSES = DOCUMENT_STATUSES;
export type KnowledgeDocumentStatus = DocumentStatus;

export interface Citation {
  datasetId: Identifier;
  documentId: Identifier;
  documentName: string;
  chunkId: Identifier;
  chunkIndex: number;
  page?: number;
  excerpt?: string;
  sourceStart: number;
  sourceEnd: number;
  score: number;
  indexVersion: number;
}
