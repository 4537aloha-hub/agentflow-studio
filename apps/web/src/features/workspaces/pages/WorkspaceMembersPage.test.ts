import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WorkspaceMembersPage from './WorkspaceMembersPage.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const listMembersMock = vi.fn();
const addMemberMock = vi.fn();
const updateMemberMock = vi.fn();
const removeMemberMock = vi.fn();

vi.mock('@/api/workspaces', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workspaces')>();
  return {
    ...actual,
    listWorkspaceMembers: (...args: unknown[]) => listMembersMock(...args),
    addWorkspaceMember: (...args: unknown[]) => addMemberMock(...args),
    updateWorkspaceMember: (...args: unknown[]) => updateMemberMock(...args),
    removeWorkspaceMember: (...args: unknown[]) => removeMemberMock(...args),
  };
});

describe('WorkspaceMembersPage', () => {
  let pinia = createPinia();

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    listMembersMock.mockReset();
    addMemberMock.mockReset();
    updateMemberMock.mockReset();
    removeMemberMock.mockReset();
    listMembersMock.mockResolvedValue([
      {
        id: 'member-1',
        userId: 'user-1',
        email: 'owner@example.test',
        displayName: 'Owner',
        role: 'owner',
        createdAt: '2026-11-23T00:00:00.000Z',
      },
      {
        id: 'member-2',
        userId: 'user-2',
        email: 'viewer@example.test',
        displayName: 'Viewer',
        role: 'viewer',
        createdAt: '2026-11-23T00:00:00.000Z',
      },
    ]);
  });

  afterEach(() => disposePinia(pinia));

  async function mountPage(role: 'owner' | 'editor' | 'viewer') {
    const workspaceStore = useWorkspaceStore();
    workspaceStore.workspaces = [
      {
        id: 'workspace-1',
        name: '研发空间',
        slug: 'engineering',
        createdAt: '2026-11-23T00:00:00.000Z',
        role,
      },
    ];
    workspaceStore.currentWorkspaceId = 'workspace-1';
    const wrapper = mount(WorkspaceMembersPage, { global: { plugins: [pinia] } });
    await flushPromises();
    return wrapper;
  }

  it('shows member-management controls only to an owner', async () => {
    const ownerPage = await mountPage('owner');
    expect(ownerPage.find('.member-add-form').exists()).toBe(true);
    expect(
      ownerPage.find('[role="combobox"][aria-label="viewer@example.test 的工作空间角色"]').exists(),
    ).toBe(true);
    ownerPage.unmount();

    const viewerPage = await mountPage('viewer');
    expect(viewerPage.find('.member-add-form').exists()).toBe(false);
    expect(
      viewerPage
        .find('[role="combobox"][aria-label="viewer@example.test 的工作空间角色"]')
        .exists(),
    ).toBe(false);
    expect(viewerPage.text()).toContain('VIEWER');
    viewerPage.unmount();
  });
});
