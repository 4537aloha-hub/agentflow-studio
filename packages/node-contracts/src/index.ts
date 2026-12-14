import { isSensitiveCredentialName } from '@agentflow/shared-types';
import type { JsonSchema, JsonValue } from '@agentflow/shared-types';
import { z } from 'zod';

export const START_NODE_TYPE = 'core.start' as const;
export const END_NODE_TYPE = 'core.end' as const;
export const LLM_NODE_TYPE = 'core.llm' as const;
export const CONDITION_NODE_TYPE = 'core.condition' as const;
export const HTTP_REQUEST_NODE_TYPE = 'core.http_request' as const;
export const TEMPLATE_NODE_TYPE = 'core.template' as const;
export const KNOWLEDGE_RETRIEVAL_NODE_TYPE = 'core.knowledge_retrieval' as const;
export const AGENT_NODE_TYPE = 'core.agent' as const;
export const LEGACY_PLACEHOLDER_NODE_TYPE = 'core.placeholder' as const;

/** Public tool metadata shared by the editor and server registry; it contains no handlers. */
export const AGENT_TOOL_DEFINITIONS = [
  {
    id: 'calculator',
    name: 'calculator',
    title: 'Calculator',
    description: '执行有限精度的基础四则运算。',
    riskCategory: 'deterministic',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string' },
        a: { type: 'number' },
        b: { type: 'number' },
      },
      required: ['operation', 'a', 'b'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { value: { type: 'number' } },
      required: ['value'],
      additionalProperties: false,
    },
  },
  {
    id: 'http_get',
    name: 'http_get',
    title: 'HTTP GET',
    description: '通过服务端批准 Origin 与 SafeHttpClient 读取 JSON 或文本。',
    riskCategory: 'external-read',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        statusCode: { type: 'integer' },
        ok: { type: 'boolean' },
        body: {},
        text: { type: 'string' },
      },
      required: ['statusCode', 'ok', 'body', 'text'],
      additionalProperties: false,
    },
  },
] as const satisfies readonly {
  id: string;
  name: string;
  title: string;
  description: string;
  riskCategory: 'deterministic' | 'external-read';
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
}[];

export const BUILT_IN_NODE_TYPES = [
  START_NODE_TYPE,
  END_NODE_TYPE,
  LLM_NODE_TYPE,
  CONDITION_NODE_TYPE,
  HTTP_REQUEST_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
  KNOWLEDGE_RETRIEVAL_NODE_TYPE,
  AGENT_NODE_TYPE,
] as const;

export type BuiltInNodeType = (typeof BUILT_IN_NODE_TYPES)[number];
export type NodePortDirection = 'input' | 'output';
export type NodeCategory = '基础' | 'AI 模型' | '逻辑控制' | '工具调用' | '数据处理' | '知识检索';
export type NodeTone = 'neutral' | 'green' | 'blue' | 'violet' | 'amber' | 'orange' | 'teal';
export type NodeIconKey =
  'start' | 'end' | 'llm' | 'condition' | 'http' | 'template' | 'knowledge' | 'agent' | 'legacy';
export type NodeConfigFieldKind =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'reference'
  | 'string-list'
  | 'multi-select'
  | 'key-value-list'
  | 'json-template'
  | 'boolean';

export interface NodeConfigFieldOption {
  readonly value: string;
  readonly label: string;
}

export interface NodeConfigFieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly kind: NodeConfigFieldKind;
  readonly required?: boolean;
  readonly placeholder?: string;
  readonly helpText?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly maxLength?: number;
  readonly rows?: number;
  readonly options?: readonly NodeConfigFieldOption[];
  readonly variableMode?: 'interpolation' | 'json-template';
}

export interface NodePortDefinition {
  readonly id: string;
  readonly label: string;
  readonly direction: NodePortDirection;
  readonly valueType?: string;
  readonly allowMultiple?: boolean;
}

export interface NodeDefinition {
  readonly type: string;
  readonly version: number;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly category: NodeCategory;
  readonly icon: NodeIconKey;
  readonly tone: NodeTone;
  readonly defaultName: string;
  readonly defaultSummary: string;
  readonly inputs: readonly NodePortDefinition[];
  readonly outputs: readonly NodePortDefinition[];
  readonly outputSchemas?: Readonly<Record<string, JsonSchema>>;
  readonly defaultConfig: JsonValue;
  readonly configSchemaVersion: number;
  readonly configFields: readonly NodeConfigFieldDefinition[];
  readonly metadata?: Readonly<Record<string, JsonValue>>;
  readonly paletteVisible?: boolean;
  readonly deprecated?: boolean;
  readonly capabilities?: readonly string[];
}

export class NodeRegistryDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NodeRegistryDefinitionError';
  }
}

export interface NodeRegistry {
  readonly definitions: readonly NodeDefinition[];
  get(type: string): NodeDefinition | undefined;
  getPaletteDefinitions(): readonly NodeDefinition[];
  getConfigSchema(type: string): z.ZodType | undefined;
  validateConfig(type: string, value: unknown): NodeConfigValidationResult;
}

