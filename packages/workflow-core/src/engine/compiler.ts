import {
  CONDITION_NODE_TYPE,
  AGENT_NODE_TYPE,
  END_NODE_TYPE,
  getNodeDefinition,
  HTTP_REQUEST_NODE_TYPE,
  KNOWLEDGE_RETRIEVAL_NODE_TYPE,
  LLM_NODE_TYPE,
  NODE_CONFIG_SCHEMAS,
  START_NODE_TYPE,
  TEMPLATE_NODE_TYPE,
} from '@agentflow/node-contracts';
import { validateWorkflowDefinition } from '@agentflow/workflow-schema';
import type { Citation, JsonValue } from '@agentflow/shared-types';
import type { WorkflowDefinition, WorkflowNodeInstance } from '@agentflow/workflow-schema';
import { createWorkflowGraphIndex, validateWorkflowGraph } from '../graph.js';
import { createVariableAnalysis } from '../variables.js';
import type { VariableAnalysis } from '../variables.js';
import { conditionExecutor, endExecutor, startExecutor, templateExecutor } from './executors.js';
import { ExecutionError } from './types.js';
import type {
  CompilationResult,
  ExecutionIssue,
  AgentNodeRequest,
  HttpNodeRequest,
  HttpNodeResponse,
  NodeExecutionContext,
  NodeExecutor,
  PlannedNode,
} from './types.js';
import type { WorkflowCompileOptions } from './types.js';
import { compileValue } from './values.js';

function bind<Type extends string, Config>(
  executor: NodeExecutor<Type, Config>,
  config: Config,
): PlannedNode['execute'] {
  const execute = executor.execute;
  return (context) => execute(config, context);
}

function configFor<Config>(
  node: WorkflowNodeInstance,
  schema: { safeParse(value: unknown): { success: true; data: Config } | { success: false } },
): Config {
  const result = schema.safeParse(node.config);
  if (!result.success) {
    throw new ExecutionError({
      code: 'INVALID_NODE_CONFIG',
      nodeId: node.id,
      message: '节点配置不符合已注册的 Schema。',
    });
  }
  return result.data;
}

type CompiledJsonValue = (context: NodeExecutionContext) => JsonValue;

function compileJsonTemplate(
  value: JsonValue,
  nodeId: string,
  analysis: VariableAnalysis,
): CompiledJsonValue {
  if (typeof value === 'string') return compileValue(value, nodeId, analysis, 'result');
  if (Array.isArray(value)) {
    const items = value.map((item) => compileJsonTemplate(item, nodeId, analysis));
    return (context) => items.map((item) => item(context));
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(
      ([key, item]) => [key, compileJsonTemplate(item, nodeId, analysis)] as const,
    );
    return (context) => Object.fromEntries(entries.map(([key, item]) => [key, item(context)]));
  }
  return () => value;
}

function jsonPointer(value: JsonValue, pointer: string, nodeId: string): JsonValue {
  if (!pointer) return value;
  let current: JsonValue | undefined = value;
  for (const rawSegment of pointer.slice(1).split('/')) {
    if (/~(?![01])/.test(rawSegment)) {
      throw new ExecutionError({
        code: 'HTTP_INVALID_CONFIG',
        nodeId,
        message: '响应 JSON Pointer 转义格式无效。',
      });
    }
    const segment = rawSegment.replaceAll('~1', '/').replaceAll('~0', '~');
    if (['__proto__', 'constructor', 'prototype'].includes(segment)) {
      throw new ExecutionError({
        code: 'HTTP_INVALID_CONFIG',
        nodeId,
        message: '响应 JSON Pointer 不能访问危险属性。',
      });
    }
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) current = undefined;
      else current = current[Number(segment)];
    } else if (current !== null && typeof current === 'object') {
      current = Object.hasOwn(current, segment) ? current[segment] : undefined;
    } else current = undefined;
  }
  if (current === undefined) {
    throw new ExecutionError({
      code: 'HTTP_INVALID_RESPONSE',
      nodeId,
      message: '响应中不存在配置的 JSON Pointer 字段。',
    });
  }
  return current;
}

