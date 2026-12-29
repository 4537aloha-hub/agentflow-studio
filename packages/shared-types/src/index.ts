export { containsRunCredentials, isSensitiveCredentialName, redactRunData } from './run-data.js';

export type Identifier = string;

export interface AuthenticatedUser {
  id: Identifier;
  email: string;
  displayName: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  avatarColor?: string | null;
}

export interface AuthSessionResponse {
  accessToken: string;
  expiresAt: number;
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
  description?: string | null;
  slug: string;
  createdAt: string;
  role: WorkspaceMemberRole;
}

export interface WorkspaceMemberSummary {
  id: Identifier;
  userId: Identifier;
  email: string;
  displayName: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  avatarColor?: string | null;
  role: WorkspaceMemberRole;
  createdAt: string;
}

export interface WorkspaceInviteSummary {
  id: Identifier;
  workspaceId: Identifier;
  tokenPreview: string;
  role: WorkspaceMemberRole;
  expiresAt: string;
  createdAt: string;
  token?: string;
}

export interface PublicInvitePreview {
  workspaceName: string;
  role: WorkspaceMemberRole;
  expiresAt: string;
  status: 'active' | 'expired' | 'revoked' | 'accepted';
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

export const PUBLISHED_APP_ACCESS_MODES = ['private', 'public', 'token_only'] as const;
export type PublishedAppAccessMode = (typeof PUBLISHED_APP_ACCESS_MODES)[number];

export const PUBLISHED_APP_UI_MODES = ['form'] as const;
export type PublishedAppUiMode = (typeof PUBLISHED_APP_UI_MODES)[number];

export interface PublishedAppInputField {
  name: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'json';
  required: boolean;
  placeholder?: string;
  defaultValue?: JsonValue;
}

export interface PublishedAppTokenSummary {
  id: Identifier;
  name: string;
  tokenPrefix: string;
  createdBy: { id: Identifier; displayName: string | null };
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface PublishedAppTokenCreated {
  token: PublishedAppTokenSummary;
  plainToken: string;
}

export interface PublishedAppAuditLogItem {
  id: Identifier;
  workflowVersionId: Identifier | null;
  runId: Identifier | null;
  traceId: string | null;
  tokenId: Identifier | null;
  actorUserId: Identifier | null;
  accessType: string;
  outcome: string;
  statusCode: number;
  errorCode: string | null;
  inputBytes: number | null;
  createdAt: string;
}

export interface PublishedAppConfigRecord {
  id: Identifier;
  workspaceId: Identifier;
  workflowId: Identifier;
  workflowVersionId: Identifier;
  versionNumber: number;
  schemaVersion: string;
  definitionHashPrefix: string;
  publishedAt: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  uiMode: PublishedAppUiMode;
  accessMode: PublishedAppAccessMode;
  enabled: boolean;
  available: boolean;
  unavailableReason: string | null;
  inputConfig: PublishedAppInputField[];
  rateLimitPerMinute: number;
  maxInputBytes: number;
  updatedAt: string;
  tokens: PublishedAppTokenSummary[];
  recentAudits: PublishedAppAuditLogItem[];
}

export interface PublicWebAppDescriptor {
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  uiMode: PublishedAppUiMode;
  accessMode: PublishedAppAccessMode;
  enabled: boolean;
  available: boolean;
  unavailableReason: string | null;
  requiresAuth: boolean;
  authorized: boolean;
  version: {
    versionNumber: number;
    schemaVersion: string;
    definitionHashPrefix: string;
    publishedAt: string;
  } | null;
  inputConfig: PublishedAppInputField[];
  inputsSchema: JsonSchema | null;
  rateLimitPerMinute: number;
  maxInputBytes: number;
}

export interface PublicWebAppRunResponse {
  runId: Identifier;
  traceId: string;
  status: WorkflowRunStatus;
  workflowVersionId: Identifier | null;
  versionNumber: number | null;
  definitionHashPrefix: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: JsonValue;
  error: { code: string; message: string | null } | null;
}

export const MODEL_PROVIDER_TYPES = ['mock', 'openai_compatible'] as const;
export type ModelProviderType = (typeof MODEL_PROVIDER_TYPES)[number];

export interface ModelProfileRecord {
  id: Identifier;
  workspaceId: Identifier;
  profileKey: string;
  name: string;
  provider: ModelProviderType;
  model: string;
  baseUrl: string | null;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  temperatureMode: 'send' | 'omit';
  tokenParameter: 'max_completion_tokens' | 'max_tokens';
  timeoutMs: number;
  toolCallingSupported: boolean;
  inputPricePerMillionUsd: number | null;
  outputPricePerMillionUsd: number | null;
  isDefault: boolean;
  enabled: boolean;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'failed' | null;
  lastTestMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RuntimeEnvModelSummary {
  configured: boolean;
  profileKey: string;
  provider: string;
  model: string | null;
  toolCallingSupported: boolean;
}

export interface ModelProfileListResponse {
  items: ModelProfileRecord[];
  runtimeEnvProfile: RuntimeEnvModelSummary;
}

export interface ModelProfileTestResult {
  ok: boolean;
  provider: ModelProviderType;
  model: string;
  latencyMs: number;
  status: 'ok' | 'failed';
  message: string;
  testedAt: string;
}

export const MCP_TOOL_RISK_LEVELS = ['low', 'medium', 'high'] as const;
export type McpToolRiskLevel = (typeof MCP_TOOL_RISK_LEVELS)[number];

export const MCP_CALL_STATUSES = [
  'pending_approval',
  'approved',
  'rejected',
  'succeeded',
  'failed',
  'blocked',
] as const;
export type McpCallStatus = (typeof MCP_CALL_STATUSES)[number];

export interface BuiltinToolDescriptor {
  name: string;
  title: string;
  description: string;
  riskLevel: McpToolRiskLevel;
  requireApproval: boolean;
  inputSchema: JsonSchema;
}

export interface McpToolRecord {
  id: Identifier;
  serverId: Identifier;
  serverName: string;
  toolName: string;
  description: string | null;
  inputSchema: JsonSchema;
  riskLevel: McpToolRiskLevel;
  requireApproval: boolean;
  enabled: boolean;
  lastSyncedAt: string;
}

export interface McpServerRecord {
  id: Identifier;
  workspaceId: Identifier;
  name: string;
  description: string | null;
  endpointUrl: string;
  authHeaderName: string;
  hasAuthSecret: boolean;
  authSecretMasked: string | null;
  timeoutMs: number;
  maxOutputBytes: number;
  enabled: boolean;
  lastSyncedAt: string | null;
  lastSyncStatus: 'ok' | 'failed' | null;
  lastSyncError: string | null;
  toolCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface McpToolCallAuditRecord {
  id: Identifier;
  workspaceId: Identifier;
  serverId: Identifier;
  serverName: string;
  toolId: Identifier | null;
  toolName: string;
  status: McpCallStatus;
  riskLevel: McpToolRiskLevel;
  arguments: JsonValue;
  output: JsonValue;
  errorCode: string | null;
  safeErrorMessage: string | null;
  durationMs: number | null;
  retryCount: number;
  requestedBy: { id: Identifier; displayName: string | null };
  decidedBy: { id: Identifier; displayName: string | null } | null;
  decidedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface McpWorkspaceOverview {
  builtinTools: BuiltinToolDescriptor[];
  allowedOriginsConfigured: string[];
  servers: McpServerRecord[];
  tools: McpToolRecord[];
  recentCalls: McpToolCallAuditRecord[];
}
