import { describe, expect, it, vi } from 'vitest';
import { createEmptyWorkflowDefinition } from '@agentflow/workflow-schema';
import type { WorkflowDefinition, WorkflowNodeInstance } from '@agentflow/workflow-schema';
import { compileWorkflow, ExecutionError, executeWorkflow } from '../src/index.js';
import type { KnowledgeRetrievalNodeResponse } from '../src/index.js';

const DATASET_ID = '11111111-1111-4111-8111-111111111111';

function node(id: string, type: string, config: Record<string, unknown>): WorkflowNodeInstance {
  return { id, type: `core.${type}`, definitionVersion: 1, config };
}

function ragFixture(overrides: Record<string, unknown> = {}): WorkflowDefinition {
  const definition = createEmptyWorkflowDefinition('rag-fixture');
  definition.inputs = {
    type: 'object',
    properties: { question: { type: 'string' } },
    required: ['question'],
    additionalProperties: false,
  };
  definition.nodes = [
    node('start', 'start', { name: 'Start' }),
    node('knowledge', 'knowledge_retrieval', {
      name: 'Knowledge Retrieval',
      knowledgeBaseId: DATASET_ID,
      query: '{{start.output.question}}',
      topK: 3,
      minScore: 0.1,
      ...overrides,
    }),
    node('llm', 'llm', {
      name: 'Answer LLM',
      modelProfileId: 'default',
      prompt: '问题：{{start.output.question}}\n证据：\n{{knowledge.output.context}}',
      temperature: 0.2,
      maxTokens: 256,
    }),
    node('end', 'end', {
      name: 'End',
      resultTemplate: '{{llm.output.text}}',
    }),
  ];
  definition.edges = [
    {
      id: 'start-knowledge',
      source: 'start',
      sourcePort: 'output',
      target: 'knowledge',
      targetPort: 'input',
    },
    {
      id: 'knowledge-llm',
      source: 'knowledge',
      sourcePort: 'output',
      target: 'llm',
      targetPort: 'input',
    },
    {
      id: 'llm-end',
      source: 'llm',
      sourcePort: 'output',
      target: 'end',
      targetPort: 'input',
    },
  ];
  return definition;
}

const sampleRetrieval: KnowledgeRetrievalNodeResponse = {
  datasetId: DATASET_ID,
  context:
    '[来源 1] 文档：运维手册.pdf | 位置：第 2 页 | 相似度：0.812\nWorker 通过 BullMQ 消费任务。',
  results: [
    {
      datasetId: DATASET_ID,
      documentId: '22222222-2222-4222-8222-222222222222',
      documentName: '运维手册.pdf',
      chunkId: '33333333-3333-4333-8333-333333333333',
      chunkIndex: 1,
      page: 2,
      excerpt: 'Worker 通过 BullMQ 消费任务。',
      text: 'Worker 通过 BullMQ 消费任务。',
      sourceStart: 0,
      sourceEnd: 18,
      score: 0.812,
      indexVersion: 1,
    },
    {
      datasetId: DATASET_ID,
      documentId: '44444444-4444-4444-8444-444444444444',
      documentName: '审批规范.txt',
      chunkId: '55555555-5555-4555-8555-555555555555',
      chunkIndex: 0,
      excerpt: '审批默认有效期 30 分钟。',
      text: '审批默认有效期 30 分钟。',
      sourceStart: 0,
      sourceEnd: 13,
      score: 0.501,
      indexVersion: 2,
    },
  ],
  citations: [
    {
      datasetId: DATASET_ID,
      documentId: '22222222-2222-4222-8222-222222222222',
      documentName: '运维手册.pdf',
      chunkId: '33333333-3333-4333-8333-333333333333',
      chunkIndex: 1,
      page: 2,
      excerpt: 'Worker 通过 BullMQ 消费任务。',
      sourceStart: 0,
      sourceEnd: 18,
      score: 0.812,
      indexVersion: 1,
    },
    {
      datasetId: DATASET_ID,
      documentId: '44444444-4444-4444-8444-444444444444',
      documentName: '审批规范.txt',
      chunkId: '55555555-5555-4555-8555-555555555555',
      chunkIndex: 0,
      excerpt: '审批默认有效期 30 分钟。',
      sourceStart: 0,
      sourceEnd: 13,
      score: 0.501,
      indexVersion: 2,
    },
  ],
  hitCount: 2,
  provider: 'mock',
  model: 'mock-hash-bow-384',
  dimension: 384,
  notice: '当前为确定性 MockEmbedding 测试管线，不代表真实语义检索质量。',
};

