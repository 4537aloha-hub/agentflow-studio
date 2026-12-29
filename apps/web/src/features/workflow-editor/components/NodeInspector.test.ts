import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { CONDITION_NODE_TYPE, END_NODE_TYPE, START_NODE_TYPE } from '@agentflow/node-contracts';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import StartInputsEditor from './StartInputsEditor.vue';
import { createCanvasNode } from '../canvas/adapters/workflow-canvas';
import NodeInspector from './NodeInspector.vue';

describe('NodeInspector', () => {
  it('shows semantic node header without raw technical metadata', () => {
    const node = createCanvasNode(CONDITION_NODE_TYPE, { x: 100, y: 80 }, 'condition-1');
    const wrapper = mount(NodeInspector, {
      props: { node, selectedCount: 1, edges: [], canEdit: true },
    });

    expect(
      (wrapper.get('.node-inspector-card__name-input').element as HTMLInputElement).value,
    ).toBe('Condition');
    expect(wrapper.text()).toContain('条件分支');
    expect(wrapper.text()).not.toContain('core.condition');
    expect(wrapper.text()).not.toContain('定义版本');
    expect(wrapper.text()).not.toContain('输入端口');
    expect(wrapper.get('.node-inspector-card__name-input').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('keeps the name field read-only and save button disabled for viewers', () => {
    const node = createCanvasNode(END_NODE_TYPE, { x: 0, y: 0 }, 'end-1');
    const wrapper = mount(NodeInspector, {
      props: { node, selectedCount: 1, edges: [], canEdit: false },
    });

    expect(wrapper.text()).toContain('结束节点');
    expect(wrapper.get('.node-inspector-card__name-input').attributes('disabled')).toBeDefined();
    expect(wrapper.get('.inspector-save-btn').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('当前角色为只读');
    wrapper.unmount();
  });

  it('shows the WorkflowDefinition input contract on Start and saves via unified footer button', async () => {
    const node = createCanvasNode(START_NODE_TYPE, { x: 0, y: 0 }, 'start-1');
    const wrapper = mount(NodeInspector, {
      props: {
        node,
        selectedCount: 1,
        edges: [],
        canEdit: true,
        workflowInputs: createEmptyWorkflowDefinition('workflow-1').inputs,
      },
    });
    const inputsEditor = wrapper.findComponent(StartInputsEditor);
    expect(inputsEditor.exists()).toBe(true);
    await inputsEditor
      .findAll('button')
      .find((button) => button.text().includes('添加输入变量'))!
      .trigger('click');
    await inputsEditor.get('.start-input-card__name').setValue('message');
    await wrapper.get('.inspector-save-btn').trigger('click');
    expect(wrapper.emitted('updateWorkflowInputs')?.[0]?.[0]).toMatchObject({
      type: 'object',
      properties: { message: { type: 'string' } },
    });
    wrapper.unmount();
  });
});