function validateDefinition(definition: NodeDefinition): void {
  if (!definition.type.trim() || !definition.title.trim()) {
    throw new NodeRegistryDefinitionError('节点 type 和 title 不能为空。');
  }
  if (!Number.isSafeInteger(definition.version) || definition.version < 1) {
    throw new NodeRegistryDefinitionError(`节点 ${definition.type} 的版本必须是正整数。`);
  }
  if (!Number.isSafeInteger(definition.configSchemaVersion) || definition.configSchemaVersion < 1) {
    throw new NodeRegistryDefinitionError(
      `节点 ${definition.type} 的配置 Schema 版本必须是正整数。`,
    );
  }

  const portIds = new Set<string>();
  for (const [direction, ports] of [
    ['input', definition.inputs],
    ['output', definition.outputs],
  ] as const) {
    for (const port of ports) {
      if (!port.id.trim() || !port.label.trim()) {
        throw new NodeRegistryDefinitionError(`节点 ${definition.type} 的端口 ID 和名称不能为空。`);
      }
      if (portIds.has(port.id)) {
        throw new NodeRegistryDefinitionError(
          `节点 ${definition.type} 中存在重复端口 ID：${port.id}。`,
        );
      }
      if (port.direction !== direction) {
        throw new NodeRegistryDefinitionError(
          `节点 ${definition.type} 的 ${port.id} 端口方向与声明列表不匹配。`,
        );
      }
      portIds.add(port.id);
    }
  }

  for (const portId of Object.keys(definition.outputSchemas ?? {})) {
    if (!definition.outputs.some((port) => port.id === portId)) {
      throw new NodeRegistryDefinitionError(
        `节点 ${definition.type} 的输出 Schema 引用了未声明的端口：${portId}。`,
      );
    }
  }

  const fieldKeys = new Set<string>();
  for (const field of definition.configFields) {
    if (!field.key.trim() || !field.label.trim() || fieldKeys.has(field.key)) {
      throw new NodeRegistryDefinitionError(
        `节点 ${definition.type} 存在空白或重复配置字段：${field.key}。`,
      );
    }
    if (field.kind === 'select') {
      const optionValues = field.options?.map((option) => option.value) ?? [];
      if (!optionValues.length || new Set(optionValues).size !== optionValues.length) {
        throw new NodeRegistryDefinitionError(
          `节点 ${definition.type} 的 ${field.key} 选项为空或包含重复值。`,
        );
      }
    }
    fieldKeys.add(field.key);
  }
}

export function createNodeRegistry(definitions: readonly NodeDefinition[]): NodeRegistry {
  const byType = new Map<string, NodeDefinition>();
  const titles = new Set<string>();

  for (const definition of definitions) {
    validateDefinition(definition);
    if (byType.has(definition.type)) {
      throw new NodeRegistryDefinitionError(`节点类型重复注册：${definition.type}。`);
    }
    const normalizedTitle = definition.title.trim().toLocaleLowerCase();
    if (titles.has(normalizedTitle)) {
      throw new NodeRegistryDefinitionError(`节点名称重复注册：${definition.title}。`);
    }
    byType.set(definition.type, definition);
    titles.add(normalizedTitle);
  }

  const snapshot = Object.freeze([...definitions]);
  return Object.freeze({
    definitions: snapshot,
    get(type: string) {
      return byType.get(type);
    },
    getPaletteDefinitions() {
      return snapshot.filter((definition) => definition.paletteVisible !== false);
    },
    getConfigSchema(type: string) {
      return getNodeConfigSchema(type);
    },
    validateConfig(type: string, value: unknown) {
      return validateNodeConfig(type, value);
    },
  });
}

const inputPort = (id = 'input', label = '输入'): NodePortDefinition => ({
  id,
  label,
  direction: 'input',
  allowMultiple: true,
});
const outputPort = (id = 'output', label = '输出'): NodePortDefinition => ({
  id,
  label,
  direction: 'output',
  allowMultiple: true,
});

const objectOutputSchema = (
  properties: Record<string, JsonSchema>,
  required: string[] = Object.keys(properties),
): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const textOutputSchema = objectOutputSchema({ text: { type: 'string' } });

const commonConfigFields = [
  { key: 'name', label: '节点名称', kind: 'text', required: true, maxLength: 120 },
  { key: 'summary', label: '节点摘要', kind: 'textarea', maxLength: 240, rows: 2 },
] as const satisfies readonly NodeConfigFieldDefinition[];

const nodeNameSchema = z
  .string({ error: '请输入节点名称。' })
  .trim()
  .min(1, '请输入节点名称。')
  .max(120, '节点名称不能超过 120 个字符。');
const nodeSummarySchema = z
  .string({ error: '请输入节点摘要。' })
  .max(240, '节点摘要不能超过 240 个字符。')
  .default('');
const commonConfigShape = { name: nodeNameSchema, summary: nodeSummarySchema };