function compileHttpNode(
  node: WorkflowNodeInstance,
  analysis: VariableAnalysis,
  options: WorkflowCompileOptions,
): PlannedNode['execute'] {
  const config = configFor(node, NODE_CONFIG_SCHEMAS[HTTP_REQUEST_NODE_TYPE]);
  const execute = options.executeHttp;
  const urlAuthority = /^https?:\/\/([^/?#]*)/i.exec(config.url)?.[1] ?? '';
  if (!config.url || /\{\{/.test(urlAuthority) || !/^https?:\/\//i.test(config.url)) {
    throw new ExecutionError({
      code: 'HTTP_INVALID_CONFIG',
      nodeId: node.id,
      message: 'URL 必须包含固定的 HTTP(S) 协议和主机；变量只能用于路径或查询内容。',
    });
  }
  const url = compileValue(config.url, node.id, analysis);
  const queryParams = config.queryParams.map(({ key, value }) => ({
    key,
    value: compileValue(value, node.id, analysis),
  }));
  const headers = config.headers.map(({ key, value }) => ({
    key,
    value: compileValue(value, node.id, analysis),
  }));
  let bodyText: ((context: NodeExecutionContext) => JsonValue) | undefined;
  let bodyJson: CompiledJsonValue | undefined;
  if (config.bodyType === 'text' && config.body) {
    bodyText = compileValue(config.body, node.id, analysis);
  } else if (config.bodyType === 'json' && config.body) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(config.body);
    } catch {
      throw new ExecutionError({
        code: 'HTTP_INVALID_CONFIG',
        nodeId: node.id,
        message: 'JSON Body 模板格式无效；变量引用必须放在 JSON 字符串值中。',
      });
    }
    bodyJson = compileJsonTemplate(parsed as JsonValue, node.id, analysis);
  }

  return async (context) => {
    if (!execute) {
      throw new ExecutionError({
        code: 'HTTP_PROVIDER_NOT_CONFIGURED',
        nodeId: node.id,
        message: 'Worker 未配置 HTTP 执行器。',
      });
    }
    const textValue = (value: JsonValue): string => {
      if (value === null) return '';
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
        return String(value);
      throw new ExecutionError({
        code: 'HTTP_INVALID_CONFIG',
        nodeId: node.id,
        message: 'URL、Query 和 Header 变量必须是字符串、数字、布尔值或 null。',
      });
    };
    const request: HttpNodeRequest = {
      method: config.method,
      url: textValue(url(context)),
      queryParams: queryParams.map(({ key, value }) => ({ key, value: textValue(value(context)) })),
      headers: headers.map(({ key, value }) => ({ key, value: textValue(value(context)) })),
      bodyType: config.bodyType,
      ...(bodyText ? { body: bodyText(context) } : bodyJson ? { body: bodyJson(context) } : {}),
      contentType: config.contentType,
      timeoutMs: config.timeoutMs,
      maxResponseBytes: config.maxResponseBytes,
      responseBodyPath: config.responseBodyPath,
      failOnNon2xx: config.failOnNon2xx,
      maxAttempts: config.maxAttempts,
    };
    const response: HttpNodeResponse = await execute(request, context);
    const body = jsonPointer(response.body, config.responseBodyPath, node.id);
    const ok = response.statusCode >= 200 && response.statusCode < 300;
    if (config.failOnNon2xx && !ok) {
      throw new ExecutionError({
        code: 'HTTP_NON_SUCCESS_STATUS',
        nodeId: node.id,
        message: `HTTP 请求返回状态码 ${response.statusCode}。`,
      });
    }
    const output: JsonValue = {
      statusCode: response.statusCode,
      ok,
      headers: { ...response.headers },
      body,
      text: response.text,
      durationMs: response.durationMs,
    };
    return { ports: { output }, result: output };
  };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function citationToJson(citation: Citation): { [key: string]: JsonValue } {
  return {
    datasetId: citation.datasetId,
    documentId: citation.documentId,
    documentName: citation.documentName,
    chunkId: citation.chunkId,
    chunkIndex: citation.chunkIndex,
    ...(citation.page !== undefined ? { page: citation.page } : {}),
    ...(citation.excerpt !== undefined ? { excerpt: citation.excerpt } : {}),
    sourceStart: citation.sourceStart,
    sourceEnd: citation.sourceEnd,
    score: citation.score,
    indexVersion: citation.indexVersion,
  };
}

function compileKnowledgeNode(
  node: WorkflowNodeInstance,
  analysis: VariableAnalysis,
  options: WorkflowCompileOptions,
): PlannedNode['execute'] {
  const config = configFor(node, NODE_CONFIG_SCHEMAS[KNOWLEDGE_RETRIEVAL_NODE_TYPE]);
  if (!uuidPattern.test(config.knowledgeBaseId)) {
    throw new ExecutionError({
      code: 'INVALID_NODE_CONFIG',
      nodeId: node.id,
      message: 'Knowledge Retrieval 节点必须配置有效的知识库 ID。',
    });
  }
  const query = compileValue(config.query, node.id, analysis);
  const execute = options.executeKnowledge;
  return async (context) => {
    if (!execute) {
      throw new ExecutionError({
        code: 'KNOWLEDGE_PROVIDER_NOT_CONFIGURED',
        nodeId: node.id,
        message: 'Worker 未配置知识库检索执行器。',
      });
    }
    const resolvedQuery = String(query(context)).trim();
    if (!resolvedQuery) {
      throw new ExecutionError({
        code: 'KNOWLEDGE_QUERY_EMPTY',
        nodeId: node.id,
        message: '知识库检索问题不能为空。',
      });
    }
    const response = await execute(
      {
        datasetId: config.knowledgeBaseId,
        query: resolvedQuery,
        topK: config.topK,
        minScore: config.minScore,
      },
      context,
    );
    const citationsJson = response.citations.map(citationToJson);
    const resultsJson = response.results.map((item) => ({
      ...citationToJson(item),
      text: item.text,
    }));
    const output: JsonValue = {
      context: response.context,
      results: resultsJson,
      citations: citationsJson,
      hitCount: response.hitCount,
      notice: response.notice,
    };
    return {
      ports: { output },
      metadata: {
        datasetId: response.datasetId,
        provider: response.provider,
        model: response.model,
        dimension: response.dimension,
        hitCount: response.hitCount,
        notice: response.notice,
        citations: citationsJson,
      },
    };
  };
}

function compileNode(
  node: WorkflowNodeInstance,
  analysis: VariableAnalysis,
  options: WorkflowCompileOptions,
): PlannedNode['execute'] {
  if (getNodeDefinition(node.type)?.version === node.definitionVersion) {
    const value = (text: string, mode?: 'text' | 'operand' | 'result') =>
      compileValue(text, node.id, analysis, mode);
    switch (node.type) {
      case LLM_NODE_TYPE: {
        if (!options.enableLlm) break;
        const config = configFor(node, NODE_CONFIG_SCHEMAS[node.type]);
        if (config.maxTokens > 4096)
          throw new ExecutionError({
            code: 'LLM_INVALID_PARAMETERS',
            nodeId: node.id,
            message: 'LLM 节点最多请求 4096 个输出 Token。',
          });
        const user = value(config.prompt);
        const system = config.systemPrompt ? value(config.systemPrompt) : undefined;
        const execute = options.executeLlm;
        return async (context) => {
          if (!execute)
            throw new ExecutionError({
              code: 'LLM_PROVIDER_NOT_CONFIGURED',
              message: 'Worker 未配置模型执行器。',
            });
          const messages = [
            ...(system ? [{ role: 'system' as const, content: String(system(context)) }] : []),
            { role: 'user' as const, content: String(user(context)) },
          ];
          return execute(
            {
              modelProfileId: config.modelProfileId,
              messages,
              temperature: config.temperature,
              maxTokens: config.maxTokens,
            },
            context,
          );
        };
      }
      case AGENT_NODE_TYPE: {
        if (!options.enableAgent) break;
        const config = configFor(node, NODE_CONFIG_SCHEMAS[node.type]);
        const instructions = value(config.instructions);
        const prompt = value(config.prompt);
        const execute = options.executeAgent;
        return async (context) => {
          if (!execute)
            throw new ExecutionError({
              code: 'LLM_PROVIDER_NOT_CONFIGURED',
              nodeId: node.id,
              message: 'Worker 未配置 Agent 执行器。',
            });
          const request: AgentNodeRequest = {
            modelProfileId: config.modelProfileId,
            instructions: String(instructions(context)),
            prompt: String(prompt(context)),
            toolIds: config.toolIds,
            temperature: config.temperature,
            maxTokens: config.maxTokens,
            maxSteps: config.maxSteps,
            maxToolCalls: config.maxToolCalls,
            timeoutMs: config.timeoutMs,
            tokenBudget: config.tokenBudget,
          };
          return execute(request, context);
        };
      }
      case HTTP_REQUEST_NODE_TYPE:
        if (!options.enableHttp) break;
        return compileHttpNode(node, analysis, options);
      case KNOWLEDGE_RETRIEVAL_NODE_TYPE:
        if (!options.enableKnowledge) break;
        return compileKnowledgeNode(node, analysis, options);
      case START_NODE_TYPE:
        configFor(node, NODE_CONFIG_SCHEMAS[node.type]);
        return bind(startExecutor, analysis.definition.inputs);
      case TEMPLATE_NODE_TYPE: {
        const { template } = configFor(node, NODE_CONFIG_SCHEMAS[node.type]);
        return bind(templateExecutor, value(template));
      }
      case CONDITION_NODE_TYPE: {
        const { expression, operator, compareValue } = configFor(
          node,
          NODE_CONFIG_SCHEMAS[node.type],
        );
        return bind(conditionExecutor, {
          operator,
          left: value(expression, 'operand'),
          ...(operator === 'is_empty' || operator === 'is_not_empty'
            ? {}
            : { right: value(compareValue, 'operand') }),
        });
      }
      case END_NODE_TYPE: {
        const { resultTemplate } = configFor(node, NODE_CONFIG_SCHEMAS[node.type]);
        return bind(endExecutor, resultTemplate ? value(resultTemplate, 'result') : undefined);
      }
    }
  }
  throw new ExecutionError({
    code: 'EXECUTOR_NOT_IMPLEMENTED',
    nodeId: node.id,
    message: '当前节点类型或版本没有执行器。',
  });
}

export function compileWorkflow(
  definition: unknown,
  options: WorkflowCompileOptions = {},
): CompilationResult {
  let snapshot: WorkflowDefinition;
  try {
    const copy: unknown = structuredClone(definition);
    if (!validateWorkflowDefinition(copy)) throw new Error();
    snapshot = copy;
  } catch {
    return {
      ok: false,
      issues: [
        { code: 'INVALID_DEFINITION', message: '工作流快照不符合 WorkflowDefinition 1.0。' },
      ],
    };
  }
  const graph = createWorkflowGraphIndex(snapshot);
  const validation = validateWorkflowGraph(snapshot, graph);
  const issues: ExecutionIssue[] = [];
  if (options.enableLlm && snapshot.nodes.filter(({ type }) => type === LLM_NODE_TYPE).length > 4) {
    return {
      ok: false,
      issues: [{ code: 'LLM_INVALID_PARAMETERS', message: '每次运行最多允许四个 LLM 节点。' }],
    };
  }
  if (!validation.valid || !validation.topologicalOrder) {
    return {
      ok: false,
      issues: [
        {
          code: 'INVALID_GRAPH',
          message: '工作流图未通过结构校验。',
          graphIssues: validation.issues.filter(({ severity }) => severity === 'error'),
        },
      ],
    };
  }

  for (const edge of snapshot.edges) Object.freeze(edge);
  const analysis = createVariableAnalysis(snapshot, graph);
  const nodes = new Map<string, PlannedNode>();
  for (const id of validation.topologicalOrder) {
    const node = graph.nodesById.get(id);
    if (!node) throw new Error('Validated topological order references a missing node.');
    try {
      nodes.set(
        id,
        Object.freeze({
          id,
          type: node.type,
          incoming: Object.freeze([...(graph.incoming.get(id) ?? [])]),
          outgoing: Object.freeze([...(graph.outgoing.get(id) ?? [])]),
          execute: compileNode(node, analysis, options),
        }),
      );
    } catch (error) {
      if (!(error instanceof ExecutionError)) throw error;
      issues.push(error.issue);
    }
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    plan: Object.freeze({
      workflowId: snapshot.workflowId,
      schemaVersion: snapshot.schemaVersion,
      timeoutMs: snapshot.settings.timeoutMs,
      maxSteps: snapshot.settings.maxSteps,
      nodes: Object.freeze([...nodes.values()]),
      getNode: (id: string) => nodes.get(id),
    }),
  };
}
