import { serializeVector } from '@agentflow/database';
import type { PrismaClient } from '@agentflow/database';
import {
  IndexingError,
  loadEmbeddingProvider,
  validateEmbedding,
} from '@agentflow/document-indexing';
import type { EmbeddingProvider } from '@agentflow/document-indexing';
import type { Citation } from '@agentflow/shared-types';
import { ExecutionError } from '@agentflow/workflow-core';
import type {
  KnowledgeRetrievalMatch,
  KnowledgeRetrievalNodeRequest,
  KnowledgeRetrievalNodeResponse,
  NodeExecutionContext,
} from '@agentflow/workflow-core';
import { fenceRun } from '../run-events.js';

export interface RetrievedChunkRow {
  readonly documentId: string;
  readonly documentName: string;
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly text: string;
  readonly pageNumber: number | null;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly indexVersion: number;
  readonly similarityScore: number;
}

const EXCERPT_MAX_CHARS = 280;
const MOCK_EMBEDDING_NOTICE = '当前为确定性 MockEmbedding 测试管线，不代表真实语义检索质量。';

function toExcerpt(text: string): string {
  const compact = text.trim();
  const chars = [...compact];
  if (chars.length <= EXCERPT_MAX_CHARS) return compact;
  return `${chars.slice(0, EXCERPT_MAX_CHARS).join('')}…`;
}

function locationLabel(citation: Citation): string {
  if (citation.page !== undefined) return `第 ${citation.page} 页`;
  return `分块 #${citation.chunkIndex + 1}（字符 ${citation.sourceStart}–${citation.sourceEnd}）`;
}

export function buildKnowledgeResponse(input: {
  datasetId: string;
  rows: readonly RetrievedChunkRow[];
  minScore: number;
  provider: Pick<EmbeddingProvider, 'provider' | 'model' | 'dimension'>;
}): KnowledgeRetrievalNodeResponse {
  const filtered = input.rows.filter(
    (row) => Number.isFinite(row.similarityScore) && row.similarityScore >= input.minScore,
  );
  const results: KnowledgeRetrievalMatch[] = filtered.map((row) => {
    const validPage =
      row.pageNumber !== null && Number.isInteger(row.pageNumber) && row.pageNumber > 0
        ? row.pageNumber
        : undefined;
    const score = Number(Math.max(-1, Math.min(1, row.similarityScore)).toFixed(6));
    return {
      datasetId: input.datasetId,
      documentId: row.documentId,
      documentName: row.documentName,
      chunkId: row.chunkId,
      chunkIndex: row.chunkIndex,
      ...(validPage !== undefined ? { page: validPage } : {}),
      excerpt: toExcerpt(row.text),
      text: row.text,
      sourceStart: row.sourceStart,
      sourceEnd: row.sourceEnd,
      score,
      indexVersion: row.indexVersion,
    };
  });

  const citations: Citation[] = results.map((item) => ({
    datasetId: item.datasetId,
    documentId: item.documentId,
    documentName: item.documentName,
    chunkId: item.chunkId,
    chunkIndex: item.chunkIndex,
    ...(item.page !== undefined ? { page: item.page } : {}),
    ...(item.excerpt !== undefined ? { excerpt: item.excerpt } : {}),
    sourceStart: item.sourceStart,
    sourceEnd: item.sourceEnd,
    score: item.score,
    indexVersion: item.indexVersion,
  }));
  const context = results.length
    ? [
        '以下为知识库真实检索到的文档证据。请仅依据这些证据作答，并准确注明文档名与实际位置（有页码标页码，无页码标分块/段落），禁止编造不存在的源文件或页码：',
        ...results.map(
          (item, index) =>
            `[来源 ${index + 1}] 文档：${item.documentName} | 位置：${locationLabel(item)} | 相似度：${item.score.toFixed(3)}\n${item.text}`,
        ),
      ].join('\n\n')
    : '当前知识库未检索到满足条件的文档证据。请直接说明未找到足够依据，不得编造文档名、内容或页码。';

  return {
    datasetId: input.datasetId,
    context,
    results,
    citations,
    hitCount: results.length,
    provider: input.provider.provider,
    model: input.provider.model,
    dimension: input.provider.dimension,
    notice:
      input.provider.provider === 'mock'
        ? MOCK_EMBEDDING_NOTICE
        : `Embedding Provider: ${input.provider.provider}/${input.provider.model}`,
  };
}

