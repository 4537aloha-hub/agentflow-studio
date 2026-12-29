import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
} from '@agentflow/workflow-schema';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import { getWorkflow, getWorkflowDraft, saveWorkflowDraft } from '@/api/content';
import type { WorkflowDraftRecord, WorkflowRecord } from '@/api/content';
import { END_NODE_TYPE, START_NODE_TYPE } from '@agentflow/node-contracts';
import { useWorkspaceStore } from '@/stores/workspaces';
import { useAuthStore } from '@/stores/auth';
import WorkflowCanvas from '../components/WorkflowCanvas.vue';
import WorkflowEditorPage from './WorkflowEditorPage.vue';
import { PLACEHOLDER_NODE_TYPE } from '../canvas/types';

vi.mock('@/api/content', () => ({
  getWorkflow: vi.fn(),
  getWorkflowDraft: vi.fn(),
  saveWorkflowDraft: vi.fn(),
}));

function record(id: string, status: WorkflowRecord['status'] = 'draft'): WorkflowRecord {
  return {
    id,
    workspaceId: 'workspace-a',
    applicationId: 'application-a',
    name: `流程 ${id}`,
    description: null,
    status,
    draftRevision: 1,
    draftSchemaVersion: '1.0',
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
    draftDefinition: createEmptyWorkflowDefinition(id),
    draftLayout: createEmptyWorkflowLayout(),
    application: { id: 'application-a', name: '应用', archivedAt: null },
  };
}

function draft(id: string, nodes: WorkflowDefinition['nodes'] = []): WorkflowDraftRecord {
  const definition = createEmptyWorkflowDefinition(id);
  definition.nodes = nodes;
  return {
    workflowId: id,
    revision: 3,
    schemaVersion: '1.0',
    definition,
    layout: createEmptyWorkflowLayout(),
    updatedAt: '2026-11-24T00:00:00.000Z',
    updatedBy: 'user-a',
  };
}

