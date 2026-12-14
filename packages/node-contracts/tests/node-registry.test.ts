import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BUILT_IN_NODE_DEFINITIONS,
  BUILT_IN_NODE_TYPES,
  AGENT_TOOL_DEFINITIONS,
  CONDITION_NODE_TYPE,
  LEGACY_NODE_DEFINITION,
  NodeRegistryDefinitionError,
  createDefaultNodeConfig,
  createNodeRegistry,
  getNodeDefinition,
  getNodeConfigFields,
  getPaletteNodeDefinitions,
  nodeRegistry,
  validateNodeConfig,
} from '../src';
import type { NodeConfig } from '../src';

describe('node contracts registry', () => {
  it('registers all eight built-in node definitions with unique types, names, and port IDs', () => {
    expect(BUILT_IN_NODE_DEFINITIONS).toHaveLength(8);
    expect(BUILT_IN_NODE_DEFINITIONS.map((definition) => definition.type)).toEqual(
      expect.arrayContaining(BUILT_IN_NODE_TYPES),
    );
    expect(getPaletteNodeDefinitions()).toHaveLength(8);

    for (const definition of BUILT_IN_NODE_DEFINITIONS) {
      const ports = [...definition.inputs, ...definition.outputs];
      expect(new Set(ports.map((port) => port.id)).size).toBe(ports.length);
    }
  });

  it('rejects duplicate node types and duplicate display names', () => {
    const definition = BUILT_IN_NODE_DEFINITIONS[0]!;
    expect(() => createNodeRegistry([definition, definition])).toThrow(NodeRegistryDefinitionError);
    expect(() =>
      createNodeRegistry([definition, { ...definition, type: 'core.duplicate' }]),
    ).toThrow(/名称重复/);
  });

  it('returns metadata and keeps legacy placeholder registered outside the palette', () => {
    expect(getNodeDefinition(CONDITION_NODE_TYPE)?.outputs.map((port) => port.id)).toEqual([
      'true',
      'false',
    ]);
    expect(
      createNodeRegistry([...BUILT_IN_NODE_DEFINITIONS, LEGACY_NODE_DEFINITION]).get(
        LEGACY_NODE_DEFINITION.type,
      )?.deprecated,
    ).toBe(true);
    expect(
      getPaletteNodeDefinitions().some((definition) => definition.type === 'core.placeholder'),
    ).toBe(false);
  });

  it('returns an independent copy of default configuration for every new node', () => {
    const first = createDefaultNodeConfig(CONDITION_NODE_TYPE) as {
      name: string;
      expression: string;
    };
    first.name = 'renamed';
    const second = createDefaultNodeConfig(CONDITION_NODE_TYPE) as {
      name: string;
      expression: string;
      operator: string;
      compareValue: string;
    };
    expect(second).toEqual({
      name: 'Condition',
      summary: '条件分支',
      expression: '',
      operator: 'is_empty',
      compareValue: '',
    });
    expect(createDefaultNodeConfig('unknown.type')).toBeUndefined();
  });

  it('exposes versioned config fields and preserves inferred TypeScript value types', () => {
    expectTypeOf<NodeConfig<'core.llm'>['temperature']>().toEqualTypeOf<number>();
    expectTypeOf<NodeConfig<'core.llm'>['maxTokens']>().toEqualTypeOf<number>();
    expectTypeOf<NodeConfig<'core.agent'>['toolIds']>().toEqualTypeOf<string[]>();
    for (const definition of BUILT_IN_NODE_DEFINITIONS) {
      expect(definition.configSchemaVersion).toBe(1);
      expect(nodeRegistry.getConfigSchema(definition.type)).toBeDefined();
      expect(getNodeConfigFields(definition.type)?.map((field) => field.key)).toEqual(
        expect.arrayContaining(['name', 'summary']),
      );
      expect(getNodeConfigFields(definition.type)?.map((field) => field.key)).toEqual(
        Object.keys(definition.defaultConfig as Record<string, unknown>),
      );
    }
  });

  it('declares unique Agent tool names and validates the bounded Agent config', () => {
    expect(new Set(AGENT_TOOL_DEFINITIONS.map(({ name }) => name)).size).toBe(
      AGENT_TOOL_DEFINITIONS.length,
    );
    const base = createDefaultNodeConfig('core.agent') as Record<string, unknown>;
    const valid = validateNodeConfig('core.agent', {
      ...base,
      instructions: 'Use only the selected tools.',
      toolIds: ['calculator', 'http_get'],
    });
    const duplicateTools = validateNodeConfig('core.agent', {
      ...base,
      instructions: 'Use only the selected tools.',
      toolIds: ['calculator', 'calculator'],
    });
    const excessiveSteps = validateNodeConfig('core.agent', {
      ...base,
      instructions: 'Use only the selected tools.',
      maxSteps: 2,
      maxToolCalls: 3,
    });

    expect(valid.success).toBe(true);
    expect(duplicateTools.success).toBe(false);
    expect(excessiveSteps.success).toBe(false);
    expect(getNodeConfigFields('core.agent')?.find(({ key }) => key === 'toolIds')?.kind).toBe(
      'multi-select',
    );
  });

  it('declares static output schemas only on existing output ports and marks text interpolation fields', () => {
    for (const definition of BUILT_IN_NODE_DEFINITIONS) {
      for (const portId of Object.keys(definition.outputSchemas ?? {})) {
        expect(definition.outputs.some((port) => port.id === portId)).toBe(true);
      }
    }
    expect(getNodeDefinition('core.template')?.outputSchemas?.output).toMatchObject({
      type: 'object',
      properties: { text: { type: 'string' } },
    });
    expect(
      getNodeConfigFields('core.llm')?.find((field) => field.key === 'prompt')?.variableMode,
    ).toBe('interpolation');
    expect(
      getNodeConfigFields('core.llm')?.find((field) => field.key === 'temperature')?.variableMode,
    ).toBeUndefined();
  });

  it('allows references in declared text fields but preserves numeric config validation', () => {
    const validTextReference = validateNodeConfig('core.llm', {
      name: 'LLM',
      summary: '',
      modelProfileId: 'profile-1',
      prompt: 'Context: {{start.output.message}}',
      temperature: 0.7,
      maxTokens: 512,
    });
    const invalidNumericReference = validateNodeConfig('core.llm', {
      name: 'LLM',
      summary: '',
      modelProfileId: 'profile-1',
      prompt: 'Context: {{start.output.message}}',
      temperature: '{{start.output.temperature}}',
      maxTokens: 512,
    });

    expect(validTextReference.success).toBe(true);
    expect(invalidNumericReference.success).toBe(false);
    if (!invalidNumericReference.success) {
      expect(invalidNumericReference.issues.map((issue) => issue.path)).toContain('temperature');
    }
  });

  it('reports required fields at their field path', () => {
    const result = validateNodeConfig('core.template', {
      name: 'Template',
      summary: '',
      template: '',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.issues).toContainEqual(
        expect.objectContaining({ path: 'template', message: '请填写模板文本。' }),
      );
    }
  });

  it('fills additive config defaults when reading older node configs', () => {
    const oldLlmConfig = validateNodeConfig('core.llm', {
      name: 'Legacy LLM',
      modelProfileId: 'profile-existing',
      prompt: 'Write a summary',
    });
    const oldConditionConfig = validateNodeConfig('core.condition', {
      name: 'Legacy Condition',
      expression: 'status',
    });

    expect(oldLlmConfig).toMatchObject({
      success: true,
      data: { summary: '', temperature: 0.7, maxTokens: 1024 },
    });
    expect(oldConditionConfig).toMatchObject({
      success: true,
      data: { summary: '', operator: 'is_empty', compareValue: '' },
    });
  });

  it('rejects enum, range, and non-integer values with field-specific errors', () => {
    const methodResult = validateNodeConfig('core.http_request', {
      name: 'HTTP',
      summary: '',
      method: 'TRACE',
      url: 'https://example.test',
    });
    const rangeResult = validateNodeConfig('core.llm', {
      name: 'LLM',
      summary: '',
      modelProfileId: 'profile-1',
      prompt: 'hello',
      temperature: 2.1,
      maxTokens: 10.5,
    });

    expect(methodResult.success).toBe(false);
    if (!methodResult.success)
      expect(methodResult.issues.map((issue) => issue.path)).toContain('method');
    expect(rangeResult.success).toBe(false);
    if (!rangeResult.success) {
      expect(rangeResult.issues.map((issue) => issue.path)).toEqual(
        expect.arrayContaining(['temperature', 'maxTokens']),
      );
    }
  });

  it('keeps HTTP request settings backward compatible while rejecting unsafe headers, retries, and response paths', () => {
    const legacy = validateNodeConfig('core.http_request', {
      name: 'Legacy HTTP',
      url: 'https://api.example.com/items',
    });
    const credentialHeader = validateNodeConfig('core.http_request', {
      name: 'Unsafe HTTP',
      url: 'https://api.example.com/items',
      headers: [{ key: 'Authorization', value: 'Bearer secret' }],
    });
    const credentialQuery = validateNodeConfig('core.http_request', {
      name: 'Credential query',
      url: 'https://api.example.com/items',
      queryParams: [{ key: 'access_token', value: 'secret' }],
    });
    const credentialUrl = validateNodeConfig('core.http_request', {
      name: 'Credential URL',
      url: 'https://api.example.com/items?api_key=secret',
    });
    const unsafeRetry = validateNodeConfig('core.http_request', {
      name: 'Unsafe retry',
      method: 'POST',
      url: 'https://api.example.com/items',
      maxAttempts: 2,
    });
    const unsafePath = validateNodeConfig('core.http_request', {
      name: 'Unsafe response path',
      url: 'https://api.example.com/items',
      responseBodyPath: '/data/__proto__/secret',
    });
    const localTarget = validateNodeConfig('core.http_request', {
      name: 'Variable authority',
      url: 'https://{{start.output.host}}/items',
    });

    expect(legacy).toMatchObject({
      success: true,
      data: {
        method: 'GET',
        queryParams: [],
        headers: [],
        bodyType: 'none',
        timeoutMs: 10_000,
        maxAttempts: 1,
      },
    });
    expect(credentialHeader.success).toBe(false);
    expect(credentialQuery.success).toBe(false);
    expect(credentialUrl.success).toBe(false);
    expect(unsafeRetry.success).toBe(false);
    expect(unsafePath.success).toBe(false);
    expect(localTarget.success).toBe(false);
  });

  it('preserves JSON template reference and only accepts safe approved request configuration', () => {
    const valid = validateNodeConfig('core.http_request', {
      name: 'HTTP',
      method: 'POST',
      url: 'https://api.example.com/v1/items/{{start.output.id}}',
      queryParams: [{ key: 'q', value: '{{start.output.message}}' }],
      headers: [{ key: 'x-request-purpose', value: 'workflow' }],
      bodyType: 'json',
      body: '{"message":"{{start.output.message}}","enabled":true}',
      responseBodyPath: '/data/items/0/name',
      maxAttempts: 1,
    });
    const malformedBody = validateNodeConfig('core.http_request', {
      name: 'HTTP',
      url: 'https://api.example.com/v1/items',
      bodyType: 'json',
      body: '{"message": {{start.output.message}}}',
    });

    expect(valid.success).toBe(true);
    expect(malformedBody.success).toBe(false);
    if (!malformedBody.success)
      expect(malformedBody.issues.map((issue) => issue.path)).toContain('body');
  });

  it('rejects unknown fields and unknown node types', () => {
    const extraFieldResult = validateNodeConfig('core.start', {
      name: 'Start',
      summary: '',
      unexpected: true,
    });
    const unknownTypeResult = validateNodeConfig('vendor.unknown', {});

    expect(extraFieldResult.success).toBe(false);
    if (!extraFieldResult.success) expect(extraFieldResult.issues[0]?.path).toBe('unexpected');
    expect(unknownTypeResult).toMatchObject({
      success: false,
      issues: [expect.objectContaining({ path: '_form', code: 'unknown_node_type' })],
    });
  });
});
