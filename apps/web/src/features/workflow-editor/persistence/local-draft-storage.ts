import type { WorkflowDefinition, WorkflowDraftLayout } from '@agentflow/workflow-schema';

export const LOCAL_DRAFT_DOCUMENT_VERSION = 1 as const;
export const LOCAL_DRAFT_MAX_CHARS = 2_000_000;
export const LOCAL_DRAFT_MAX_ENTRIES = 20;
export const LOCAL_DRAFT_MAX_TOTAL_CHARS = 8_000_000;

export interface LocalDraftScope {
  userId: string;
  workspaceId: string;
  workflowId: string;
}

export interface LocalDraftRecord extends LocalDraftScope {
  editorSessionId: string;
  documentVersion: typeof LOCAL_DRAFT_DOCUMENT_VERSION;
  baseRevision: number;
  editedAt: string;
  definition: WorkflowDefinition;
  layout: WorkflowDraftLayout;
}

export interface StorageLike {
  readonly length?: number;
  key?(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type LocalDraftWriteResult = 'stored' | 'too_large' | 'unavailable';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseScopedRecord(value: unknown, scope: LocalDraftScope): LocalDraftRecord | null {
  if (!isRecord(value)) return null;
  const editorSessionId =
    typeof value.editorSessionId === 'string' && value.editorSessionId.length > 0
      ? value.editorSessionId
      : 'legacy';
  if (
    value.documentVersion === LOCAL_DRAFT_DOCUMENT_VERSION &&
    value.userId === scope.userId &&
    value.workspaceId === scope.workspaceId &&
    value.workflowId === scope.workflowId &&
    Number.isSafeInteger(value.baseRevision) &&
    (value.baseRevision as number) >= 1 &&
    typeof value.editedAt === 'string' &&
    isRecord(value.definition) &&
    isRecord(value.layout)
  ) {
    return { ...value, editorSessionId } as unknown as LocalDraftRecord;
  }
  return null;
}

export function localDraftStorageKey(scope: LocalDraftScope, editorSessionId?: string): string {
  const parts = [
    'agentflow',
    'workflow-draft',
    `v${LOCAL_DRAFT_DOCUMENT_VERSION}`,
    encodeURIComponent(scope.userId),
    encodeURIComponent(scope.workspaceId),
    encodeURIComponent(scope.workflowId),
  ];
  if (editorSessionId) parts.push(encodeURIComponent(editorSessionId));
  return parts.join(':');
}

export function readLocalDraft(
  storage: StorageLike | null,
  scope: LocalDraftScope,
  preferredEditorSessionId?: string,
): LocalDraftRecord | null {
  if (!storage) return null;
  try {
    const records: LocalDraftRecord[] = [];
    const prefix = `${localDraftStorageKey(scope)}:`;
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const raw = storage.getItem(key);
        if (!raw || raw.length > LOCAL_DRAFT_MAX_CHARS) continue;
        try {
          const parsed: unknown = JSON.parse(raw);
          const record = parseScopedRecord(parsed, scope);
          if (record) records.push(record);
        } catch {
          // Ignore a corrupt entry while keeping other scoped recovery copies discoverable.
        }
      }
    }

    const legacyRaw = storage.getItem(localDraftStorageKey(scope));
    if (legacyRaw && legacyRaw.length <= LOCAL_DRAFT_MAX_CHARS) {
      try {
        const legacy = parseScopedRecord(JSON.parse(legacyRaw), scope);
        if (legacy) records.push(legacy);
      } catch {
        // Keep looking at the tab-scoped entries if a legacy value is corrupt.
      }
    }

    const selected =
      records.find((record) => record.editorSessionId === preferredEditorSessionId) ??
      records.sort((left, right) => Date.parse(right.editedAt) - Date.parse(left.editedAt))[0];
    return selected ? structuredClone(selected) : null;
  } catch {
    return null;
  }
}

export function writeLocalDraft(
  storage: StorageLike | null,
  record: LocalDraftRecord,
): LocalDraftWriteResult {
  if (!storage) return 'unavailable';
  try {
    const value = JSON.stringify(record);
    if (value.length > LOCAL_DRAFT_MAX_CHARS) return 'too_large';
    const currentKey = localDraftStorageKey(record, record.editorSessionId);
    storage.setItem(currentKey, value);
    pruneLocalDrafts(storage, currentKey);
    return 'stored';
  } catch {
    return 'unavailable';
  }
}

function pruneLocalDrafts(storage: StorageLike, currentKey: string): void {
  if (typeof storage.length !== 'number' || typeof storage.key !== 'function') return;
  const prefix = `agentflow:workflow-draft:v${LOCAL_DRAFT_DOCUMENT_VERSION}:`;
  const entries: Array<{ key: string; size: number; editedAt: number }> = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    let editedAt = 0;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed) && typeof parsed.editedAt === 'string') {
        const timestamp = Date.parse(parsed.editedAt);
        if (Number.isFinite(timestamp)) editedAt = timestamp;
      }
    } catch {
      // Corrupt entries cannot be restored and are treated as oldest if capacity pruning is needed.
      editedAt = 0;
    }
    entries.push({ key, size: raw.length, editedAt });
  }

  entries.sort((left, right) => {
    if (left.key === currentKey) return -1;
    if (right.key === currentKey) return 1;
    return right.editedAt - left.editedAt;
  });
  let kept = 0;
  let total = 0;
  for (const entry of entries) {
    if (kept < LOCAL_DRAFT_MAX_ENTRIES && total + entry.size <= LOCAL_DRAFT_MAX_TOTAL_CHARS) {
      kept += 1;
      total += entry.size;
    } else if (entry.key !== currentKey) {
      storage.removeItem(entry.key);
    }
  }
}

export function removeLocalDraft(
  storage: StorageLike | null,
  scope: LocalDraftScope,
  editorSessionId = 'legacy',
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(localDraftStorageKey(scope, editorSessionId));
    return true;
  } catch {
    return false;
  }
}
