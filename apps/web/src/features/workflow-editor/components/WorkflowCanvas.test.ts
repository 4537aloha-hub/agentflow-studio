import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_NODE_DEFINITIONS } from '@agentflow/node-contracts';
import { createCanvasNode } from '../canvas/adapters/workflow-canvas';
import WorkflowCanvas from './WorkflowCanvas.vue';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('WorkflowCanvas', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('mounts Vue Flow with controls and a minimap through its scoped provider', async () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const wrapper = mount(WorkflowCanvas, {
      props: {
        canEdit: true,
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    });
    await flushPromises();

    expect(wrapper.find('.vue-flow').exists()).toBe(true);
    expect(wrapper.find('.vue-flow__controls').exists()).toBe(true);
    expect(wrapper.find('.vue-flow__minimap').exists()).toBe(false);
    await wrapper.get('button[aria-label="显示或隐藏小地图"]').trigger('click');
    expect(wrapper.find('.vue-flow__minimap').exists()).toBe(true);
    wrapper.unmount();
  });

  it('renders all registered node components with direction-specific and branch handles', async () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const nodes = BUILT_IN_NODE_DEFINITIONS.map((definition, index) =>
      createCanvasNode(definition.type, { x: index * 280, y: 80 }, `node-${index}`),
    );
    const wrapper = mount(WorkflowCanvas, {
      props: {
        canEdit: true,
        nodes,
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
    });
    await flushPromises();

    const renderedNodes = wrapper.findAll('.workflow-node');
    expect(renderedNodes).toHaveLength(8);
    expect(renderedNodes[0]?.findAll('.workflow-node__handle--input')).toHaveLength(0);
    expect(renderedNodes[0]?.findAll('.workflow-node__handle--output')).toHaveLength(1);
    expect(renderedNodes[1]?.findAll('.workflow-node__handle--input')).toHaveLength(1);
    expect(renderedNodes[1]?.findAll('.workflow-node__handle--output')).toHaveLength(0);
    expect(renderedNodes[3]?.findAll('.workflow-node__handle--output')).toHaveLength(2);
    expect(renderedNodes[3]?.text()).toContain('True');
    expect(renderedNodes[3]?.text()).toContain('False');
    expect(wrapper.findAll('.node-led--idle')).toHaveLength(8);
    expect(wrapper.text()).not.toContain('仅编辑 · 未执行');
    wrapper.unmount();
  });
});
