import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import WorkflowVersionsPanel from './WorkflowVersionsPanel.vue';

const listWorkflowVersions = vi.fn();
const diffWorkflowVersions = vi.fn();
const publishWorkflow = vi.fn();
const rollbackWorkflowVersion = vi.fn();
const getWorkflowVersion = vi.fn();

vi.mock('@/api/content', () => ({
  listWorkflowVersions: (...args: unknown[]) => listWorkflowVersions(...args),
  diffWorkflowVersions: (...args: unknown[]) => diffWorkflowVersions(...args),
  publishWorkflow: (...args: unknown[]) => publishWorkflow(...args),
  rollbackWorkflowVersion: (...args: unknown[]) => rollbackWorkflowVersion(...args),
  getWorkflowVersion: (...args: unknown[]) => getWorkflowVersion(...args),
}));

describe('WorkflowVersionsPanel', () => {
  it('renders immutable versions and structural diff while hiding write buttons for read-only users', async () => {
    listWorkflowVersions.mockResolvedValue({
      items: [
        {
          id: 'ver-2',
          workflowId: 'wf-1',
          versionNumber: 2,
          schemaVersion: '1.0',
          definitionHash: 'b'.repeat(64),
          publishedAt: '2026-12-14T12:10:00.000Z',
          createdBy: { id: 'u-1', displayName: 'Owner', email: 'owner@example.test' },
          nodeCount: 3,
          edgeCount: 2,
          runCount: 1,
        },
        {
          id: 'ver-1',
          workflowId: 'wf-1',
          versionNumber: 1,
          schemaVersion: '1.0',
          definitionHash: 'a'.repeat(64),
          publishedAt: '2026-12-14T12:00:00.000Z',
          createdBy: { id: 'u-1', displayName: 'Owner', email: 'owner@example.test' },
          nodeCount: 3,
          edgeCount: 2,
          runCount: 2,
        },
      ],
      page: 1,
      pageSize: 50,
      total: 2,
    });

    diffWorkflowVersions.mockResolvedValue({
      from: {
        kind: 'version',
        id: 'ver-2',
        label: 'v2',
        schemaVersion: '1.0',
        revisionOrVersion: 2,
      },
      to: {
        kind: 'draft',
        id: 'draft',
        label: '当前草稿（修订 3）',
        schemaVersion: '1.0',
        revisionOrVersion: 3,
      },
      migrationNotices: [],
      diff: {
        baseSchemaVersion: '1.0',
        targetSchemaVersion: '1.0',
        hasChanges: true,
        summary: {
          totalChanges: 1,
          nodesAdded: 0,
          nodesRemoved: 0,
          nodesModified: 1,
          edgesAdded: 0,
          edgesRemoved: 0,
          edgesModified: 0,
          inputsChanged: false,
          outputsChanged: false,
          settingsChanged: 0,
        },
        nodes: {
          added: [],
          removed: [],
          modified: [
            {
              nodeId: 'tpl',
              name: 'Template',
              beforeType: 'core.template',
              afterType: 'core.template',
              beforeDefinitionVersion: 1,
              afterDefinitionVersion: 1,
              configChanges: [
                { key: 'template', kind: 'changed', before: 'v2 text', after: 'draft text' },
              ],
            },
          ],
        },
        edges: { added: [], removed: [], modified: [] },
        inputsChanged: false,
        outputsChanged: false,
        settingsChanges: [],
      },
    });

    const wrapper = mount(WorkflowVersionsPanel, {
      props: {
        workspaceId: 'ws-1',
        workflowId: 'wf-1',
        draftRevision: 3,
        canWrite: false,
      },
      global: {
        stubs: {
          ElDialog: { template: '<div v-if="modelValue"><slot /></div>', props: ['modelValue'] },
        },
      },
    });

    await flushPromises();

    expect(wrapper.text()).toContain('v2');
    expect(wrapper.text()).toContain('v1');
    expect(wrapper.text()).toContain('~1 节点配置');
    expect(wrapper.text()).toContain('draft text');
    expect(wrapper.text()).not.toContain('发布当前草稿');
    expect(wrapper.text()).not.toContain('回滚到草稿');
  });
});