async function mountEditor(
  role: 'owner' | 'editor' | 'viewer' = 'editor',
  workflowId = 'workflow-a',
  options: { query?: Record<string, string>; currentWorkspaceId?: string } = {},
) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const workspace = useWorkspaceStore(pinia);
  const auth = useAuthStore(pinia);
  auth.user = { id: 'user-a', email: 'editor@example.test', displayName: 'Editor' };
  auth.initialized = true;
  workspace.currentWorkspaceId = options.currentWorkspaceId ?? 'workspace-a';
  workspace.hasLoaded = true;
  workspace.workspaces = [
    {
      id: 'workspace-a',
      name: '研发空间',
      slug: 'dev',
      createdAt: '2026-11-24T00:00:00.000Z',
      role,
    },
    {
      id: 'workspace-b',
      name: '其他空间',
      slug: 'other',
      createdAt: '2026-11-24T00:00:00.000Z',
      role: 'owner',
    },
  ];
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/workflows/:workflowId/editor',
        name: 'workflow-editor-test',
        component: WorkflowEditorPage,
      },
      { path: '/workflows', name: 'workflows', component: { template: '<div />' } },
    ],
  });
  await router.push({
    name: 'workflow-editor-test',
    params: { workflowId },
    ...(options.query ? { query: options.query } : {}),
  });
  await router.isReady();
  const wrapper = mount(WorkflowEditorPage, {
    global: {
      plugins: [pinia, router],
      stubs: {
        WorkflowCanvas: {
          props: ['nodes', 'edges', 'viewport', 'canEdit'],
          emits: [
            'update:nodes',
            'update:edges',
            'update:viewport',
            'createNode',
            'nodeDragStart',
            'nodeDragStop',
          ],
          template: '<div class="workflow-canvas-stub" />',
        },
      },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

describe('WorkflowEditorPage', () => {
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getWorkflow).mockImplementation(async (_workspaceId, id) => record(id));
    vi.mocked(getWorkflowDraft).mockImplementation(async (_workspaceId, id) => draft(id));
    vi.mocked(saveWorkflowDraft).mockImplementation(async (_workspaceId, id, input) => ({
      ...draft(id),
      revision: input.expectedRevision + 1,
      definition: input.definition,
      layout: input.layout,
    }));
  });

  it('loads the real workflow and its versioned draft without marking it dirty', async () => {
    const { wrapper } = await mountEditor();
    expect(getWorkflow).toHaveBeenCalledWith('workspace-a', 'workflow-a');
    expect(getWorkflowDraft).toHaveBeenCalledWith('workspace-a', 'workflow-a');
    expect(wrapper.text()).toContain('流程 workflow-a');
    expect(wrapper.text()).toContain('修订 3');
    expect(wrapper.text()).toContain('已保存');
    expect(wrapper.findComponent(WorkflowCanvas).props('nodes')).toEqual([]);
    wrapper.unmount();
  });

  it('shows an API failure and exposes a working retry action', async () => {
    vi.mocked(getWorkflow).mockRejectedValueOnce(new Error('not found'));
    const { wrapper } = await mountEditor();
    expect(wrapper.text()).toContain('not found');
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(getWorkflow).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('修订 3');
    wrapper.unmount();
  });

  it('keeps viewer controls read-only while allowing canvas inspection', async () => {
    const { wrapper } = await mountEditor('viewer');
    const palette = wrapper.findComponent({ name: 'NodePalette' });
    expect(palette.props('canEdit')).toBe(false);
    expect(wrapper.findComponent(WorkflowCanvas).props('canEdit')).toBe(false);
    expect(wrapper.text()).toContain('只读');
    expect(
      wrapper
        .findAll('.editor-palette__item')
        .every((item) => item.attributes('disabled') !== undefined),
    ).toBe(true);
    wrapper.unmount();
  });

  it('restores the explicitly scoped workspace from the editor URL', async () => {
    const { wrapper } = await mountEditor('viewer', 'workflow-a', {
      currentWorkspaceId: 'workspace-b',
      query: { workspaceId: 'workspace-a', runId: 'run-a' },
    });
    const workspace = useWorkspaceStore();
    expect(workspace.currentWorkspaceId).toBe('workspace-a');
    expect(getWorkflow).toHaveBeenCalledWith('workspace-a', 'workflow-a');
    expect(getWorkflowDraft).toHaveBeenCalledWith('workspace-a', 'workflow-a');
    expect(wrapper.findComponent(WorkflowCanvas).props('canEdit')).toBe(false);
    wrapper.unmount();
  });

  it('clears the previous workflow temporary canvas state when switching workflows', async () => {
    vi.mocked(getWorkflowDraft).mockImplementation(async (_workspaceId, id) =>
      draft(
        id,
        id === 'workflow-a'
          ? [
              {
                id: 'node-a',
                type: PLACEHOLDER_NODE_TYPE,
                definitionVersion: 1,
                config: { name: 'A' },
              },
            ]
          : [],
      ),
    );
    const { wrapper, router } = await mountEditor();
    expect(wrapper.findComponent(WorkflowCanvas).props('nodes')).toHaveLength(1);
    await router.push({ name: 'workflow-editor-test', params: { workflowId: 'workflow-b' } });
    await flushPromises();
    expect(wrapper.findComponent(WorkflowCanvas).props('nodes')).toEqual([]);
    expect(wrapper.text()).toContain('流程 workflow-b');
    wrapper.unmount();
  });

  it('presents mobile viewing mode and prevents editing palette actions', async () => {
    const previousWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const { wrapper } = await mountEditor('owner');
    expect(wrapper.text()).toContain('窄屏下画布为只读查看模式');
    expect(wrapper.findComponent(WorkflowCanvas).props('canEdit')).toBe(false);
    wrapper.unmount();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
  });

  it('opens graph diagnostics and can remove an invalid historical edge locally', async () => {
    const storedDraft = draft('workflow-a', [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      { id: 'end', type: END_NODE_TYPE, definitionVersion: 1, config: { name: 'End' } },
    ]);
    storedDraft.definition.edges = [
      { id: 'valid', source: 'start', sourcePort: 'output', target: 'end', targetPort: 'input' },
      {
        id: 'broken',
        source: 'deleted-node',
        sourcePort: 'output',
        target: 'end',
        targetPort: 'input',
      },
    ];
    vi.mocked(getWorkflowDraft).mockResolvedValue(storedDraft);
    const { wrapper } = await mountEditor();

    await wrapper.get('.editor-button--check').trigger('click');
    expect(wrapper.text()).toContain('EDGE_SOURCE_NOT_FOUND');
    expect(wrapper.text()).toContain('未在画布渲染无效连线（原数据已保留）：broken');
    const removeBrokenEdge = wrapper.find('[aria-label="移除问题连线 broken"]');
    expect(removeBrokenEdge.exists()).toBe(true);
    await removeBrokenEdge.trigger('click');

    expect(wrapper.text()).not.toContain('EDGE_SOURCE_NOT_FOUND');
    expect(wrapper.text()).toContain('当前图结构通过静态检查');
    expect(wrapper.text()).toContain('未保存');
    wrapper.unmount();
  });

  it('automatically saves a canvas edit after the default 10s interval and updates its revision', async () => {
    vi.useFakeTimers();
    const { wrapper } = await mountEditor();
    const canvas = wrapper.findComponent(WorkflowCanvas);
    canvas.vm.$emit('createNode', 'core.template', { x: 80, y: 120 });
    await flushPromises();
    expect(wrapper.text()).toContain('未保存');

    await vi.advanceTimersByTimeAsync(10_000);
    await flushPromises();
    expect(saveWorkflowDraft).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveWorkflowDraft).mock.calls[0]?.[2].expectedRevision).toBe(3);
    expect(vi.mocked(saveWorkflowDraft).mock.calls[0]?.[3]?.signal).toBeInstanceOf(AbortSignal);
    expect(wrapper.text()).toContain('修订 4');
    expect(wrapper.text()).toContain('已保存');
    wrapper.unmount();
    vi.useRealTimers();
  });

  it('waits for node drag to finish before scheduling an autosave', async () => {
    vi.useFakeTimers();
    const storedDraft = draft('workflow-a', [
      { id: 'node-a', type: PLACEHOLDER_NODE_TYPE, definitionVersion: 1, config: { name: 'A' } },
    ]);
    vi.mocked(getWorkflowDraft).mockResolvedValue(storedDraft);
    const { wrapper } = await mountEditor();
    const canvas = wrapper.findComponent(WorkflowCanvas);
    const original = canvas.props('nodes')[0];
    expect(original).toBeDefined();
    const originalPosition = {
      x: original?.position.x ?? 0,
      y: original?.position.y ?? 0,
    };

    canvas.vm.$emit('nodeDragStart');
    canvas.vm.$emit('update:nodes', [
      {
        ...original,
        position: { x: originalPosition.x + 120, y: originalPosition.y + 80 },
      },
    ]);
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1500);
    expect(saveWorkflowDraft).not.toHaveBeenCalled();

    canvas.vm.$emit('nodeDragStop');
    await vi.advanceTimersByTimeAsync(10_000);
    await flushPromises();
    expect(saveWorkflowDraft).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveWorkflowDraft).mock.calls[0]?.[2].layout.positions['node-a']).toEqual({
      x: originalPosition.x + 120,
      y: originalPosition.y + 80,
    });
    wrapper.unmount();
    vi.useRealTimers();
  });

  it('opens settings modal, persists auto-save interval, and saves immediately on Ctrl+S', async () => {
    vi.useFakeTimers();
    const { wrapper } = await mountEditor();
    await wrapper.get('[aria-label="工作流设置"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('工作流设置');
    expect(document.body.textContent).toContain('每 10 秒');

    const closePreset = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '关闭',
    );
    expect(closePreset).toBeDefined();
    closePreset!.click();
    await flushPromises();
    expect(window.localStorage.getItem('agentflow:autosave-interval-sec')).toBe('0');
    expect(document.body.textContent).toContain('仅通过点击顶栏保存状态或 Ctrl+S 保存');

    const canvas = wrapper.findComponent(WorkflowCanvas);
    canvas.vm.$emit('createNode', 'core.template', { x: 80, y: 120 });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(saveWorkflowDraft).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }),
    );
    await flushPromises();
    expect(saveWorkflowDraft).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('已保存');
    wrapper.unmount();
    vi.useRealTimers();
  });

  it('offers an explicit choice before recovering a scoped local draft', async () => {
    const localDefinition = createEmptyWorkflowDefinition('workflow-a');
    localDefinition.nodes = [
      {
        id: 'local-node',
        type: PLACEHOLDER_NODE_TYPE,
        definitionVersion: 1,
        config: { name: '本地' },
      },
    ];
    const { writeLocalDraft } = await import('../persistence/local-draft-storage');
    writeLocalDraft(window.localStorage, {
      userId: 'user-a',
      workspaceId: 'workspace-a',
      workflowId: 'workflow-a',
      editorSessionId: 'recovery-tab',
      documentVersion: 1,
      baseRevision: 3,
      editedAt: '2026-11-25T00:00:00.000Z',
      definition: localDefinition,
      layout: createEmptyWorkflowLayout(),
    });
    const { wrapper } = await mountEditor();
    expect(wrapper.text()).toContain('发现未同步的本地草稿');
    expect(wrapper.findComponent(WorkflowCanvas).props('nodes')).toEqual([]);

    await wrapper.get('.editor-recovery__actions button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('未保存');
    expect(wrapper.findComponent(WorkflowCanvas).props('nodes')).toHaveLength(1);
    wrapper.unmount();
  });
});
