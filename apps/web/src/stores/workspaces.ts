import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { WorkspaceSummary } from '@agentflow/shared-types';
import { createWorkspace as createWorkspaceRequest, listWorkspaces } from '@/api/workspaces';

export const useWorkspaceStore = defineStore('workspaces', () => {
  const workspaces = ref<WorkspaceSummary[]>([]);
  const currentWorkspaceId = ref<string | null>(null);
  const isLoading = ref(false);
  const hasLoaded = ref(false);
  const error = ref<string | null>(null);
  const currentWorkspace = computed(
    () => workspaces.value.find((workspace) => workspace.id === currentWorkspaceId.value) ?? null,
  );

  let version = 0;
  let accountId: string | undefined;

  function tabSelection(value?: string): string | null {
    if (!accountId) return null;
    try {
      const key = `agentflow.workspace.${accountId}`;
      if (value !== undefined) sessionStorage.setItem(key, value);
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }

  async function load(userId = accountId): Promise<void> {
    if (accountId !== userId) {
      reset();
      accountId = userId;
    }
    const request = ++version;
    isLoading.value = true;
    error.value = null;
    try {
      const entries = await listWorkspaces();
      if (request !== version) return;
      const preferred = currentWorkspaceId.value ?? tabSelection();
      workspaces.value = entries;
      currentWorkspaceId.value = entries.some((workspace) => workspace.id === preferred)
        ? preferred
        : (entries[0]?.id ?? null);
      hasLoaded.value = true;
    } catch {
      if (request !== version) return;
      error.value = '无法读取工作空间，请重试。';
      throw new Error(error.value);
    } finally {
      if (request === version) isLoading.value = false;
    }
  }

  function select(workspaceId: string, remember = true): boolean {
    if (!workspaces.value.some((workspace) => workspace.id === workspaceId)) return false;
    currentWorkspaceId.value = workspaceId;
    if (remember) tabSelection(workspaceId);
    return true;
  }

  async function create(name: string): Promise<WorkspaceSummary> {
    const workspace = await createWorkspaceRequest(name);
    workspaces.value = [...workspaces.value, workspace];
    currentWorkspaceId.value = workspace.id;
    return workspace;
  }

  function updateLocal(updated: Partial<WorkspaceSummary> & { id: string }): void {
    workspaces.value = workspaces.value.map((entry) =>
      entry.id === updated.id ? { ...entry, ...updated } : entry,
    );
  }

  function removeLocal(workspaceId: string): WorkspaceSummary | null {
    const remaining = workspaces.value.filter((entry) => entry.id !== workspaceId);
    workspaces.value = remaining;
    if (currentWorkspaceId.value === workspaceId) {
      const next = remaining[0] ?? null;
      currentWorkspaceId.value = next?.id ?? null;
      if (next) tabSelection(next.id);
      return next;
    }
    return currentWorkspace.value;
  }

  function reset(): void {
    ++version;
    accountId = undefined;
    workspaces.value = [];
    currentWorkspaceId.value = null;
    error.value = null;
    isLoading.value = false;
    hasLoaded.value = false;
  }

  return {
    workspaces,
    currentWorkspaceId,
    currentWorkspace,
    isLoading,
    hasLoaded,
    error,
    load,
    select,
    create,
    updateLocal,
    removeLocal,
    reset,
  };
});
