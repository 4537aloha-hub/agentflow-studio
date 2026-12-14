import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { CONDITION_NODE_TYPE, END_NODE_TYPE, START_NODE_TYPE } from '@agentflow/node-contracts';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import StartInputsEditor from './StartInputsEditor.vue';
import { createCanvasNode } from '../canvas/adapters/workflow-canvas';
import NodeInspector from './NodeInspector.vue';

describe('NodeInspector', () => {
  it('shows registered node description and named True/False port IDs', () => {
    const node = createCanvasNode(CONDITION_NODE_TYPE, { x: 100, y: 80 }, 'condition-1');
    const wrapper = mount(NodeInspector, {
      props: { node, selectedCount: 1, edges: [], canEdit: true },
    });

    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Condition');
    expect(wrapper.text()).toContain('core.condition');
    expect(wrapper.text()).toContain('根据条件产生 True 或 False 两条出口。');
    expect(wrapper.text()).toContain('True');
    expect(wrapper.text()).toContain('true');
    expect(wrapper.text()).toContain('False');
    expect(wrapper.text()).toContain('false');
    expect(wrapper.get('input').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('shows that End has no output port and keeps the name field read-only for viewers', () => {
    const node = createCanvasNode(END_NODE_TYPE, { x: 0, y: 0 }, 'end-1');
    const wrapper = mount(NodeInspector, {
      props: { node, selectedCount: 1, edges: [], canEdit: false },
    });

    expect(wrapper.text()).toContain('输入端口');
    expect(wrapper.text()).toContain('输出端口');
    expect(wrapper.text()).toContain('无');
    expect(wrapper.get('input').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('当前角色为只读');
    wrapper.unmount();
  });

  it('shows the WorkflowDefinition input contract on Start and emits updates from the editor', async () => {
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
      .find((button) => button.text() === '添加输入')!
      .trigger('click');
    await inputsEditor.get('.editor-start-inputs__row .editor-field input').setValue('message');
    await inputsEditor
      .findAll('button')
      .find((button) => button.text() === '应用输入契约')!
      .trigger('click');
    expect(wrapper.emitted('updateWorkflowInputs')?.[0]?.[0]).toMatchObject({
      type: 'object',
      properties: { message: { type: 'string' } },
    });
    wrapper.unmount();
  });
});
