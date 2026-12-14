import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceStore } from './workspaces';

const listWorkspacesMock = vi.fn();
const createWorkspaceMock = vi.fn();

vi.mock('@/api/workspaces', () => ({
  listWorkspaces: (...args: unknown[]) => listWorkspacesMock(...args),
  createWorkspace: (...args: unknown[]) => createWorkspaceMock(...args),
}));

describe('workspace store', () => {
  let pinia = createPinia();

  beforeEach(() => {
    sessionStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
    listWorkspacesMock.mockReset();
    createWorkspaceMock.mockReset();
  });

  afterEach(() => disposePinia(pinia));

  it('loads only server-provided workspaces and switches the selected context', async () => {
    listWorkspacesMock.mockResolvedValue([
      {
        id: 'workspace-a',
        name: 'Alpha',
        slug: 'alpha',
        createdAt: '2026-11-23T00:00:00.000Z',
        role: 'owner',
      },
      {
        id: 'workspace-b',
        name: 'Beta',
        slug: 'beta',
        createdAt: '2026-11-23T00:00:00.000Z',
        role: 'viewer',
      },
    ]);

    const store = useWorkspaceStore();
    await store.load();

    expect(store.currentWorkspaceId).toBe('workspace-a');
    expect(store.currentWorkspace?.role).toBe('owner');
    expect(store.select('workspace-b')).toBe(true);
    expect(store.currentWorkspace?.name).toBe('Beta');
    expect(store.select('workspace-not-authorized')).toBe(false);
    expect(store.currentWorkspaceId).toBe('workspace-b');
  });

  it('selects a newly created workspace using the API response', async () => {
    createWorkspaceMock.mockResolvedValue({
      id: 'workspace-new',
      name: 'New Team',
      slug: 'new-team',
      createdAt: '2026-11-23T00:00:00.000Z',
      role: 'owner',
    });

    const store = useWorkspaceStore();
    const created = await store.create('New Team');

    expect(created.id).toBe('workspace-new');
    expect(store.currentWorkspaceId).toBe('workspace-new');
  });

  it('restores a tab selection only for the same account and confirmed membership', async () => {
    const entries = [
      { id: 'a', name: 'Default', slug: 'default', createdAt: '', role: 'owner' },
      { id: 'b', name: 'Secondary', slug: 'secondary', createdAt: '', role: 'editor' },
    ];
    listWorkspacesMock.mockResolvedValue(entries);
    const store = useWorkspaceStore();
    await store.load('first-account');
    store.select('b');
    store.reset();
    await store.load('second-account');
    expect(store.currentWorkspaceId).toBe('a');
    await store.load('first-account');
    expect(store.currentWorkspaceId).toBe('b');
    listWorkspacesMock.mockResolvedValue(entries.slice(0, 1));
    await store.load();
    expect(store.currentWorkspaceId).toBe('a');
  });

  it('ignores a previous account membership response after switching accounts', async () => {
    let resolveOld!: (value: unknown) => void;
    const old = new Promise<unknown>((resolve) => {
      resolveOld = resolve;
    });
    listWorkspacesMock
      .mockReturnValueOnce(old)
      .mockResolvedValueOnce([
        { id: 'new', name: 'New', slug: 'new', createdAt: '', role: 'owner' },
      ]);
    const store = useWorkspaceStore();
    const first = store.load('previous');
    await store.load('current');
    resolveOld([{ id: 'old', name: 'Old', slug: 'old', createdAt: '', role: 'viewer' }]);
    await first;
    expect(store.currentWorkspaceId).toBe('new');
    expect(store.workspaces.map(({ id }) => id)).toEqual(['new']);
  });
});