export function createKnowledgeExecution(
  db: PrismaClient,
  workspaceId: string,
  attempt: number,
  environment: { DOCUMENT_EMBEDDING_PROVIDER?: string } = process.env,
) {
  return async (
    request: KnowledgeRetrievalNodeRequest,
    context: NodeExecutionContext,
  ): Promise<KnowledgeRetrievalNodeResponse> => {
    const { runId, nodeId, signal } = context;
    if (signal.aborted) {
      throw new ExecutionError({
        code: 'EXECUTION_CANCELED',
        nodeId,
        message: '工作流已取消，跳过知识库检索。',
      });
    }

    await db.$transaction(async (tx) => {
      const run = await fenceRun(tx, runId, attempt);
      if (run.cancelRequestedAt) {
        throw new ExecutionError({
          code: 'EXECUTION_CANCELED',
          nodeId,
          message: '工作流已取消，跳过知识库检索。',
        });
      }
      const dataset = await tx.dataset.findUnique({
        where: { id: request.datasetId },
        select: { id: true, workspaceId: true, deletedAt: true },
      });
      if (!dataset || dataset.deletedAt) {
        throw new ExecutionError({
          code: 'KNOWLEDGE_DATASET_INVALID',
          nodeId,
          message: '引用的知识库不存在或已删除。',
        });
      }
      if (dataset.workspaceId !== workspaceId) {
        throw new ExecutionError({
          code: 'KNOWLEDGE_DATASET_FORBIDDEN',
          nodeId,
          message: '禁止越权检索其他工作空间的知识库。',
        });
      }
    });

    let provider: EmbeddingProvider;
    let queryVector: number[] | undefined;
    try {
      provider = loadEmbeddingProvider(environment);
      [queryVector] = await provider.embed([request.query]);
      if (!queryVector) {
        throw new IndexingError(
          'EMBEDDING_EMPTY_RESULT',
          'embedding',
          'Embedding Provider 没有返回检索向量。',
        );
      }
      validateEmbedding(queryVector, provider.dimension);
    } catch (error) {
      if (error instanceof ExecutionError) throw error;
      throw new ExecutionError({
        code: 'KNOWLEDGE_RETRIEVAL_FAILED',
        nodeId,
        message: error instanceof IndexingError ? error.message : '知识库检索向量生成失败。',
      });
    }

    const vectorText = serializeVector(queryVector);
    const rows = await db.$queryRaw<RetrievedChunkRow[]>`
      SELECT
        chunk."documentId" AS "documentId",
        document."name" AS "documentName",
        chunk."id" AS "chunkId",
        chunk."chunkIndex" AS "chunkIndex",
        left(chunk."text", 1200) AS "text",
        chunk."pageNumber" AS "pageNumber",
        chunk."sourceStart" AS "sourceStart",
        chunk."sourceEnd" AS "sourceEnd",
        indexVersion."version" AS "indexVersion",
        1 - (chunk."embedding" <=> ${vectorText}::vector(384)) AS "similarityScore"
      FROM "DocumentChunk" AS chunk
      INNER JOIN "DocumentIndexVersion" AS indexVersion
        ON indexVersion."id" = chunk."indexVersionId"
        AND indexVersion."workspaceId" = chunk."workspaceId"
        AND indexVersion."datasetId" = chunk."datasetId"
        AND indexVersion."documentId" = chunk."documentId"
      INNER JOIN "KnowledgeDocument" AS document
        ON document."id" = chunk."documentId"
        AND document."workspaceId" = chunk."workspaceId"
        AND document."knowledgeBaseId" = chunk."datasetId"
      INNER JOIN "KnowledgeBase" AS knowledgeBase
        ON knowledgeBase."id" = chunk."datasetId"
        AND knowledgeBase."workspaceId" = chunk."workspaceId"
        AND knowledgeBase."deletedAt" IS NULL
      WHERE chunk."workspaceId" = ${workspaceId}::uuid
        AND chunk."datasetId" = ${request.datasetId}::uuid
        AND document."status" <> 'deleting'
        AND indexVersion."status" = 'completed'
        AND indexVersion."provider" = ${provider.provider}
        AND indexVersion."model" = ${provider.model}
        AND indexVersion."dimension" = ${provider.dimension}
        AND indexVersion."embeddingVersion" = ${provider.embeddingVersion}
        AND indexVersion."version" = (
          SELECT MAX(newest."version")
          FROM "DocumentIndexVersion" AS newest
          WHERE newest."workspaceId" = chunk."workspaceId"
            AND newest."datasetId" = chunk."datasetId"
            AND newest."documentId" = chunk."documentId"
            AND newest."status" = 'completed'
            AND newest."provider" = ${provider.provider}
            AND newest."model" = ${provider.model}
            AND newest."dimension" = ${provider.dimension}
            AND newest."embeddingVersion" = ${provider.embeddingVersion}
        )
      ORDER BY chunk."embedding" <=> ${vectorText}::vector(384) ASC
      LIMIT ${request.topK}
    `;

    return buildKnowledgeResponse({
      datasetId: request.datasetId,
      rows,
      minScore: request.minScore,
      provider,
    });
  };
}
