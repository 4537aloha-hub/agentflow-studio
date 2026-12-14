import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import WorkflowDetailPage from './WorkflowDetailPage.vue';
import { ApiError } from '@/api/http';
import { getWorkflow, getWorkflowDraft, saveWorkflowDraft } from '@/api/content';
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
      {
        path: '/workflows/:workflowId/editor',
        name: 'workflow-editor',
        component: { template: '<div />' },
      },
      {
        path: '/workflows/:workflowId',
        name: 'workflow-detail',
        component: { template: '<div />' },
      },
      { path: '/workflows', name: 'workflows', component: { template: '<div />' } },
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

  it('shows the persisted draft revision and opens the canvas editor', async () => {
    const { wrapper, router } = await mountWorkflowPage();
    expect(wrapper.text()).toContain('修订 1');
    expect(wrapper.get<HTMLTextAreaElement>('#workflow-definition').element.value).toContain(
      '"workflowId": "workflow-a"',
    );
    const openEditor = wrapper
      .findAll('button')
      .find((button) => button.text() === '打开画布编辑器');
    if (!openEditor) throw new Error('Open editor button is missing.');
    await openEditor.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('workflow-editor');
  });

  it('rejects invalid JSON and reports optimistic revision conflicts', async () => {
    const { wrapper } = await mountWorkflowPage();
    await wrapper.get('#workflow-definition').setValue('{ invalid json');
    const firstSaveButton = wrapper
      .findAll('button')
      .find((button) => button.text() === '保存草稿');
    if (!firstSaveButton) throw new Error('Save draft button is missing.');
    await firstSaveButton.trigger('click');
    expect(wrapper.text()).toContain('JSON 格式错误');
    const definition = createEmptyWorkflowDefinition('workflow-a');
    vi.mocked(saveWorkflowDraft).mockRejectedValue(
      new ApiError('conflict', 409, 'DRAFT_REVISION_CONFLICT'),
    );
    await wrapper.get('#workflow-definition').setValue(JSON.stringify(definition, null, 2));
    const secondSaveButton = wrapper
      .findAll('button')
      .find((button) => button.text() === '保存草稿');
    if (!secondSaveButton) throw new Error('Save draft button is missing.');
    await secondSaveButton.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('保存冲突');
    await wrapper.get('.draft-feedback button').trigger('click');
    await flushPromises();
    expect(getWorkflowDraft).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('保存冲突');
    expect(saveWorkflowDraft).toHaveBeenCalledWith(
      'workspace-a',
      'workflow-a',
      expect.objectContaining({ expectedRevision: 1 }),
    );
  });
});
