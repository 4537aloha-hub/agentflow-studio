import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ApplicationDetailPage from './ApplicationDetailPage.vue';
import {
  archiveApplication,
  getApplication,
  listApplicationWorkflows,
  updateApplication,
} from '@/api/content';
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

const application = {
  id: 'app-a',
  workspaceId: 'workspace-a',
  name: '客服助手',
  slug: 'support',
  description: '原描述',
  archivedAt: null,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
};

async function mountPage(role: 'owner' | 'editor' | 'viewer' = 'owner') {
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
      role,
    },
  ];
  vi.mocked(getApplication).mockResolvedValue(application);
  vi.mocked(listApplicationWorkflows).mockResolvedValue({
    items: [],
    page: 1,
    pageSize: 100,
    total: 0,
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/applications/:applicationId',
        name: 'application-detail',
        component: { template: '<div />' },
      },
      { path: '/applications', name: 'applications', component: { template: '<div />' } },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: { template: '<div />' },
      },
    ],
  });
  await router.push('/applications/app-a');
  await router.isReady();
  const wrapper = mount(ApplicationDetailPage, { global: { plugins: [pinia, router] } });
  await flushPromises();
  return { wrapper, router };
}

describe('ApplicationDetailPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submits updated application information to the API', async () => {
    vi.mocked(updateApplication).mockResolvedValue({
      ...application,
      name: '更新后的助手',
      description: '新描述',
    });
    const { wrapper } = await mountPage('editor');
    await wrapper.get('input[maxlength="160"]').setValue('更新后的助手');
    await wrapper.get('textarea').setValue('新描述');
    const save = wrapper.findAll('button').find((button) => button.text() === '保存信息');
    if (!save) throw new Error('Application save button is missing.');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(updateApplication).toHaveBeenCalledWith('workspace-a', 'app-a', {
      name: '更新后的助手',
      description: '新描述',
    });
  });

  it('requires archive confirmation and returns to the application list', async () => {
    vi.mocked(archiveApplication).mockResolvedValue({
      ...application,
      archivedAt: '2026-11-24T01:00:00.000Z',
    });
    const { useConfirm } = await import('@/composables/useConfirm');
    const { state, resolveConfirm } = useConfirm();
    const { wrapper, router } = await mountPage();
    await wrapper.get('.button--danger').trigger('click');
    await flushPromises();
    expect(state.open).toBe(true);
    resolveConfirm(true);
    await flushPromises();
    expect(archiveApplication).toHaveBeenCalledWith('workspace-a', 'app-a');
    expect(router.currentRoute.value.name).toBe('applications');
  });

  it('shows read-only state for viewers', async () => {
    const { wrapper } = await mountPage('viewer');
    expect(wrapper.get('input[maxlength="160"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('当前角色为只读');
    expect(wrapper.find('.button--danger').exists()).toBe(false);
  });
});
