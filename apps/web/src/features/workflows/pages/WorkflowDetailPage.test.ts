import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import WorkflowDetailPage from './WorkflowDetailPage.vue';
import { getWorkflow, getWorkflowDraft, updateWorkflow } from '@/api/content';
import { useWorkspaceStore } from '@/stores/workspaces';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
} from '@agentflow/workflow-schema';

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

async function mountWorkflowPage() {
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
      role: 'editor',
    },
  ];
  const definition = createEmptyWorkflowDefinition('workflow-a');
  vi.mocked(getWorkflow).mockResolvedValue({
    id: 'workflow-a',
    workspaceId: 'workspace-a',
    applicationId: 'application-a',
    name: '流程',
    description: null,
    status: 'draft',
    draftRevision: 1,
    draftSchemaVersion: '1.0',
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
    draftDefinition: definition,
    draftLayout: createEmptyWorkflowLayout(),
    application: { id: 'application-a', name: '助手' },
  });
  vi.mocked(getWorkflowDraft).mockResolvedValue({
    workflowId: 'workflow-a',
    revision: 1,
    schemaVersion: '1.0',
    definition,
    layout: createEmptyWorkflowLayout(),
    updatedAt: '2026-11-24T00:00:00.000Z',
    updatedBy: 'user-a',
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'studio', component: { template: '<div />' } },
      {
        path: '/workflows/:workflowId/editor',
        name: 'workflow-editor',
        component: { template: '<div />' },
      },
      {
        path: '/workflows/:workflowId/versions',
        name: 'workflow-versions',
        component: { template: '<div />' },
      },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: { template: '<div />' },
      },
      {
        path: '/applications/:applicationId',
        name: 'application-detail',
        component: { template: '<div />' },
      },
    ],
  });
  await router.push('/workflows/workflow-a');
  await router.isReady();
  const wrapper = mount(WorkflowDetailPage, { global: { plugins: [pinia, router] } });
  await flushPromises();
  return { wrapper, router };
}

describe('WorkflowDetailPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows streamlined overview without raw JSON and navigates to editor and versions', async () => {
    const { wrapper, router } = await mountWorkflowPage();
    expect(wrapper.text()).toContain('r1');
    expect(wrapper.text()).toContain('返回工作室');
    expect(wrapper.find('#workflow-definition').exists()).toBe(false);

    const versionsBtn = wrapper.findAll('button').find((button) => button.text() === '版本与发布');
    expect(versionsBtn).toBeDefined();
    await versionsBtn!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('workflow-versions');

    const openEditor = wrapper
      .findAll('button')
      .find((button) => button.text() === '打开画布编辑器');
    expect(openEditor).toBeDefined();
    await openEditor!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('workflow-editor');
  });

  it('saves updated workflow metadata', async () => {
    const { wrapper } = await mountWorkflowPage();
    const definition = createEmptyWorkflowDefinition('workflow-a');
    vi.mocked(updateWorkflow).mockResolvedValue({
      id: 'workflow-a',
      workspaceId: 'workspace-a',
      applicationId: 'application-a',
      name: '新名称',
      description: '简介说明',
      status: 'draft',
      draftRevision: 1,
      draftSchemaVersion: '1.0',
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
      draftDefinition: definition,
      draftLayout: createEmptyWorkflowLayout(),
      application: { id: 'application-a', name: '助手' },
    });

    await wrapper.get('input[type="text"]').setValue('新名称');
    await wrapper.get('textarea').setValue('简介说明');
    await wrapper.get('form.detail-form').trigger('submit');
    await flushPromises();

    expect(updateWorkflow).toHaveBeenCalledWith('workspace-a', 'workflow-a', {
      name: '新名称',
      description: '简介说明',
    });
    expect(wrapper.text()).toContain('工作流信息已保存。');
  });
});