const selectOptions = {
  httpMethod: [
    { value: 'GET', label: 'GET' },
    { value: 'POST', label: 'POST' },
    { value: 'PUT', label: 'PUT' },
    { value: 'PATCH', label: 'PATCH' },
    { value: 'DELETE', label: 'DELETE' },
  ],
  conditionOperator: [
    { value: 'equals', label: '等于' },
    { value: 'not_equals', label: '不等于' },
    { value: 'contains', label: '包含' },
    { value: 'greater_than', label: '大于' },
    { value: 'less_than', label: '小于' },
    { value: 'is_empty', label: '为空' },
    { value: 'is_not_empty', label: '不为空' },
  ],
} as const satisfies Record<string, readonly NodeConfigFieldOption[]>;

const configFields = {
  basic: commonConfigFields,
  end: [
    ...commonConfigFields,
    {
      key: 'resultTemplate',
      label: '结果模板',
      kind: 'textarea',
      maxLength: 20_000,
      rows: 4,
      helpText: '留空时使用已激活入边的数据。',
      variableMode: 'interpolation',
    },
  ],
  llm: [
    ...commonConfigFields,
    {
      key: 'modelProfileId',
      label: '模型配置 ID',
      kind: 'reference',
      required: true,
      maxLength: 160,
      placeholder: '填写已有的模型配置 ID',
      helpText: '可从当前画布已引用的 ID 中选择或输入现有 ID；模型目录尚未接入。',
    },
    {
      key: 'prompt',
      label: 'User Prompt',
      kind: 'textarea',
      required: true,
      maxLength: 20_000,
      rows: 6,
      placeholder: '填写提示词模板，可插入上游文本变量。',
      variableMode: 'interpolation',
    },
    {
      key: 'systemPrompt',
      label: 'System Prompt',
      kind: 'textarea',
      maxLength: 20_000,
      rows: 4,
      variableMode: 'interpolation',
    },
    { key: 'temperature', label: 'Temperature', kind: 'number', min: 0, max: 2, step: 0.1 },
    { key: 'maxTokens', label: 'Token 上限', kind: 'number', min: 1, max: 4_096, step: 1 },
  ],
  condition: [
    ...commonConfigFields,
    {
      key: 'expression',
      label: '条件字段 / 表达式',
      kind: 'text',
      required: true,
      maxLength: 2_048,
      placeholder: '例如 status',
      variableMode: 'interpolation',
    },
    {
      key: 'operator',
      label: '比较方式',
      kind: 'select',
      options: selectOptions.conditionOperator,
    },
    {
      key: 'compareValue',
      label: '比较值',
      kind: 'text',
      maxLength: 2_048,
      placeholder: '为空 / 不为空时不需要填写',
      variableMode: 'interpolation',
    },
  ],
  http: [
    ...commonConfigFields,
    { key: 'method', label: '请求方法', kind: 'select', options: selectOptions.httpMethod },
    {
      key: 'url',
      label: 'URL',
      kind: 'text',
      required: true,
      maxLength: 2_048,
      placeholder: 'https://api.example.com/v1/items',
      helpText: '仅能访问服务端已批准的 HTTPS 目标；变量不能修改协议、主机或端口。',
      variableMode: 'interpolation',
    },
    {
      key: 'queryParams',
      label: 'Query 参数',
      kind: 'key-value-list',
      maxLength: 4_000,
      helpText: '值可使用上游标量变量；敏感凭据请勿填写。',
      variableMode: 'interpolation',
    },
    {
      key: 'headers',
      label: '请求 Headers',
      kind: 'key-value-list',
      maxLength: 4_000,
      helpText: '敏感认证头、Cookie、Host 和代理控制头会被拒绝。',
      variableMode: 'interpolation',
    },
    {
      key: 'bodyType',
      label: 'Body 类型',
      kind: 'select',
      options: [
        { value: 'none', label: '无' },
        { value: 'json', label: 'JSON' },
        { value: 'text', label: '文本' },
      ],
    },
    {
      key: 'body',
      label: '请求 Body',
      kind: 'json-template',
      maxLength: 64_000,
      rows: 8,
      placeholder: 'JSON 模板，例如 {"message":"{{start.output.message}}"}',
      helpText: 'JSON 字符串叶子支持变量；完整变量引用会保留原始 JSON 类型。',
      variableMode: 'json-template',
    },
    {
      key: 'contentType',
      label: 'Content-Type',
      kind: 'select',
      options: [
        { value: 'application/json', label: 'application/json' },
        { value: 'text/plain', label: 'text/plain' },
      ],
    },
    { key: 'timeoutMs', label: '超时（毫秒）', kind: 'number', min: 100, max: 60_000, step: 100 },
    {
      key: 'maxResponseBytes',
      label: '响应大小上限（字节）',
      kind: 'number',
      min: 1_024,
      max: 100_000,
      step: 1_024,
    },
    {
      key: 'responseBodyPath',
      label: '响应字段路径（JSON Pointer）',
      kind: 'text',
      maxLength: 512,
      placeholder: '留空使用整个 Body，例如 /data/id',
    },
    { key: 'failOnNon2xx', label: '4xx/5xx 使节点失败', kind: 'boolean' },
    {
      key: 'maxAttempts',
      label: 'GET 最大尝试次数',
      kind: 'number',
      min: 1,
      max: 3,
      step: 1,
      helpText: '仅 GET 可配置有限重试；已发送或结果不确定的请求不会重发。',
    },
  ],
  template: [
    ...commonConfigFields,
    {
      key: 'template',
      label: '模板文本',
      kind: 'textarea',
      required: true,
      maxLength: 20_000,
      rows: 8,
      placeholder: '输入模板内容，可插入上游文本变量。',
      variableMode: 'interpolation',
    },
  ],
  knowledge: [
    ...commonConfigFields,
    {
      key: 'knowledgeBaseId',
      label: '知识库',
      kind: 'reference',
      required: true,
      maxLength: 160,
      placeholder: '选择或输入当前工作空间的知识库 ID',
      helpText: '只能检索当前工作空间下已完成索引的知识库；跨工作空间引用将被拒绝。',
    },
    {
      key: 'query',
      label: '检索问题',
      kind: 'textarea',
      required: true,
      maxLength: 4_000,
      rows: 4,
      placeholder: '输入检索问题，可插入上游变量，例如 {{start.output.question}}',
      variableMode: 'interpolation',
    },
    {
      key: 'topK',
      label: '返回分块数（Top K）',
      kind: 'number',
      min: 1,
      max: 10,
      step: 1,
      helpText: '最多返回 10 条按余弦相似度排序的真实文档分块。',
    },
    {
      key: 'minScore',
      label: '最低相似度阈值',
      kind: 'number',
      min: 0,
      max: 1,
      step: 0.05,
      helpText: '过滤低于阈值的检索结果；设为 0 表示返回 Top K 全部命中。',
    },
  ],
  agent: [
    ...commonConfigFields,
    {
      key: 'modelProfileId',
      label: '模型配置 ID',
      kind: 'reference',
      required: true,
      maxLength: 160,
      placeholder: 'default',
      helpText: '引用 Worker 服务端已配置的模型 Profile；不在工作流中保存密钥。',
    },
    {
      key: 'instructions',
      label: 'Agent 指令',
      kind: 'textarea',
      required: true,
      maxLength: 20_000,
      rows: 6,
      placeholder: '描述 Agent 的任务与边界。',
      variableMode: 'interpolation',
    },
    {
      key: 'prompt',
      label: 'User Prompt',
      kind: 'textarea',
      maxLength: 20_000,
      rows: 4,
      placeholder: '可插入上游变量；留空时使用本次工作流输入。',
      variableMode: 'interpolation',
    },
    {
      key: 'toolIds',
      label: '允许的工具',
      kind: 'multi-select',
      options: AGENT_TOOL_DEFINITIONS.map(({ id, title }) => ({ value: id, label: title })),
      helpText: '仅能选择服务端注册的工具；HTTP 工具仅执行受控 GET。',
    },
    { key: 'temperature', label: 'Temperature', kind: 'number', min: 0, max: 2, step: 0.1 },
    { key: 'maxTokens', label: '单次输出 Token 上限', kind: 'number', min: 1, max: 4096, step: 1 },
    { key: 'maxSteps', label: '最大步骤数', kind: 'number', min: 1, max: 12, step: 1 },
    { key: 'maxToolCalls', label: '最大工具调用数', kind: 'number', min: 0, max: 8, step: 1 },
    {
      key: 'timeoutMs',
      label: '执行超时（毫秒）',
      kind: 'number',
      min: 100,
      max: 60000,
      step: 100,
    },
    { key: 'tokenBudget', label: 'Token 预算', kind: 'number', min: 1, max: 32768, step: 1 },
  ],
} as const satisfies Record<string, readonly NodeConfigFieldDefinition[]>;

