import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
} from '@agentflow/workflow-schema';
import {
  LOCAL_DRAFT_DOCUMENT_VERSION,
  LOCAL_DRAFT_MAX_CHARS,
  LOCAL_DRAFT_MAX_ENTRIES,
  localDraftStorageKey,
  readLocalDraft,
  removeLocalDraft,
  writeLocalDraft,
} from './local-draft-storage';
import type { LocalDraftRecord, LocalDraftScope, StorageLike } from './local-draft-storage';

const scope: LocalDraftScope = {
  userId: 'user-1',
  workspaceId: 'workspace-1',
  workflowId: 'workflow-1',
};

function record(overrides: Partial<LocalDraftRecord> = {}): LocalDraftRecord {
  return {
    ...scope,
    editorSessionId: 'editor-tab-a',
    documentVersion: LOCAL_DRAFT_DOCUMENT_VERSION,
    baseRevision: 3,
    editedAt: '2026-11-25T00:00:00.000Z',
    definition: createEmptyWorkflowDefinition(scope.workflowId),
    layout: createEmptyWorkflowLayout(),
    ...overrides,
  };
}

function memoryStorage(): StorageLike {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

describe('local draft storage', () => {
  it('isolates local recovery copies by user, workspace, and workflow', () => {
    expect(localDraftStorageKey(scope)).not.toBe(
      localDraftStorageKey({ ...scope, userId: 'user-2' }),
    );
    expect(localDraftStorageKey(scope)).not.toBe(
      localDraftStorageKey({ ...scope, workspaceId: 'workspace-2' }),
    );
    expect(localDraftStorageKey(scope)).not.toBe(
      localDraftStorageKey({ ...scope, workflowId: 'workflow-2' }),
    );
  });

  it('round-trips only a versioned scoped draft and removes it after confirmed resolution', () => {
    const storage = memoryStorage();
    const draft = record();
    expect(writeLocalDraft(storage, draft)).toBe('stored');
    expect(readLocalDraft(storage, scope)).toEqual(draft);
    expect(readLocalDraft(storage, { ...scope, userId: 'user-2' })).toBeNull();
    expect(removeLocalDraft(storage, scope, draft.editorSessionId)).toBe(true);
    expect(readLocalDraft(storage, scope)).toBeNull();
  });

  it('does not persist over-limit content and handles unavailable storage', () => {
    const oversized = record({
      definition: {
        ...createEmptyWorkflowDefinition(scope.workflowId),
        nodes: [
          {
            id: 'large-node',
            type: 'unknown',
            definitionVersion: 1,
            config: 'x'.repeat(LOCAL_DRAFT_MAX_CHARS),
          },
        ],
      },
    });
    expect(writeLocalDraft(memoryStorage(), oversized)).toBe('too_large');
    expect(writeLocalDraft(null, record())).toBe('unavailable');
    expect(readLocalDraft(null, scope)).toBeNull();
    expect(removeLocalDraft(null, scope)).toBe(false);
  });

  it('treats corrupt or old-version cache entries as unavailable without changing them', () => {
    const storage = memoryStorage();
    storage.setItem(localDraftStorageKey(scope), '{bad-json');
    expect(readLocalDraft(storage, scope)).toBeNull();
    storage.setItem(
      localDraftStorageKey(scope),
      JSON.stringify({ ...record(), documentVersion: 99 }),
    );
    expect(readLocalDraft(storage, scope)).toBeNull();
  });

  it('keeps serialized data limited to workflow definition and layout', () => {
    const storage = memoryStorage();
    const draft = record();
    expect(writeLocalDraft(storage, draft)).toBe('stored');
    const raw = storage.getItem(localDraftStorageKey(scope, draft.editorSessionId)) ?? '';
    expect(raw).not.toContain('accessToken');
    expect(raw).not.toContain('refreshToken');
    expect(raw).not.toContain('apiKey');
  });

  it('isolates parallel editor tabs and removes only the selected recovery copy', () => {
    const storage = memoryStorage();
    const firstTab = record({ editorSessionId: 'tab-a', editedAt: '2026-11-25T00:00:00.000Z' });
    const secondTab = record({ editorSessionId: 'tab-b', editedAt: '2026-11-25T00:00:01.000Z' });
    expect(writeLocalDraft(storage, firstTab)).toBe('stored');
    expect(writeLocalDraft(storage, secondTab)).toBe('stored');
    expect(localDraftStorageKey(scope, 'tab-a')).not.toBe(localDraftStorageKey(scope, 'tab-b'));
    expect(readLocalDraft(storage, scope, 'tab-a')).toEqual(firstTab);
    expect(readLocalDraft(storage, scope)).toEqual(secondTab);
    expect(removeLocalDraft(storage, scope, 'tab-a')).toBe(true);
    expect(readLocalDraft(storage, scope)).toEqual(secondTab);
  });

  it('prunes the oldest scoped backups after reaching the entry limit', () => {
    const storage = memoryStorage();
    for (let index = 0; index <= LOCAL_DRAFT_MAX_ENTRIES; index += 1) {
      const workflowId = `workflow-${index}`;
      expect(
        writeLocalDraft(storage, {
          ...record(),
          workflowId,
          editorSessionId: `tab-${index}`,
          editedAt: new Date(Date.UTC(2026, 10, 1 + index)).toISOString(),
          definition: createEmptyWorkflowDefinition(workflowId),
        }),
      ).toBe('stored');
    }
    expect(storage.length).toBe(LOCAL_DRAFT_MAX_ENTRIES);
    expect(readLocalDraft(storage, { ...scope, workflowId: 'workflow-20' })).not.toBeNull();
    expect(readLocalDraft(storage, { ...scope, workflowId: 'workflow-0' })).toBeNull();
  });
});
