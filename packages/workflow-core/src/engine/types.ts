import type { RunEvent } from '@agentflow/event-protocol';
import type {
  Citation,
  JsonSchema,
  JsonValue,
  NodeRunStatus,
  WorkflowRunStatus,
} from '@agentflow/shared-types';
import type { WorkflowEdge } from '@agentflow/workflow-schema';
import type { GraphValidationIssue } from '../graph.js';
import type { VariableIssueCode, VariableReference } from '../variables.js';

export type ExecutionRunStatus =
  | Extract<WorkflowRunStatus, 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'canceled'>
  | 'pending';
export type ExecutionNodeStatus =
  | Extract<
      NodeRunStatus,
      'pending' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'skipped' | 'canceled'
    >
  | 'ready';

export interface ExecutionIssue {
  readonly code:
    | 'INVALID_DEFINITION'
    | 'INVALID_GRAPH'
    | 'EXECUTOR_NOT_IMPLEMENTED'
    | 'INVALID_NODE_CONFIG'
    | 'INVALID_VARIABLE_REFERENCE'
    | 'VARIABLE_UNAVAILABLE'
    | 'INVALID_INPUT'
    | 'INVALID_OPERANDS'
    | 'NODE_EXECUTION_FAILED'
    | 'EXECUTION_CANCELED'
    | 'EXECUTION_TIMEOUT'
    | 'STEP_LIMIT_EXCEEDED'
    | 'NO_ACTIVE_END'
    | 'OUTPUT_LIMIT_EXCEEDED'
    | 'LLM_PROVIDER_NOT_CONFIGURED'
    | 'LLM_MODEL_NOT_FOUND'
    | 'LLM_INVALID_PARAMETERS'
    | 'LLM_AUTH_FAILED'
    | 'LLM_RATE_LIMITED'
    | 'LLM_TIMEOUT'
    | 'LLM_CANCELED_BEFORE_SEND'
    | 'LLM_NETWORK_ERROR'
    | 'LLM_REMOTE_ERROR'
    | 'LLM_INVALID_RESPONSE'
    | 'LLM_CALL_INDETERMINATE'
    | 'LLM_REQUEST_MISMATCH'
    | 'LLM_TOOL_CALLING_UNSUPPORTED'
    | 'AGENT_TOOL_NOT_ALLOWED'
    | 'AGENT_TOOL_INVALID_ARGUMENTS'
    | 'AGENT_TOOL_INVALID_OUTPUT'
    | 'AGENT_TOOL_TIMEOUT'
    | 'AGENT_TOOL_OUTPUT_TOO_LARGE'
    | 'APPROVAL_REQUIRED'
    | 'APPROVAL_REJECTED'
    | 'APPROVAL_EXPIRED'
    | 'APPROVAL_CANCELED'
    | 'APPROVAL_CHECKPOINT_INVALID'
    | 'AGENT_MAX_STEPS_EXCEEDED'
    | 'AGENT_MAX_TOOL_CALLS_EXCEEDED'
    | 'AGENT_TIMEOUT'
    | 'AGENT_TOKEN_BUDGET_EXCEEDED'
    | 'AGENT_TOKEN_BUDGET_UNKNOWN'
    | 'AGENT_CONTEXT_TOO_LARGE'
    | 'AGENT_INVALID_RESPONSE'
    | 'HTTP_INVALID_CONFIG'
    | 'HTTP_PROVIDER_NOT_CONFIGURED'
    | 'HTTP_URL_NOT_ALLOWED'
    | 'HTTP_SSRF_BLOCKED'
    | 'HTTP_DNS_VALIDATION_FAILED'
    | 'HTTP_REDIRECT_BLOCKED'
    | 'HTTP_TIMEOUT'
    | 'HTTP_RESPONSE_TOO_LARGE'
    | 'HTTP_INVALID_RESPONSE'
    | 'HTTP_NETWORK_ERROR'
    | 'HTTP_CALL_INDETERMINATE'
    | 'HTTP_REQUEST_MISMATCH'
    | 'HTTP_NON_SUCCESS_STATUS'
    | 'KNOWLEDGE_PROVIDER_NOT_CONFIGURED'
    | 'KNOWLEDGE_DATASET_INVALID'
    | 'KNOWLEDGE_DATASET_FORBIDDEN'
    | 'KNOWLEDGE_QUERY_EMPTY'
    | 'KNOWLEDGE_RETRIEVAL_FAILED';
  readonly message: string;
  readonly nodeId?: string;
  readonly reason?: VariableIssueCode;
  readonly graphIssues?: readonly GraphValidationIssue[];
}

export class ExecutionError extends Error {
  constructor(readonly issue: ExecutionIssue) {
    super(issue.message);
    this.name = 'ExecutionError';
  }
}

/** Stops execution without treating a durable approval wait as a failed run. */
export class ExecutionPaused extends Error {
  constructor() {
    super('Workflow execution is waiting for an external decision.');
    this.name = 'ExecutionPaused';
  }
}

export interface ExecutionOptions {
  readonly runId: string;
  readonly snapshotId: string;
  readonly signal?: AbortSignal;
  readonly onNodeEvent?: (event: RunEvent, node: NodeExecutionRecord) => void | Promise<void>;
}

export interface ActiveInput {
  readonly edgeId: string;
  readonly sourceId: string;
  readonly sourcePort: string;
  readonly targetPort: string;
  readonly value: JsonValue;
}