export const BUILT_IN_NODE_DEFINITIONS = [
  {
    type: START_NODE_TYPE,
    version: 1,
    title: 'Start',
    description: '定义工作流入口，接收本次运行输入。',
    keywords: ['开始', '入口', 'input'],
    category: '基础',
    icon: 'start',
    tone: 'green',
    defaultName: 'Start',
    defaultSummary: '工作流入口',
    inputs: [],
    outputs: [outputPort()],
    defaultConfig: { name: 'Start', summary: '工作流入口' },
    configSchemaVersion: 1,
    configFields: configFields.basic,
    capabilities: ['entry'],
  },
  {
    type: END_NODE_TYPE,
    version: 1,
    title: 'End',
    description: '结束当前工作流并定义结果出口。',
    keywords: ['结束', '出口', 'output'],
    category: '基础',
    icon: 'end',
    tone: 'neutral',
    defaultName: 'End',
    defaultSummary: '工作流结果出口',
    inputs: [inputPort()],
    outputs: [],
    defaultConfig: { name: 'End', summary: '工作流结果出口', resultTemplate: '' },
    configSchemaVersion: 1,
    configFields: configFields.end,
    capabilities: ['terminal'],
  },
  {
    type: LLM_NODE_TYPE,
    version: 1,
    title: 'LLM',
    description: '使用已配置的模型生成或整理内容。',
    keywords: ['模型', '大语言模型', 'prompt', 'llm'],
    category: 'AI 模型',
    icon: 'llm',
    tone: 'violet',
    defaultName: 'LLM',
    defaultSummary: '调用模型生成内容，模型配置将在后续阶段接入。',
    inputs: [inputPort()],
    outputs: [outputPort()],
    outputSchemas: { output: textOutputSchema },
    defaultConfig: {
      name: 'LLM',
      summary: '调用模型生成内容',
      modelProfileId: '',
      prompt: '',
      systemPrompt: '',
      temperature: 0.7,
      maxTokens: 1024,
    },
    configSchemaVersion: 1,
    configFields: configFields.llm,
    capabilities: ['llm'],
  },
  {
    type: CONDITION_NODE_TYPE,
    version: 1,
    title: 'Condition',
    description: '根据条件产生 True 或 False 两条出口。',
    keywords: ['条件', '判断', '分支', 'true', 'false'],
    category: '逻辑控制',
    icon: 'condition',
    tone: 'amber',
    defaultName: 'Condition',
    defaultSummary: '配置条件规则并选择 True / False 出口；本阶段不执行规则。',
    inputs: [inputPort()],
    outputs: [outputPort('true', 'True'), outputPort('false', 'False')],
    outputSchemas: {
      true: objectOutputSchema({ result: { type: 'boolean' } }),
      false: objectOutputSchema({ result: { type: 'boolean' } }),
    },
    defaultConfig: {
      name: 'Condition',
      summary: '条件分支',
      expression: '',
      operator: 'is_empty',
      compareValue: '',
    },
    configSchemaVersion: 1,
    configFields: configFields.condition,
    capabilities: ['branch'],
  },
  {
    type: HTTP_REQUEST_NODE_TYPE,
    version: 1,
    title: 'HTTP Request',
    description: '通过服务端批准的目标发起受控 HTTP 请求。',
    keywords: ['http', 'request', '请求', '接口', 'url'],
    category: '工具调用',
    icon: 'http',
    tone: 'orange',
    defaultName: 'HTTP Request',
    defaultSummary: '通过服务端安全策略执行 HTTP 请求。',
    inputs: [inputPort()],
    outputs: [outputPort()],
    outputSchemas: {
      output: objectOutputSchema(
        {
          statusCode: { type: 'number' },
          ok: { type: 'boolean' },
          headers: { type: 'object', additionalProperties: true },
          body: {},
          text: { type: 'string' },
          durationMs: { type: 'number' },
        },
        ['statusCode', 'ok', 'headers', 'body', 'text', 'durationMs'],
      ),
    },
    defaultConfig: {
      name: 'HTTP Request',
      summary: 'HTTP 请求配置',
      method: 'GET',
      url: '',
      queryParams: [],
      headers: [],
      bodyType: 'none',
      body: '',
      contentType: 'application/json',
      timeoutMs: 10_000,
      maxResponseBytes: 65_536,
      responseBodyPath: '',
      failOnNon2xx: true,
      maxAttempts: 1,
    },
    configSchemaVersion: 1,
    configFields: configFields.http,
    capabilities: ['http'],
  },
  {
    type: TEMPLATE_NODE_TYPE,
    version: 1,
    title: 'Template',
    description: '组织文本模板，为后续变量插值预留配置。',
    keywords: ['模板', '文本', 'template', 'format'],
    category: '数据处理',
    icon: 'template',
    tone: 'blue',
    defaultName: 'Template',
    defaultSummary: '模板内容与变量插值将在后续阶段配置。',
    inputs: [inputPort()],
    outputs: [outputPort()],
    outputSchemas: { output: textOutputSchema },
    defaultConfig: { name: 'Template', summary: '文本模板', template: '' },
    configSchemaVersion: 1,
    configFields: configFields.template,
  },
  {
    type: KNOWLEDGE_RETRIEVAL_NODE_TYPE,
    version: 1,
    title: 'Knowledge Retrieval',
    description: '检索当前工作空间已索引的知识库文档分块，输出上下文文本与可溯源 Citation。',
    keywords: ['知识库', '检索', 'rag', 'retrieval', 'search', 'citation'],
    category: '知识检索',
    icon: 'knowledge',
    tone: 'teal',
    defaultName: 'Knowledge Retrieval',
    defaultSummary: 'pgvector 知识库检索与引用溯源',
    inputs: [inputPort()],
    outputs: [outputPort()],
    outputSchemas: {
      output: objectOutputSchema({
        context: { type: 'string' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              datasetId: { type: 'string' },
              documentId: { type: 'string' },
              documentName: { type: 'string' },
              chunkId: { type: 'string' },
              chunkIndex: { type: 'integer' },
              page: { type: 'integer' },
              excerpt: { type: 'string' },
              text: { type: 'string' },
              score: { type: 'number' },
              sourceStart: { type: 'integer' },
              sourceEnd: { type: 'integer' },
              indexVersion: { type: 'integer' },
            },
            required: [
              'datasetId',
              'documentId',
              'documentName',
              'chunkId',
              'chunkIndex',
              'excerpt',
              'text',
              'score',
              'sourceStart',
              'sourceEnd',
              'indexVersion',
            ],
          },
        },
        citations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              datasetId: { type: 'string' },
              documentId: { type: 'string' },
              documentName: { type: 'string' },
              chunkId: { type: 'string' },
              chunkIndex: { type: 'integer' },
              page: { type: 'integer' },
              excerpt: { type: 'string' },
              sourceStart: { type: 'integer' },
              sourceEnd: { type: 'integer' },
              score: { type: 'number' },
              indexVersion: { type: 'integer' },
            },
            required: [
              'datasetId',
              'documentId',
              'documentName',
              'chunkId',
              'chunkIndex',
              'excerpt',
              'sourceStart',
              'sourceEnd',
              'score',
              'indexVersion',
            ],
          },
        },
        hitCount: { type: 'integer' },
        notice: { type: 'string' },
      }),
    },
    defaultConfig: {
      name: 'Knowledge Retrieval',
      summary: 'pgvector 知识库检索',
      knowledgeBaseId: '',
      query: '',
      topK: 5,
      minScore: 0,
    },
    configSchemaVersion: 1,
    configFields: configFields.knowledge,
    capabilities: ['knowledge'],
  },
  {
    type: AGENT_NODE_TYPE,
    version: 1,
    title: 'Agent',
    description: '通过服务端注册工具执行受限的多轮模型调用。',
    keywords: ['智能体', 'agent', '工具', 'tool'],
    category: 'AI 模型',
    icon: 'agent',
    tone: 'violet',
    defaultName: 'Agent',
    defaultSummary: '受控 Agent 工具调用',
    inputs: [inputPort()],
    outputs: [outputPort()],
    outputSchemas: { output: objectOutputSchema({ result: {} }) },
    defaultConfig: {
      name: 'Agent',
      summary: 'Agent 配置',
      modelProfileId: 'default',
      instructions: '',
      prompt: '',
      toolIds: [],
      temperature: 0.7,
      maxTokens: 1024,
      maxSteps: 6,
      maxToolCalls: 4,
      timeoutMs: 30_000,
      tokenBudget: 8192,
    },
    configSchemaVersion: 1,
    configFields: configFields.agent,
    capabilities: ['agent', 'tools'],
  },
] as const satisfies readonly NodeDefinition[];
export type PaletteNodeDefinition = (typeof BUILT_IN_NODE_DEFINITIONS)[number];

