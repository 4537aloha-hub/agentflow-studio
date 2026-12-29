import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ApplicationListPage from './ApplicationListPage.vue';
import { createApplication, listApplications } from '@/api/content';
import { useWorkspaceStore } from '@/stores/workspaces';

vi.mock('@/api/content', () => ({
  listApplications: vi.fn(),
  createApplication: vi.fn(),
  getApplication: vi.fn(),
  updateApplication: vi.fn(),
  archiveApplication: vi.fn(),
  getWorkspaceContentSummary: vi.fn(),
  listWorkflows: vi.fn(),
  listApplicationWorkflows: vi.fn(),
  createWorkflow: vi.fn(),
  getWorkflow: vi.fn(),
  updateWorkflow: vi.fn(),
  getWorkflowDraft: vi.fn(),
  saveWorkflowDraft: vi.fn(),
  copyWorkflow: vi.fn(),
  archiveWorkflow: vi.fn(),
}));

async function mountPage() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspace = useWorkspaceStore(pinia);
  workspace.currentWorkspaceId = 'workspace-a';
  workspace.workspaces = [
    {
      id: 'workspace-a',
      name: '研发空间',
      slug: 'dev',
      createdAt: '2026-11-24T00:00:00.000Z',
      role: 'owner',
    },
  ];
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/applications', component: { template: '<div />' } },
      { path: '/applications/:applicationId', component: { template: '<div />' } },
    ],
  });
  await router.push('/applications');
  await router.isReady();
  const wrapper = mount(ApplicationListPage, {
    global: { plugins: [pinia, router], stubs: { teleport: true } },
  });
  await new Promise((resolve) => window.setTimeout(resolve, 2));
  await flushPromises();
  return wrapper;
}

describe('ApplicationListPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the API-backed empty state', async () => {
    vi.mocked(listApplications).mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0 });
    const wrapper = await mountPage();
    expect(wrapper.text()).toContain('还没有应用');
    expect(listApplications).toHaveBeenCalledWith(
      'workspace-a',
      expect.objectContaining({ status: 'active' }),
    );
  });

  it('validates and submits creation once, then reloads persisted data', async () => {
    vi.mocked(listApplications).mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0 });
    vi.mocked(createApplication).mockResolvedValue({
      id: 'application-a',
      workspaceId: 'workspace-a',
      name: '客服助手',
      slug: 'customer',
      description: null,
      archivedAt: null,
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    });
    const wrapper = await mountPage();
    await wrapper.get('.app-create-btn').trigger('click');
    await wrapper.get('input[maxlength="160"]').setValue('客服助手');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(createApplication).toHaveBeenCalledWith('workspace-a', { name: '客服助手' });
    expect(listApplications).toHaveBeenCalledTimes(2);
    expect(wrapper.find('dialog').exists()).toBe(false);
  });

  it('applies debounced name search and archived status filters', async () => {
    vi.mocked(listApplications).mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0 });
    const wrapper = await mountPage();
    await wrapper.get('input[type="search"]').setValue('客服');
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    await flushPromises();
    expect(listApplications).toHaveBeenLastCalledWith(
      'workspace-a',
      expect.objectContaining({ search: '客服', status: 'active' }),
    );
    await wrapper.get('button[aria-label="应用状态筛选"]').trigger('click');
    const archivedOption = wrapper
      .findAll('[role="option"]')
      .find((option) => option.text().includes('已归档'));
    expect(archivedOption).toBeDefined();
    await archivedOption!.trigger('click');
    await new Promise((resolve) => window.setTimeout(resolve, 2));
    await flushPromises();
    expect(listApplications).toHaveBeenLastCalledWith(
      'workspace-a',
      expect.objectContaining({ search: '客服', status: 'archived' }),
    );
  });

  it('shows a useful error with a retry control when list loading fails', async () => {
    vi.mocked(listApplications)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0 });
    const wrapper = await mountPage();
    expect(wrapper.text()).toContain('应用列表加载失败');
    await wrapper.get('.error-state button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('还没有应用');
  });
});