export interface NodeExecutionContext {
  readonly runId: string;
  readonly workflowId: string;
  readonly snapshotId: string;
  readonly nodeId: string;
  readonly signal: AbortSignal;
  readonly workflowInput: JsonValue;
  readonly remainingMs: number;
  readonly incoming: readonly ActiveInput[];
  resolve(reference: VariableReference): JsonValue;
}

export interface NodeExecutionOutput {
  readonly ports: Readonly<Record<string, JsonValue>>;
  readonly result?: JsonValue;
  readonly metadata?: JsonValue;
}

export interface LlmNodeRequest {
  readonly modelProfileId: string;
  readonly messages: readonly LlmMessage[];
  readonly temperature: number;
  readonly maxTokens: number;
  readonly tools?: readonly LlmToolDefinition[];
}

export type LlmMessage =
  | { readonly role: 'system' | 'user'; readonly content: string }
  | {
      readonly role: 'assistant';
      readonly content: string | null;
      readonly toolCalls?: readonly LlmToolCall[];
    }
  | {
      readonly role: 'tool';
      readonly content: string;
      readonly toolCallId: string;
      readonly name: string;
    };

export interface LlmToolCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly argumentsJson: string;
}

export interface LlmToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

export interface AgentNodeRequest {
  readonly modelProfileId: string;
  readonly instructions: string;
  readonly prompt: string;
  readonly toolIds: readonly string[];
  readonly temperature: number;
  readonly maxTokens: number;
  readonly maxSteps: number;
  readonly maxToolCalls: number;
  readonly timeoutMs: number;
  readonly tokenBudget: number;
}

export interface HttpNodeRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly url: string;
  readonly queryParams: readonly { readonly key: string; readonly value: string }[];
  readonly headers: readonly { readonly key: string; readonly value: string }[];
  readonly bodyType: 'none' | 'json' | 'text';
  readonly body?: JsonValue;
  readonly contentType: 'application/json' | 'text/plain';
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  readonly responseBodyPath: string;
  readonly failOnNon2xx: boolean;
  readonly maxAttempts: number;
}

export interface HttpNodeResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: JsonValue;
  readonly text: string;
  readonly durationMs: number;
}

export interface KnowledgeRetrievalNodeRequest {
  readonly datasetId: string;
  readonly query: string;
  readonly topK: number;
  readonly minScore: number;
}

export interface KnowledgeRetrievalMatch extends Citation {
  readonly text: string;
}

export interface KnowledgeRetrievalNodeResponse {
  readonly datasetId: string;
  readonly context: string;
  readonly results: readonly KnowledgeRetrievalMatch[];
  readonly citations: readonly Citation[];
  readonly hitCount: number;
  readonly provider: string;
  readonly model: string;
  readonly dimension: number;
  readonly notice: string;
}

export interface WorkflowCompileOptions {
  readonly enableLlm?: boolean;
  readonly executeLlm?: (
    request: LlmNodeRequest,
    context: NodeExecutionContext,
    callId?: string,
  ) => Promise<NodeExecutionOutput>;
  readonly enableAgent?: boolean;
  readonly executeAgent?: (
    request: AgentNodeRequest,
    context: NodeExecutionContext,
  ) => Promise<NodeExecutionOutput>;
  readonly enableHttp?: boolean;
  readonly executeHttp?: (
    request: HttpNodeRequest,
    context: NodeExecutionContext,
    callId?: string,
  ) => Promise<HttpNodeResponse>;
  readonly enableKnowledge?: boolean;
  readonly executeKnowledge?: (
    request: KnowledgeRetrievalNodeRequest,
    context: NodeExecutionContext,
  ) => Promise<KnowledgeRetrievalNodeResponse>;
}

export interface NodeExecutor<Type extends string, Config> {
  readonly type: Type;
  execute(
    config: Config,
    context: NodeExecutionContext,
  ): NodeExecutionOutput | Promise<NodeExecutionOutput>;
}

export interface PlannedNode {
  readonly id: string;
  readonly type: string;
  readonly incoming: readonly Readonly<WorkflowEdge>[];
  readonly outgoing: readonly Readonly<WorkflowEdge>[];
  execute(context: NodeExecutionContext): NodeExecutionOutput | Promise<NodeExecutionOutput>;
}

export interface ExecutionPlan {
  readonly workflowId: string;
  readonly schemaVersion: '1.0';
  readonly nodes: readonly PlannedNode[];
  readonly timeoutMs: number;
  readonly maxSteps: number;
  getNode(id: string): PlannedNode | undefined;
}

export type CompilationResult =
  | { readonly ok: true; readonly plan: ExecutionPlan }
  | { readonly ok: false; readonly issues: readonly ExecutionIssue[] };

export interface NodeExecutionRecord {
  readonly nodeId: string;
  readonly type: string;
  readonly status: ExecutionNodeStatus;
  readonly input?: JsonValue;
  readonly output?: NodeExecutionOutput;
  readonly error?: ExecutionIssue;
}

export interface ExecutionResult {
  readonly runId: string;
  readonly workflowId: string;
  readonly snapshotId: string;
  readonly status: Extract<
    ExecutionRunStatus,
    'waiting_approval' | 'succeeded' | 'failed' | 'canceled'
  >;
  readonly outputs: readonly { readonly nodeId: string; readonly value: JsonValue }[];
  readonly nodes: readonly NodeExecutionRecord[];
  readonly events: readonly RunEvent[];
  readonly error?: ExecutionIssue;
}