export const LEGACY_NODE_DEFINITION: NodeDefinition = {
  type: LEGACY_PLACEHOLDER_NODE_TYPE,
  version: 1,
  title: '处理节点',
  description: '兼容阶段 2A 的通用画布交互节点。',
  keywords: ['旧版', '兼容', '处理'],
  category: '基础',
  icon: 'legacy',
  tone: 'neutral',
  defaultName: '处理节点',
  defaultSummary: '兼容旧版草稿；此节点不执行模型或工具。',
  inputs: [inputPort()],
  outputs: [outputPort()],
  outputSchemas: { output: objectOutputSchema({ value: {} }) },
  defaultConfig: { name: '处理节点', summary: '画布交互占位节点' },
  configSchemaVersion: 1,
  configFields: configFields.basic,
  paletteVisible: false,
  deprecated: true,
};

const nonBlankString = (message: string, maxLength: number) =>
  z
    .string({ error: '请输入文本。' })
    .max(maxLength, `内容不能超过 ${maxLength} 个字符。`)
    .refine((value) => value.trim().length > 0, message);

export const NODE_CONFIG_SCHEMAS = {
  [START_NODE_TYPE]: z.object(commonConfigShape).strict(),
  [END_NODE_TYPE]: z
    .object({ ...commonConfigShape, resultTemplate: z.string().max(20_000).optional() })
    .strict(),
  [LLM_NODE_TYPE]: z
    .object({
      ...commonConfigShape,
      modelProfileId: z
        .string({ error: '请输入模型配置 ID。' })
        .trim()
        .min(1, '请填写模型配置 ID。')
        .max(160),
      prompt: nonBlankString('请填写 Prompt 模板。', 20_000),
      systemPrompt: z.string().max(20_000).optional(),
      temperature: z
        .number({ error: '请输入数值。' })
        .min(0, 'Temperature 不能小于 0。')
        .max(2, 'Temperature 不能大于 2。')
        .default(0.7),
      maxTokens: z
        .number({ error: '请输入 Token 数值。' })
        .int('Token 上限必须为整数。')
        .min(1, 'Token 上限至少为 1。')
        .max(128_000, 'Token 上限不能超过 128000。')
        .default(1024),
    })
    .strict(),
  [CONDITION_NODE_TYPE]: z
    .object({
      ...commonConfigShape,
      expression: nonBlankString('请填写条件字段或表达式。', 2_048),
      operator: z
        .enum(
          [
            'equals',
            'not_equals',
            'contains',
            'greater_than',
            'less_than',
            'is_empty',
            'is_not_empty',
          ],
          { error: '请选择有效的比较方式。' },
        )
        .default('is_empty'),
      compareValue: z.string({ error: '请输入比较值文本。' }).max(2_048).default(''),
    })
    .strict()
    .superRefine((config, context) => {
      if (
        config.operator !== 'is_empty' &&
        config.operator !== 'is_not_empty' &&
        !config.compareValue.trim()
      ) {
        context.addIssue({
          code: 'custom',
          path: ['compareValue'],
          message: '当前比较方式需要填写比较值。',
        });
      }
    }),
  [HTTP_REQUEST_NODE_TYPE]: z
    .object({
      ...commonConfigShape,
      method: z
        .enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], { error: '请选择有效的请求方法。' })
        .default('GET'),
      url: z.string({ error: '请输入 URL。' }).trim().max(2_048),
      queryParams: z
        .array(
          z
            .object({
              key: z.string().trim().min(1).max(128),
              value: z.string().max(4_096),
            })
            .strict(),
        )
        .max(50)
        .default([]),
      headers: z
        .array(
          z
            .object({
              key: z.string().trim().min(1).max(128),
              value: z.string().max(4_096),
            })
            .strict(),
        )
        .max(50)
        .default([]),
      bodyType: z.enum(['none', 'json', 'text']).default('none'),
      body: z.string().max(64_000).default(''),
      contentType: z.enum(['application/json', 'text/plain']).default('application/json'),
      timeoutMs: z.number().int().min(100).max(60_000).default(10_000),
      maxResponseBytes: z.number().int().min(1_024).max(100_000).default(65_536),
      responseBodyPath: z
        .string()
        .max(512)
        .refine(
          (value) =>
            value === '' ||
            (value.startsWith('/') &&
              !value
                .split('/')
                .some((segment) =>
                  ['__proto__', 'prototype', 'constructor'].includes(
                    segment.replaceAll('~1', '/').replaceAll('~0', '~'),
                  ),
                )),
          'JSON Pointer 必须以 / 开头，且不能访问危险属性。',
        )
        .default(''),
      failOnNon2xx: z.boolean().default(true),
      maxAttempts: z.number().int().min(1).max(3).default(1),
    })
    .strict()
    .superRefine((config, context) => {
      if (config.url) {
        const authority = /^https?:\/\/([^/?#]*)/i.exec(config.url)?.[1] ?? '';
        try {
          const normalized = config.url.replace(/\{\{[^{}]+\}\}/g, 'x');
          const parsed = new URL(normalized);
          if (
            !/^https?:$/i.test(parsed.protocol) ||
            !parsed.hostname ||
            parsed.username ||
            parsed.password ||
            /\{\{/.test(authority)
          )
            throw new Error();
          if ([...parsed.searchParams.keys()].some(isSensitiveCredentialName)) {
            context.addIssue({
              code: 'custom',
              path: ['url'],
              message: 'URL 不能包含疑似凭据类 Query 参数。',
            });
          }
        } catch {
          context.addIssue({
            code: 'custom',
            path: ['url'],
            message: 'URL 必须包含固定 HTTP(S) 协议和主机，变量只能用于路径或查询内容。',
          });
        }
      }
      if (config.maxAttempts > 1 && config.method !== 'GET') {
        context.addIssue({
          code: 'custom',
          path: ['maxAttempts'],
          message: '只有 GET 请求可以配置多次尝试。',
        });
      }
      for (const key of ['queryParams', 'headers'] as const) {
        const seen = new Set<string>();
        config[key].forEach((entry, index) => {
          const normalized = entry.key.toLocaleLowerCase();
          if (seen.has(normalized))
            context.addIssue({
              code: 'custom',
              path: [key, index, 'key'],
              message: '键不能重复。',
            });
          seen.add(normalized);
          if (
            (key === 'headers' || key === 'queryParams') &&
            isSensitiveCredentialName(entry.key)
          ) {
            context.addIssue({
              code: 'custom',
              path: [key, index, 'key'],
              message: '凭据类 Header/Query 参数不允许明文配置；请勿将密钥写入工作流。',
            });
          }
          if (
            key === 'headers' &&
            /^(host|set-cookie|proxy-authorization|proxy-connection|connection|keep-alive|transfer-encoding|content-length|content-type|accept-encoding|te|trailer|upgrade|forwarded|x-forwarded-.+)$/i.test(
              entry.key,
            )
          ) {
            context.addIssue({
              code: 'custom',
              path: [key, index, 'key'],
              message: '代理控制或 Hop-by-hop Header 不允许配置。',
            });
          }
        });
      }
      if (config.bodyType === 'none' && config.body.trim()) {
        context.addIssue({
          code: 'custom',
          path: ['body'],
          message: 'Body 类型为“无”时请清空内容。',
        });
      }
      if (config.bodyType === 'json' && config.body.trim()) {
        try {
          JSON.parse(config.body);
        } catch {
          context.addIssue({ code: 'custom', path: ['body'], message: 'JSON Body 模板格式无效。' });
        }
      }
    }),
  [TEMPLATE_NODE_TYPE]: z
    .object({
      ...commonConfigShape,
      template: nonBlankString('请填写模板文本。', 20_000),
    })
    .strict(),
  [KNOWLEDGE_RETRIEVAL_NODE_TYPE]: z
    .object({
      ...commonConfigShape,
      knowledgeBaseId: z.string({ error: '请输入知识库 ID。' }).trim().max(160).default(''),
      query: nonBlankString('请填写检索问题。', 4_000),
      topK: z
        .number({ error: '请输入返回分块数。' })
        .int('返回分块数必须为整数。')
        .min(1, '至少返回 1 个分块。')
        .max(10, '单次最多返回 10 个分块。')
        .default(5),
      minScore: z
        .number({ error: '请输入最低相似度阈值。' })
        .min(0, '最低相似度不能小于 0。')
        .max(1, '最低相似度不能大于 1。')
        .default(0),
    })
    .strict(),
  [AGENT_NODE_TYPE]: z
    .object({
      ...commonConfigShape,
      modelProfileId: z.string().trim().min(1).max(160).default('default'),
      instructions: nonBlankString('请填写 Agent 指令。', 20_000),
      prompt: z.string().max(20_000).default(''),
      toolIds: z
        .array(
          z.string({ error: '每个工具 ID 必须为文本。' }).trim().min(1, '工具 ID 不能为空。'),
          {
            error: '请输入工具 ID 列表。',
          },
        )
        .max(2, '最多可选择 2 个内置工具。')
        .default([]),
      temperature: z.number().min(0).max(2).default(0.7),
      maxTokens: z.number().int().min(1).max(4096).default(1024),
      maxSteps: z.number().int().min(1).max(12).default(6),
      maxToolCalls: z.number().int().min(0).max(8).default(4),
      timeoutMs: z.number().int().min(100).max(60_000).default(30_000),
      tokenBudget: z.number().int().min(1).max(32_768).default(8192),
    })
    .strict()
    .superRefine((config, context) => {
      if (new Set(config.toolIds).size !== config.toolIds.length) {
        context.addIssue({ code: 'custom', path: ['toolIds'], message: '工具不能重复选择。' });
      }
      if (config.maxToolCalls > config.maxSteps) {
        context.addIssue({
          code: 'custom',
          path: ['maxToolCalls'],
          message: '最大工具调用数不能大于最大步骤数。',
        });
      }
    }),
  [LEGACY_PLACEHOLDER_NODE_TYPE]: z.object(commonConfigShape).strict(),
} as const;

export type NodeConfigType = keyof typeof NODE_CONFIG_SCHEMAS;
export type NodeConfig<T extends NodeConfigType> = z.output<(typeof NODE_CONFIG_SCHEMAS)[T]>;
export type NodeConfigByType = { [Type in NodeConfigType]: NodeConfig<Type> };

export interface NodeConfigValidationIssue {
  readonly path: string;
  readonly message: string;
  readonly code: string;
}

export type NodeConfigValidationResult =
  | { readonly success: true; readonly data: JsonValue }
  | { readonly success: false; readonly issues: readonly NodeConfigValidationIssue[] };

export function getNodeConfigSchema(type: string): z.ZodType | undefined {
  return NODE_CONFIG_SCHEMAS[type as NodeConfigType];
}

export function getNodeConfigFields(
  type: string,
): readonly NodeConfigFieldDefinition[] | undefined {
  return getNodeDefinition(type)?.configFields;
}

export function validateNodeConfig(type: string, value: unknown): NodeConfigValidationResult {
  const schema = getNodeConfigSchema(type);
  if (!schema) {
    return {
      success: false,
      issues: [
        { path: '_form', code: 'unknown_node_type', message: '没有找到该节点的配置 Schema。' },
      ],
    };
  }

  const result = schema.safeParse(value);
  if (!result.success) {
    const issues: NodeConfigValidationIssue[] = [];
    for (const issue of result.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        issues.push(
          ...issue.keys.map((key) => ({
            path: key,
            message: '配置中包含未声明字段。',
            code: issue.code,
          })),
        );
      } else {
        issues.push({
          path: issue.path.length ? issue.path.map(String).join('.') : '_form',
          message: issue.message,
          code: issue.code,
        });
      }
    }
    return {
      success: false,
      issues,
    };
  }

  return { success: true, data: result.data as JsonValue };
}

export const nodeRegistry = createNodeRegistry([
  ...BUILT_IN_NODE_DEFINITIONS,
  LEGACY_NODE_DEFINITION,
]);

export function getNodeDefinition(type: string): NodeDefinition | undefined {
  return nodeRegistry.get(type);
}

export function getPaletteNodeDefinitions(): readonly PaletteNodeDefinition[] {
  return BUILT_IN_NODE_DEFINITIONS;
}

export function createDefaultNodeConfig(type: string): JsonValue | undefined {
  const definition = nodeRegistry.get(type);
  return definition ? structuredClone(definition.defaultConfig) : undefined;
}

export function isPaletteNodeType(type: string): type is BuiltInNodeType {
  return BUILT_IN_NODE_DEFINITIONS.some((definition) => definition.type === type);
}
