import type {
  ModelProfileListResponse,
  ModelProfileRecord,
  ModelProfileTestResult,
  ModelProviderType,
} from '@agentflow/shared-types';
import { apiRequest } from './http';

export interface CreateModelProfilePayload {
  profileKey: string;
  name: string;
  provider: ModelProviderType;
  model: string;
  baseUrl?: string | null;
  apiKey?: string;
  temperatureMode?: 'send' | 'omit';
  tokenParameter?: 'max_completion_tokens' | 'max_tokens';
  timeoutMs?: number;
  toolCallingSupported?: boolean;
  inputPricePerMillionUsd?: number | null;
  outputPricePerMillionUsd?: number | null;
  isDefault?: boolean;
  enabled?: boolean;
}

export interface UpdateModelProfilePayload {
  name?: string;
  provider?: ModelProviderType;
  model?: string;
  baseUrl?: string | null;
  apiKey?: string;
  clearApiKey?: boolean;
  temperatureMode?: 'send' | 'omit';
  tokenParameter?: 'max_completion_tokens' | 'max_tokens';
  timeoutMs?: number;
  toolCallingSupported?: boolean;
  inputPricePerMillionUsd?: number | null;
  outputPricePerMillionUsd?: number | null;
  isDefault?: boolean;
  enabled?: boolean;
}

export interface TestModelConnectionPayload {
  profileId?: string;
  provider: ModelProviderType;
  model: string;
  baseUrl?: string | null;
  apiKey?: string;
  timeoutMs?: number;
}

export function listModelProfiles(workspaceId: string): Promise<ModelProfileListResponse> {
  return apiRequest<ModelProfileListResponse>(
    `/workspaces/${encodeURIComponent(workspaceId)}/model-profiles`,
  );
}

export function createModelProfile(
  workspaceId: string,
  payload: CreateModelProfilePayload,
): Promise<ModelProfileRecord> {
  return apiRequest<ModelProfileRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/model-profiles`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function updateModelProfile(
  workspaceId: string,
  profileId: string,
  payload: UpdateModelProfilePayload,
): Promise<ModelProfileRecord> {
  return apiRequest<ModelProfileRecord>(
    `/workspaces/${encodeURIComponent(workspaceId)}/model-profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function deleteModelProfile(workspaceId: string, profileId: string): Promise<void> {
  return apiRequest<void>(
    `/workspaces/${encodeURIComponent(workspaceId)}/model-profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function testModelProfile(
  workspaceId: string,
  profileId: string,
): Promise<ModelProfileTestResult> {
  return apiRequest<ModelProfileTestResult>(
    `/workspaces/${encodeURIComponent(workspaceId)}/model-profiles/${encodeURIComponent(profileId)}/test`,
    {
      method: 'POST',
    },
  );
}

export function testModelConnectionDraft(
  workspaceId: string,
  payload: TestModelConnectionPayload,
): Promise<ModelProfileTestResult> {
  return apiRequest<ModelProfileTestResult>(
    `/workspaces/${encodeURIComponent(workspaceId)}/model-profiles/test-connection`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}
