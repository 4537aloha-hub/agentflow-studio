import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_NODE_DEFINITIONS,
  AGENT_NODE_TYPE,
  HTTP_REQUEST_NODE_TYPE,
  LLM_NODE_TYPE,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
  createDefaultNodeConfig,
} from '@agentflow/node-contracts';
import { createVariableAnalysis } from '@agentflow/workflow-core';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import type { JsonValue } from '@agentflow/shared-types';
import { createCanvasNode } from '../canvas/adapters/workflow-canvas';
import type { EditorNode } from '../canvas/types';
import NodeConfigForm from './NodeConfigForm.vue';

function withConfig(node: EditorNode, config: JsonValue): EditorNode {
  return {
    ...node,
    data: {
      ...node.data,
      config,
      contractNode: { ...node.data.contractNode, config: structuredClone(config) },
    },
  };
}

describe('NodeConfigForm', () => {
  it('generates fields from shared metadata for all eight built-in nodes', () => {
    for (const definition of BUILT_IN_NODE_DEFINITIONS) {
      const node = createCanvasNode(definition.type, { x: 0, y: 0 }, `${definition.type}-form`);
      const wrapper = mount(NodeConfigForm, { props: { node, canEdit: true } });
      const labels = wrapper
        .findAll('.editor-field > label:first-child')
        .map((label) => label.text());

      expect(labels).toEqual(
        definition.configFields.map((field) => expect.stringContaining(field.label)),
      );
      wrapper.unmount();
    }
  });

  it('shows required-field errors and refuses to apply an invalid template', async () => {
    const node = createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template-1');
    const wrapper = mount(NodeConfigForm, { props: { node, canEdit: true } });

    expect(wrapper.text()).toContain('请填写模板文本。');
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();

    await wrapper.get('#node-config-template-1-template').setValue('Hello workflow');
    await flushPromises();
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('applyConfig')?.[0]).toEqual([
      'template-1',
      expect.objectContaining({ template: 'Hello workflow' }),
    ]);
    wrapper.unmount();
  });

  it('keeps a legal unsaved draft when switching between selected nodes', async () => {
    const llmDefaults = createDefaultNodeConfig(LLM_NODE_TYPE) as Record<string, JsonValue>;
    const llmConfig = {
      ...llmDefaults,
      modelProfileId: 'profile-local',
      prompt: 'original prompt',
    };
    const firstNode = withConfig(
      createCanvasNode(LLM_NODE_TYPE, { x: 0, y: 0 }, 'llm-1'),
      llmConfig,
    );
    const secondNode = createCanvasNode(TEMPLATE_NODE_TYPE, { x: 100, y: 0 }, 'template-1');
    const wrapper = mount(NodeConfigForm, {
      props: { node: firstNode, canEdit: true, modelProfileOptions: ['profile-local'] },
      global: { stubs: { teleport: true } },
    });

    await wrapper.get('#node-config-llm-1-modelProfileId').trigger('click');
    expect(wrapper.findAll('[role="option"]').some((o) => o.text().includes('profile-local'))).toBe(
      true,
    );
    await wrapper.get('#node-config-llm-1-prompt').setValue('unsaved but valid prompt');
    await wrapper.setProps({ node: secondNode });
    await wrapper.setProps({ node: firstNode });

    expect((wrapper.get('#node-config-llm-1-prompt').element as HTMLTextAreaElement).value).toBe(
      'unsaved but valid prompt',
    );
    expect(wrapper.get('.editor-config-form__dirty').text()).toBe('未应用');
    expect(wrapper.emitted('applyConfig')).toBeUndefined();
    wrapper.unmount();
  });

  it('restores schema defaults into the local draft before applying', async () => {
    const defaults = createDefaultNodeConfig(TEMPLATE_NODE_TYPE) as Record<string, JsonValue>;
    const customized = withConfig(
      createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template-reset'),
      { ...defaults, name: 'Custom', template: 'Custom body' },
    );
    const wrapper = mount(NodeConfigForm, { props: { node: customized, canEdit: true } });

    await wrapper.get('button[type="button"]').trigger('click');
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Template');
    expect(
      (wrapper.get('#node-config-template-reset-template').element as HTMLTextAreaElement).value,
    ).toBe('');
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('disables editing for a read-only viewer', () => {
    const node = createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template-viewer');
    const wrapper = mount(NodeConfigForm, { props: { node, canEdit: false } });

    expect(
      wrapper
        .findAll('input, textarea, select')
        .every((field) => field.attributes('disabled') !== undefined),
    ).toBe(true);
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('lets an editor select only registered Agent tools and applies the schema-valid config', async () => {
    const node = createCanvasNode(AGENT_NODE_TYPE, { x: 0, y: 0 }, 'agent-config');
    const wrapper = mount(NodeConfigForm, { props: { node, canEdit: true } });
    await wrapper
      .get('#node-config-agent-config-instructions')
      .setValue('Use only registered tools.');
    const calculator = wrapper
      .findAll('.editor-tool-card')
      .find((card) => card.text().includes('Calculator'));
    expect(calculator).toBeDefined();
    await calculator!.trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('applyConfig')?.[0]?.[1]).toMatchObject({
      toolIds: ['calculator'],
      instructions: 'Use only registered tools.',
    });
    wrapper.unmount();
  });

  it('locates an unrecognized stored field and prevents applying it', () => {
    const defaults = createDefaultNodeConfig(TEMPLATE_NODE_TYPE) as Record<string, JsonValue>;
    const node = withConfig(
      createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template-unknown-field'),
      { ...defaults, template: 'A template', oldTypo: 'stale' },
    );
    const wrapper = mount(NodeConfigForm, { props: { node, canEdit: true } });

    expect(wrapper.text()).toContain('未知字段“oldTypo”');
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('inserts a legal upstream variable at the text caret and applies the validated value', async () => {
    const workflow: WorkflowDefinition = createEmptyWorkflowDefinition('workflow-variable');
    workflow.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    workflow.nodes = [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'template',
        type: TEMPLATE_NODE_TYPE,
        definitionVersion: 1,
        config: { name: 'Template' },
      },
    ];
    workflow.edges = [
      {
        id: 'start-template',
        source: 'start',
        sourcePort: 'output',
        target: 'template',
        targetPort: 'input',
      },
    ];
    const node = withConfig(createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template'), {
      name: 'Template',
      summary: '',
      template: 'Hello world',
    });
    const wrapper = mount(NodeConfigForm, {
      props: { node, canEdit: true, variableAnalysis: createVariableAnalysis(workflow) },
    });
    const textarea = wrapper.get('#node-config-template-template');
    await textarea.setValue('Hello world');
    const element = textarea.element as HTMLTextAreaElement;
    element.setSelectionRange(6, 6);
    await textarea.trigger('select');
    const option = wrapper
      .findAll('.macaron-var-pill')
      .find((button) => button.text().includes('message'));
    expect(option).toBeDefined();
    await option!.trigger('click');

    expect(
      (wrapper.get('#node-config-template-template').element as HTMLTextAreaElement).value,
    ).toBe('Hello {{start.output.message}}world');
    expect(wrapper.text()).not.toContain('引用的上游节点已不存在');
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('applyConfig')?.[0]?.[1]).toMatchObject({
      template: 'Hello {{start.output.message}}world',
    });
  });

  it('retains and reports a stale reference when its source node has been removed', () => {
    const workflow: WorkflowDefinition = createEmptyWorkflowDefinition('workflow-stale');
    workflow.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
    };
    workflow.nodes = [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'template',
        type: TEMPLATE_NODE_TYPE,
        definitionVersion: 1,
        config: { name: 'Template' },
      },
    ];
    workflow.edges = [
      {
        id: 'start-template',
        source: 'start',
        sourcePort: 'output',
        target: 'template',
        targetPort: 'input',
      },
    ];
    const node = withConfig(createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template'), {
      name: 'Template',
      summary: '',
      template: 'Still visible {{start.output.message}}',
    });
    const wrapper = mount(NodeConfigForm, {
      props: { node, canEdit: true, variableAnalysis: createVariableAnalysis(workflow) },
    });

    expect(wrapper.text()).not.toContain('引用的上游节点已不存在');
    workflow.nodes = workflow.nodes.filter((item) => item.id !== 'start');
    workflow.edges = [];
    return wrapper.setProps({ variableAnalysis: createVariableAnalysis(workflow) }).then(() => {
      expect(
        (wrapper.get('#node-config-template-template').element as HTMLTextAreaElement).value,
      ).toBe('Still visible {{start.output.message}}');
      expect(wrapper.text()).toContain('未找到 message 字段');
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
    });
  });

  it('lets the LLM select a multi-hop Template text output in the Start → Template → LLM → End flow', async () => {
    const workflow: WorkflowDefinition = createEmptyWorkflowDefinition('workflow-linear');
    workflow.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    workflow.nodes = [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'template',
        type: TEMPLATE_NODE_TYPE,
        definitionVersion: 1,
        config: { name: 'Template' },
      },
      { id: 'llm', type: LLM_NODE_TYPE, definitionVersion: 1, config: { name: 'LLM' } },
      { id: 'end', type: 'core.end', definitionVersion: 1, config: { name: 'End' } },
    ];
    workflow.edges = [
      {
        id: 'start-template',
        source: 'start',
        sourcePort: 'output',
        target: 'template',
        targetPort: 'input',
      },
      {
        id: 'template-llm',
        source: 'template',
        sourcePort: 'output',
        target: 'llm',
        targetPort: 'input',
      },
      { id: 'llm-end', source: 'llm', sourcePort: 'output', target: 'end', targetPort: 'input' },
    ];
    const node = withConfig(createCanvasNode(LLM_NODE_TYPE, { x: 0, y: 0 }, 'llm'), {
      name: 'LLM',
      summary: '',
      modelProfileId: 'profile-local',
      prompt: 'Context: ',
      temperature: 0.7,
      maxTokens: 512,
    });
    const wrapper = mount(NodeConfigForm, {
      props: { node, canEdit: true, variableAnalysis: createVariableAnalysis(workflow) },
    });
    const option = wrapper
      .findAll('.macaron-var-pill')
      .find((button) => button.text().includes('text'));
    expect(option).toBeDefined();
    await option!.trigger('click');
    expect((wrapper.get('#node-config-llm-prompt').element as HTMLTextAreaElement).value).toBe(
      'Context: {{template.output.text}}',
    );
    expect(wrapper.find('.editor-variable-fix-banner').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('applyConfig')?.[0]?.[1]).toMatchObject({
      prompt: 'Context: {{template.output.text}}',
    });
  });

  it('recomputes candidate availability when switching the selected node', async () => {
    const workflow: WorkflowDefinition = createEmptyWorkflowDefinition('workflow-selection');
    workflow.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    workflow.nodes = [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'template',
        type: TEMPLATE_NODE_TYPE,
        definitionVersion: 1,
        config: { name: 'Template' },
      },
      { id: 'llm', type: LLM_NODE_TYPE, definitionVersion: 1, config: { name: 'LLM' } },
    ];
    workflow.edges = [
      {
        id: 'start-template',
        source: 'start',
        sourcePort: 'output',
        target: 'template',
        targetPort: 'input',
      },
      {
        id: 'template-llm',
        source: 'template',
        sourcePort: 'output',
        target: 'llm',
        targetPort: 'input',
      },
    ];
    const analysis = createVariableAnalysis(workflow);
    const templateNode = createCanvasNode(TEMPLATE_NODE_TYPE, { x: 0, y: 0 }, 'template');
    const llmNode = createCanvasNode(LLM_NODE_TYPE, { x: 0, y: 0 }, 'llm');
    const wrapper = mount(NodeConfigForm, {
      props: { node: templateNode, canEdit: true, variableAnalysis: analysis },
    });

    let templateOutput = wrapper
      .findAll('.macaron-var-pill')
      .find((option) => option.text().includes('Template') && option.text().includes('text'));
    expect(templateOutput).toBeUndefined();

    await wrapper.setProps({ node: llmNode });
    templateOutput = wrapper
      .findAll('.macaron-var-pill')
      .find((option) => option.text().includes('Template') && option.text().includes('text'));
    expect(templateOutput?.text()).toContain('Template');
    expect(templateOutput?.text()).toContain('text');
    expect(templateOutput?.attributes('disabled')).toBeUndefined();
    expect(wrapper.find('#node-config-llm-prompt').exists()).toBe(true);
    wrapper.unmount();
  });

  it('edits HTTP query/header rows and inserts a typed upstream variable into the selected value', async () => {
    const workflow: WorkflowDefinition = createEmptyWorkflowDefinition('workflow-http-form');
    workflow.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    workflow.nodes = [
      { id: 'start', type: START_NODE_TYPE, definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'http',
        type: HTTP_REQUEST_NODE_TYPE,
        definitionVersion: 1,
        config: { name: 'HTTP Request' },
      },
    ];
    workflow.edges = [
      {
        id: 'start-http',
        source: 'start',
        sourcePort: 'output',
        target: 'http',
        targetPort: 'input',
      },
    ];
    const defaults = createDefaultNodeConfig(HTTP_REQUEST_NODE_TYPE) as Record<string, JsonValue>;
    const node = withConfig(createCanvasNode(HTTP_REQUEST_NODE_TYPE, { x: 0, y: 0 }, 'http'), {
      ...defaults,
      url: 'https://api.example.com/search',
    });
    const wrapper = mount(NodeConfigForm, {
      props: { node, canEdit: true, variableAnalysis: createVariableAnalysis(workflow) },
    });

    const queryGroup = wrapper
      .findAll('.editor-config-form__field-group')
      .find((group) => group.text().includes('Query 参数'))!;
    await queryGroup.get('.editor-kv-add-btn').trigger('click');
    await wrapper.get('[aria-label="Query 参数第 1 项的键"]').setValue('q');
    const queryValue = wrapper.get('#node-config-http-queryParams-0-value');
    await queryValue.trigger('focus');
    await wrapper.get('.editor-config-form__field-group').trigger('click');
    const queryPicker = queryGroup.get('.macaron-var-row');
    const variable = queryPicker
      .findAll('.macaron-var-pill')
      .find((option) => option.text().includes('message'));
    expect(variable).toBeDefined();
    await variable!.trigger('click');

    const headersGroup = wrapper
      .findAll('.editor-config-form__field-group')
      .find((group) => group.text().includes('请求 Headers'))!;
    await headersGroup.get('.editor-kv-add-btn').trigger('click');
    await wrapper.get('[aria-label="请求 Headers第 1 项的键"]').setValue('x-request-purpose');
    await wrapper.get('#node-config-http-headers-0-value').setValue('workflow');
    await wrapper.get('form').trigger('submit');

    expect(wrapper.emitted('applyConfig')?.[0]?.[1]).toMatchObject({
      url: 'https://api.example.com/search',
      queryParams: [{ key: 'q', value: '{{start.output.message}}' }],
      headers: [{ key: 'x-request-purpose', value: 'workflow' }],
    });
  });

  it('tracks an applied HTTP config through parent undo and redo updates', async () => {
    const defaults = createDefaultNodeConfig(HTTP_REQUEST_NODE_TYPE) as Record<string, JsonValue>;
    const original = withConfig(
      createCanvasNode(HTTP_REQUEST_NODE_TYPE, { x: 0, y: 0 }, 'http-config-history'),
      { ...defaults, url: 'https://api.example.test/original' },
    );
    const wrapper = mount(NodeConfigForm, {
      props: { workflowId: 'http-config-history', node: original, canEdit: true },
    });

    await wrapper
      .get('#node-config-http-config-history-url')
      .setValue('https://api.example.test/edited');
    await wrapper.get('form').trigger('submit');
    const applied = wrapper.emitted('applyConfig')?.[0]?.[1] as JsonValue;
    expect(applied).toMatchObject({ url: 'https://api.example.test/edited' });

    const editedNode = withConfig(original, applied);
    await wrapper.setProps({ node: editedNode });
    expect(
      (wrapper.get('#node-config-http-config-history-url').element as HTMLInputElement).value,
    ).toBe('https://api.example.test/edited');

    await wrapper.setProps({ node: original });
    expect(
      (wrapper.get('#node-config-http-config-history-url').element as HTMLInputElement).value,
    ).toBe('https://api.example.test/original');

    await wrapper.setProps({ node: editedNode });
    expect(
      (wrapper.get('#node-config-http-config-history-url').element as HTMLInputElement).value,
    ).toBe('https://api.example.test/edited');
    wrapper.unmount();
  });

  it('keeps HTTP request fields read-only for viewers', () => {
    const node = createCanvasNode(HTTP_REQUEST_NODE_TYPE, { x: 0, y: 0 }, 'http-viewer');
    const wrapper = mount(NodeConfigForm, { props: { node, canEdit: false } });

    expect(
      wrapper
        .findAll('input, textarea, select')
        .every((field) => field.attributes('disabled') !== undefined),
    ).toBe(true);
    expect(
      wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined),
    ).toBe(true);
    wrapper.unmount();
  });
});
