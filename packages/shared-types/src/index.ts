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

export const ANALYTICS_RANGES = ['24h', '7d', '30d', 'all', 'custom'] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export type AnalyticsCostStatus = 'calculated' | 'partial' | 'uncalculable' | 'no_usage';
export type AnalyticsDataState = 'no_data' | 'ready';
export type AnalyticsDataFreshness = 'fresh' | 'delayed';

export interface AnalyticsTrendPoint {
  bucket: string;
  label: string;
  totalRuns: number;
  succeededRuns: number;
  failedRuns: number;
  canceledRuns: number;
  inFlightRuns: number;
  successRate: number | null;
  avgDurationMs: number | null;
  totalTokens: number;
}

export interface AnalyticsDurationBucket {
  key: string;
  label: string;
  minMs: number;
  maxMs: number | null;
  count: number;
}

export interface AnalyticsErrorBreakdownItem {
  errorCode: string;
  count: number;
  percentage: number;
  latestAt: string;
}

export interface AnalyticsNodeHotspotItem {
  nodeType: string;
  executions: number;
  succeededCount: number;
  failedCount: number;
  failureRate: number;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  maxDurationMs: number | null;
}

export interface AnalyticsModelUsageItem {
  provider: string;
  model: string;
  callCount: number;
  callsWithUsage: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  unitPriceKnown: boolean;
  estimatedCostUsd: number | null;
}

export interface AnalyticsWorkflowFilterOption {
  id: Identifier;
  name: string;
  status: WorkflowStatus;
}

export interface AnalyticsOverview {
  workspaceId: Identifier;
  range: AnalyticsRange;
  from: string | null;
  to: string;
  workflowId: Identifier | null;
  state: AnalyticsDataState;
  dataFreshness: AnalyticsDataFreshness;
  inFlightRuns: number;
  generatedAt: string;
  summary: {
    totalRuns: number;
    terminalRuns: number;
    succeededRuns: number;
    failedRuns: number;
    canceledRuns: number;
    inFlightRuns: number;
    successRate: number | null;
    avgDurationMs: number | null;
    p50DurationMs: number | null;
    p95DurationMs: number | null;
    maxDurationMs: number | null;
  };
  usage: {
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    llmCallCount: number;
    llmCallsWithUsage: number;
    costStatus: AnalyticsCostStatus;
    estimatedCostUsd: number | null;
    unpricedModels: string[];
    byModel: AnalyticsModelUsageItem[];
  };
  trendGranularity: 'hour' | 'day';
  trend: AnalyticsTrendPoint[];
  durationBuckets: AnalyticsDurationBucket[];
  errorBreakdown: AnalyticsErrorBreakdownItem[];
  nodeHotspots: AnalyticsNodeHotspotItem[];
  workflows: AnalyticsWorkflowFilterOption[];
}

export interface AnalyticsErrorLogItem {
  id: string;
  traceId: string;
  runId: Identifier;
  workflowId: Identifier;
  workflowName: string;
  workflowVersionId: Identifier | null;
  snapshotRevision: number;
  runStatus: WorkflowRunStatus;
  nodeRunId: Identifier | null;
  nodeId: string | null;
  nodeType: string | null;
  attempt: number;
  errorCode: string;
  safeMessage: string;
  durationMs: number | null;
  occurredAt: string;
}

export interface AnalyticsErrorLogPage extends PaginatedResult<AnalyticsErrorLogItem> {
  workspaceId: Identifier;
  generatedAt: string;
  dataFreshness: AnalyticsDataFreshness;
}

export function formatRunTraceId(runId: string): string {
  return `tr_${runId.replace(/-/g, '').toLowerCase()}`;
}
