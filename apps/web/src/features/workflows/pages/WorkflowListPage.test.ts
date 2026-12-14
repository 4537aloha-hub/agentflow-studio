import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WorkflowListPage from './WorkflowListPage.vue';
import { createWorkflow, listApplications, listWorkflows } from '@/api/content';
import { useWorkspaceStore } from '@/stores/workspaces';

vi.mock('@/api/content', () => ({
  listApplications: vi.fn(),
  listWorkflows: vi.fn(),
  listApplicationWorkflows: vi.fn(),
  createWorkflow: vi.fn(),
  getWorkflow: vi.fn(),
  updateWorkflow: vi.fn(),
  getWorkflowDraft: vi.fn(),
  saveWorkflowDraft: vi.fn(),
  copyWorkflow: vi.fn(),
  archiveWorkflow: vi.fn(),
  getApplication: vi.fn(),
  createApplication: vi.fn(),
  updateApplication: vi.fn(),
  archiveApplication: vi.fn(),
  getWorkspaceContentSummary: vi.fn(),
}));

const app = {
  id: 'app-a',
  workspaceId: 'workspace-a',
  name: '客服助手',
  slug: 'support',
  description: null,
  archivedAt: null,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
};

async function mountPage(role: 'owner' | 'editor' | 'viewer' = 'owner') {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspace = useWorkspaceStore(pinia);
  workspace.workspaces = [
    { id: 'workspace-a', name: '空间 A', slug: 'a', createdAt: '2026-11-24T00:00:00.000Z', role },
    {
      id: 'workspace-b',
      name: '空间 B',
      slug: 'b',
      createdAt: '2026-11-24T00:00:00.000Z',
      role: 'editor',
    },
  ];
  workspace.currentWorkspaceId = 'workspace-a';
  vi.mocked(listApplications).mockResolvedValue({ items: [app], page: 1, pageSize: 100, total: 1 });
  vi.mocked(listWorkflows).mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0 });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/workflows', name: 'workflows', component: { template: '<div />' } },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: { template: '<div />' },
      },
    ],
  });
  await router.push('/workflows');
  await router.isReady();
  const wrapper = mount(WorkflowListPage, { global: { plugins: [pinia, router] } });
  await new Promise((resolve) => window.setTimeout(resolve, 2));
  await flushPromises();
  return { wrapper, workspace, router };
}

describe('WorkflowListPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('filters by search, status and application using the active workspace', async () => {
    const { wrapper } = await mountPage();
    await wrapper.get('input[type="search"]').setValue('退款');
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    await flushPromises();
    const status = wrapper.findAll('select')[1];
    if (!status) throw new Error('Workflow status filter is missing.');
    await status.setValue('draft');
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    await flushPromises();
    expect((status.element as HTMLSelectElement).value).toBe('draft');
    expect(listWorkflows).toHaveBeenLastCalledWith(
      'workspace-a',
      expect.objectContaining({ search: '退款', status: 'draft' }),
    );
    expect(wrapper.text()).toContain('没有找到符合筛选条件');
  });

  it('reloads data after workspace switching and hides write actions for viewers', async () => {
    const { wrapper, workspace } = await mountPage('viewer');
    expect(wrapper.find('button').exists()).toBe(false);
    workspace.select('workspace-b');
    await new Promise((resolve) => window.setTimeout(resolve, 2));
    await flushPromises();
    expect(listWorkflows).toHaveBeenLastCalledWith('workspace-b', expect.any(Object));
    expect(listApplications).toHaveBeenLastCalledWith('workspace-b', expect.any(Object));
  });

  it('creates a workflow in a selected application and navigates to its detail', async () => {
    vi.mocked(createWorkflow).mockResolvedValue({
      id: 'workflow-new',
      workspaceId: 'workspace-a',
      applicationId: 'app-a',
      name: '新工作流',
      description: null,
      status: 'draft',
      draftRevision: 1,
      draftSchemaVersion: '1.0',
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
      draftDefinition: {} as never,
      draftLayout: {} as never,
      application: { id: 'app-a', name: '客服助手' },
    });
    const { wrapper, router } = await mountPage();
    await wrapper.get('.page-header__actions button').trigger('click');
    await wrapper.get('input[maxlength="160"]').setValue('新工作流');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(createWorkflow).toHaveBeenCalledWith('workspace-a', 'app-a', { name: '新工作流' });
    expect(router.currentRoute.value.name).toBe('workflow-detail');
  });
});
