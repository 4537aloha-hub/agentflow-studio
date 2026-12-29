import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { JsonSchema } from '@agentflow/shared-types';
import StartInputsEditor from './StartInputsEditor.vue';

const emptyObject: JsonSchema = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
};

describe('StartInputsEditor', () => {
  it('declares a required typed workflow input and emits the schema only when applied', async () => {
    const wrapper = mount(StartInputsEditor, {
      props: { workflowInputs: emptyObject, canEdit: true },
    });
    await wrapper.get('.start-inputs-add-btn').trigger('click');
    await wrapper.get('.start-input-card__name').setValue('message');
    await wrapper.get('.start-input-card button[role="switch"]').trigger('click');
    expect(wrapper.emitted('updateWorkflowInputs')).toBeUndefined();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '应用输入契约')!
      .trigger('click');
    expect(wrapper.emitted('updateWorkflowInputs')?.[0]?.[0]).toEqual({
      ...emptyObject,
      properties: { message: { type: 'string' } },
      required: ['message'],
    });
  });

  it('supports nested object and array item schemas without losing their types', async () => {
    const wrapper = mount(StartInputsEditor, {
      props: { workflowInputs: emptyObject, canEdit: true },
      global: { stubs: { teleport: true } },
    });
    await wrapper.get('.start-inputs-add-btn').trigger('click');
    await wrapper.get('.start-input-card__name').setValue('profile');
    await wrapper.get('.start-input-card [role="combobox"]').trigger('click');
    const objectOption = wrapper
      .findAll('[role="option"]')
      .find((option) => option.text().trim() === 'object');
    expect(objectOption).toBeDefined();
    await objectOption!.trigger('click');
    const nested = {
      type: 'object',
      properties: { name: { type: 'string' }, age: { type: 'number' } },
      required: ['name'],
      additionalProperties: false,
    };
    await wrapper.get('.editor-start-inputs__schema textarea').setValue(JSON.stringify(nested));
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '应用输入契约')!
      .trigger('click');
    expect(wrapper.emitted('updateWorkflowInputs')?.[0]?.[0]).toMatchObject({
      properties: { profile: nested },
    });
  });

  it('rejects unsafe and duplicate field names and protects non-object legacy input schemas', async () => {
    const wrapper = mount(StartInputsEditor, {
      props: { workflowInputs: emptyObject, canEdit: true },
    });
    await wrapper.get('.start-inputs-add-btn').trigger('click');
    await wrapper.get('.start-input-card__name').setValue('__proto__');
    expect(wrapper.text()).toContain('不允许使用');
    expect(
      wrapper
        .findAll('button')
        .find((button) => button.text() === '应用输入契约')
        ?.attributes('disabled'),
    ).toBeDefined();

    const legacy = mount(StartInputsEditor, {
      props: { workflowInputs: { type: 'string' }, canEdit: true },
    });
    expect(legacy.text()).toContain('不会重写');
    expect(legacy.findAll('button')).toHaveLength(0);
  });

  it('keeps viewer input declarations read-only', () => {
    const wrapper = mount(StartInputsEditor, {
      props: { workflowInputs: emptyObject, canEdit: false },
    });
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  });
});