describe('Knowledge Retrieval workflow executor adapter', () => {
  it('runs Start -> Knowledge -> LLM -> End and preserves grounded citations without fabricating pages', async () => {
    const executeKnowledge = vi.fn(async () => sampleRetrieval);
    const executeLlm = vi.fn(async (request) => ({
      ports: {
        output: {
          text: `基于证据回答：${request.messages.at(-1)?.content ?? ''}`,
        },
      },
    }));
    const compiled = compileWorkflow(ragFixture(), {
      enableKnowledge: true,
      enableLlm: true,
      executeKnowledge,
      executeLlm,
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));

    const result = await executeWorkflow(
      compiled.plan,
      { question: 'Worker 如何消费任务？' },
      { runId: 'rag-run-1', snapshotId: 'rag-snap-1' },
    );

    expect(result.status).toBe('succeeded');
    expect(executeKnowledge).toHaveBeenCalledWith(
      {
        datasetId: DATASET_ID,
        query: 'Worker 如何消费任务？',
        topK: 3,
        minScore: 0.1,
      },
      expect.objectContaining({ nodeId: 'knowledge' }),
    );
    const knowledgeNode = result.nodes.find((item) => item.nodeId === 'knowledge');
    const output = knowledgeNode?.output?.ports.output as Record<string, unknown>;
    expect(output.hitCount).toBe(2);
    const citations = output.citations as Array<Record<string, unknown>>;
    expect(citations).toHaveLength(2);
    expect(citations[0]?.page).toBe(2);
    expect('page' in citations[1]!).toBe(false);
    expect(result.outputs).toEqual([
      {
        nodeId: 'end',
        value: expect.stringContaining('Worker 通过 BullMQ 消费任务。'),
      },
    ]);
  });

  it('rejects missing or invalid knowledgeBaseId at compile time and propagates forbidden dataset errors', async () => {
    const invalid = compileWorkflow(ragFixture({ knowledgeBaseId: 'not-a-uuid' }), {
      enableKnowledge: true,
      enableLlm: true,
    });
    expect(invalid).toMatchObject({
      ok: false,
      issues: [{ code: 'INVALID_NODE_CONFIG', nodeId: 'knowledge' }],
    });

    const compiled = compileWorkflow(ragFixture(), {
      enableKnowledge: true,
      enableLlm: true,
      async executeKnowledge(_request, context) {
        throw new ExecutionError({
          code: 'KNOWLEDGE_DATASET_FORBIDDEN',
          nodeId: context.nodeId,
          message: '禁止越权检索其他工作空间的知识库。',
        });
      },
    });
    if (!compiled.ok) throw new Error('Expected compiled RAG graph.');
    const failed = await executeWorkflow(
      compiled.plan,
      { question: '跨工作空间测试' },
      { runId: 'rag-run-forbidden', snapshotId: 'rag-snap-2' },
    );
    expect(failed).toMatchObject({
      status: 'failed',
      error: { code: 'KNOWLEDGE_DATASET_FORBIDDEN', nodeId: 'knowledge' },
    });
  });

  it('fails with KNOWLEDGE_QUERY_EMPTY when interpolated query is blank', async () => {
    const compiled = compileWorkflow(ragFixture(), {
      enableKnowledge: true,
      enableLlm: true,
      executeKnowledge: vi.fn(async () => sampleRetrieval),
      executeLlm: vi.fn(),
    });
    if (!compiled.ok) throw new Error('Expected compiled RAG graph.');
    const result = await executeWorkflow(
      compiled.plan,
      { question: '   ' },
      { runId: 'rag-run-empty', snapshotId: 'rag-snap-3' },
    );
    expect(result).toMatchObject({
      status: 'failed',
      error: { code: 'KNOWLEDGE_QUERY_EMPTY', nodeId: 'knowledge' },
    });
  });
});
