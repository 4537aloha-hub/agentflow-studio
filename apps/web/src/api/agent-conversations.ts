import { apiRequest } from './http';

export type AgentRunStatus =
  'queued' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'canceled';

export interface AgentWorkflowChoice {
  workflowId: string;
  workflowName: string;
  applicationId: string;
  applicationName: string;
  inputName: string;
}

export interface AgentConversationSummary {
  id: string;
  title: string;
  workflowId: string;
  workflow: { name: string };
  lastMessageAt: string;
  createdAt: string;
  latestMessage: { content: string | null; role: 'user' | 'assistant'; status: string } | null;
}

export interface AgentConversationMessage {
  id: string;
  conversationId: string;
  runId: string | null;
  sequence: number;
  role: 'user' | 'assistant';
  content: string | null;
  status: string;
  errorCode: string | null;
  createdAt: string;
  workflowId?: string;
  finishedAt?: string | null;
}

export interface AgentPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

const root = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}/agent`;

export function listAgentWorkflows(workspaceId: string) {
  return apiRequest<{ items: AgentWorkflowChoice[] }>(`${root(workspaceId)}/workflows`);
}

export function listAgentConversations(workspaceId: string, page = 1) {
  return apiRequest<AgentPage<AgentConversationSummary>>(
    `${root(workspaceId)}/conversations?page=${page}&pageSize=30`,
  );
}

export function createAgentConversation(workspaceId: string, workflowId: string) {
  return apiRequest<{
    id: string;
    workspaceId: string;
    workflowId: string;
    title: string;
    inputName: string;
    workflow: { name: string };
  }>(`${root(workspaceId)}/conversations`, {
    method: 'POST',
    body: JSON.stringify({ workflowId }),
  });
}

export function listAgentMessages(workspaceId: string, conversationId: string, page = 1) {
  return apiRequest<AgentPage<AgentConversationMessage>>(
    `${root(workspaceId)}/conversations/${encodeURIComponent(conversationId)}/messages?page=${page}&pageSize=50`,
  );
}

export function sendAgentMessage(
  workspaceId: string,
  conversationId: string,
  clientMessageId: string,
  content: string,
) {
  return apiRequest<{
    run: { runId: string; status: AgentRunStatus; workflowId: string };
    messages: AgentPage<AgentConversationMessage>;
  }>(`${root(workspaceId)}/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ clientMessageId, content }),
  });
}
