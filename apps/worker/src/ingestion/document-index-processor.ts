import { randomUUID } from 'node:crypto';
import { Prisma } from '@agentflow/database/client';
import { serializeVector } from '@agentflow/database';
import type { PrismaClient } from '@agentflow/database';
import {
  chunkTextSegments,
  EMBEDDING_MAX_BATCH_CHARS,
  EMBEDDING_MAX_BATCH_ITEMS,
  IndexingError,
  loadEmbeddingProvider,
  validateEmbedding,
} from '@agentflow/document-indexing';
import type { EmbeddingProvider, IndexedChunk } from '@agentflow/document-indexing';
import { DOCUMENT_INDEX_LEASE_MS } from '@agentflow/run-queue';
import type { DocumentIndexJob } from '@agentflow/run-queue';
import { readStoredDocument } from './file-reader.js';
import type { StoredDocumentRecord } from './file-reader.js';
import { parseStoredDocument } from './document-parser.js';

const MAX_EMBEDDING_BATCH_SIZE = EMBEDDING_MAX_BATCH_ITEMS;
const MAX_EMBEDDING_BATCH_CHARS = EMBEDDING_MAX_BATCH_CHARS;
const MAX_RETAINED_INDEX_VERSIONS = 3;
const PERSIST_INDEX_TRANSACTION_TIMEOUT_MS = 30_000;

export interface DocumentIndexProcessorOptions {
  provider?: EmbeddingProvider;
  environment?: { FILE_STORAGE_DIR?: string; DOCUMENT_EMBEDDING_PROVIDER?: string };
  leaseMs?: number;
  readFile?: (record: StoredDocumentRecord) => Promise<Buffer>;
  parseFile?: typeof parseStoredDocument;
  now?: () => Date;
}

export async function processDocumentIndex(
  db: PrismaClient,
  job: DocumentIndexJob,
  options: DocumentIndexProcessorOptions = {},
): Promise<void> {
  if (job.version !== 1 || !isUuid(job.indexVersionId)) return;
  const provider = options.provider ?? loadEmbeddingProvider(options.environment);
  const leaseMs = options.leaseMs ?? DOCUMENT_INDEX_LEASE_MS;
  const now = options.now ?? (() => new Date());
  const readFile =
    options.readFile ?? ((record) => readStoredDocument(record, options.environment));
  const parseFile = options.parseFile ?? parseStoredDocument;
  const leaseToken = randomUUID();
  const claimed = await claimIndexVersion(db, job.indexVersionId, leaseToken, leaseMs, now());
  if (!claimed) return;

  try {
    assertProfileMatches(claimed.index, provider);
    const record = claimed.document.fileRecord;
    if (!record || record.status !== 'stored') {
      throw new IndexingError('DOCUMENT_FILE_UNAVAILABLE', 'parse', '已保存的原始文件不可用。');
    }
    if (record.checksum !== claimed.index.sourceChecksum) {
      throw new IndexingError(
        'DOCUMENT_SOURCE_CHANGED',
        'parse',
        '文件校验和已变化，请重新上传后再索引。',
      );
    }

    await advanceStage(
      db,
      claimed.document.id,
      claimed.index.id,
      leaseToken,
      'parsing',
      leaseMs,
      now(),
    );
    const bytes = await readFile(record);
    const parsed = await parseFile(record, bytes);
    if (!parsed.segments.length || parsed.extractedCharacters < 1) {
      throw new IndexingError('DOCUMENT_TEXT_EMPTY', 'parse', '文档没有可解析的文本内容。');
    }

    await advanceStage(
      db,
      claimed.document.id,
      claimed.index.id,
      leaseToken,
      'chunking',
      leaseMs,
      now(),
    );
    const chunks = chunkTextSegments(parsed.segments, {
      chunkSize: claimed.index.chunkSize,
      chunkOverlap: claimed.index.chunkOverlap,
      maxChunks: 5_000,
    });
    if (!chunks.length) {
      throw new IndexingError('DOCUMENT_NO_CHUNKS', 'chunk', '文档没有可索引的文本分块。');
    }

    await advanceStage(
      db,
      claimed.document.id,
      claimed.index.id,
      leaseToken,
      'embedding',
      leaseMs,
      now(),
    );
    const vectors = await embedChunks(provider, chunks, () =>
      assertLease(db, claimed.document.id, claimed.index.id, leaseToken, leaseMs, now),
    );

    await advanceStage(
      db,
      claimed.document.id,
      claimed.index.id,
      leaseToken,
      'indexing',
      leaseMs,
      now(),
    );
    await persistIndex(db, {
      workspaceId: claimed.index.workspaceId,
      datasetId: claimed.index.datasetId,
      documentId: claimed.document.id,
      indexVersionId: claimed.index.id,
      version: claimed.index.version,
      leaseToken,
      chunks,
      vectors,
      extractedCharacters: parsed.extractedCharacters,
      pageCount: parsed.pageCount,
      now: now(),
    });
  } catch (error) {
    if (error instanceof IndexingError) {
      await persistFailure(db, claimed.document.id, claimed.index.id, leaseToken, error, now());
      return;
    }
    throw error;
  }
}

async function claimIndexVersion(
  db: PrismaClient,
  indexVersionId: string,
  leaseToken: string,
  leaseMs: number,
  now: Date,
) {
  return db.$transaction(async (tx) => {
    const candidate = await tx.documentIndexVersion.findUnique({
      where: { id: indexVersionId },
      include: { document: { include: { fileRecord: true } } },
    });
    if (
      !candidate ||
      candidate.status === 'completed' ||
      candidate.status === 'failed' ||
      candidate.document.status === 'deleting'
    ) {
      return null;
    }
    const dataset = await tx.dataset.findFirst({
      where: { id: candidate.datasetId, workspaceId: candidate.workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!dataset) return null;

    if (candidate.leaseExpiresAt && candidate.leaseExpiresAt > now) return null;
    const expiresAt = new Date(now.getTime() + leaseMs);
    const claimed = await tx.documentIndexVersion.updateMany({
      where: {
        id: candidate.id,
        status: { in: ['queued', 'parsing', 'chunking', 'embedding', 'indexing'] },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
      },
      data: {
        status: 'parsing',
        leaseToken,
        leaseExpiresAt: expiresAt,
        nextDispatchAt: expiresAt,
        startedAt: candidate.startedAt ?? now,
        errorStage: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    if (!claimed.count) return null;
    const document = await tx.document.updateMany({
      where: {
        id: candidate.documentId,
        workspaceId: candidate.workspaceId,
        status: { not: 'deleting' },
      },
      data: { status: 'processing', errorCode: null, errorMessage: null },
    });
    if (document.count !== 1)
      throw new Error('Document was deleted while its index job was claimed.');
    return { index: candidate, document: candidate.document };
  });
}

async function advanceStage(
  db: PrismaClient,
  documentId: string,
  indexVersionId: string,
  leaseToken: string,
  status: 'parsing' | 'chunking' | 'embedding' | 'indexing',
  leaseMs: number,
  now: Date,
) {
  const expiresAt = new Date(now.getTime() + leaseMs);
  await db.$transaction(async (tx) => {
    const document = await tx.document.updateMany({
      where: { id: documentId, status: { not: 'deleting' } },
      data: { status: 'processing' },
    });
    if (document.count !== 1) throw new Error('Document was deleted during indexing.');
    const index = await tx.documentIndexVersion.updateMany({
      where: {
        id: indexVersionId,
        leaseToken,
        leaseExpiresAt: { gt: now },
        status: { in: ['parsing', 'chunking', 'embedding', 'indexing'] },
      },
      data: { status, leaseExpiresAt: expiresAt, nextDispatchAt: expiresAt },
    });
    if (index.count !== 1) throw new Error('Document index worker lease was lost.');
  });
}

async function assertLease(
  db: PrismaClient,
  documentId: string,
  indexVersionId: string,
  leaseToken: string,
  leaseMs: number,
  now: () => Date,
) {
  const currentTime = now();
  const expiresAt = new Date(currentTime.getTime() + leaseMs);
  const renewed = await db.documentIndexVersion.updateMany({
    where: {
      id: indexVersionId,
      leaseToken,
      leaseExpiresAt: { gt: currentTime },
      status: 'embedding',
    },
    data: { leaseExpiresAt: expiresAt, nextDispatchAt: expiresAt },
  });
  if (renewed.count !== 1) throw new Error('Document index worker lease was lost.');
  const document = await db.document.findFirst({
    where: { id: documentId, status: { not: 'deleting' } },
    select: { id: true },
  });
  if (!document) throw new Error('Document was deleted during indexing.');
}

export async function embedChunks(
  provider: EmbeddingProvider,
  chunks: readonly IndexedChunk[],
  renewLease: () => Promise<void>,
): Promise<number[][]> {
  const vectors: number[][] = [];
  let offset = 0;
  while (offset < chunks.length) {
    await renewLease();
    const batch: IndexedChunk[] = [];
    let batchChars = 0;
    while (offset + batch.length < chunks.length && batch.length < MAX_EMBEDDING_BATCH_SIZE) {
      const candidate = chunks[offset + batch.length]!;
      if (batch.length > 0 && batchChars + candidate.charCount > MAX_EMBEDDING_BATCH_CHARS) {
        break;
      }
      batch.push(candidate);
      batchChars += candidate.charCount;
    }
    const embedded = await provider.embed(batch.map((chunk) => chunk.text));
    if (embedded.length !== batch.length) {
      throw new IndexingError(
        'EMBEDDING_RESULT_COUNT_MISMATCH',
        'embedding',
        'Embedding 返回数量与输入不一致。',
      );
    }
    for (const vector of embedded) {
      validateEmbedding(vector, provider.dimension);
      vectors.push(vector);
    }
    offset += batch.length;
  }
  return vectors;
}

async function persistIndex(
  db: PrismaClient,
  input: {
    workspaceId: string;
    datasetId: string;
    documentId: string;
    indexVersionId: string;
    version: number;
    leaseToken: string;
    chunks: readonly IndexedChunk[];
    vectors: readonly number[][];
    extractedCharacters: number;
    pageCount: number | null;
    now: Date;
  },
) {
  await db.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT document."id" FROM "KnowledgeDocument" AS document
      INNER JOIN "KnowledgeBase" AS knowledgeBase
        ON knowledgeBase."id" = document."knowledgeBaseId"
       AND knowledgeBase."workspaceId" = document."workspaceId"
       AND knowledgeBase."deletedAt" IS NULL
      WHERE document."id" = ${input.documentId}::uuid
        AND document."workspaceId" = ${input.workspaceId}::uuid
        AND document."knowledgeBaseId" = ${input.datasetId}::uuid
        AND document."status" <> 'deleting'
      FOR UPDATE OF document
    `;
      if (!locked.length) throw new Error('Document was deleted before its index was committed.');
      const version = await tx.documentIndexVersion.findFirst({
        where: {
          id: input.indexVersionId,
          leaseToken: input.leaseToken,
          leaseExpiresAt: { gt: input.now },
          status: 'indexing',
        },
        select: { id: true },
      });
      if (!version) throw new Error('Document index worker lease was lost before commit.');

      await tx.documentChunk.deleteMany({ where: { indexVersionId: input.indexVersionId } });
      const batchSize = 200;
      for (let offset = 0; offset < input.chunks.length; offset += batchSize) {
        const values = input.chunks.slice(offset, offset + batchSize).map((chunk, batchIndex) => {
          const vector = input.vectors[offset + batchIndex];
          if (!vector) throw new Error('Document index is missing an embedding vector.');
          const vectorText = serializeVector(vector);
          return Prisma.sql`(
          ${randomUUID()}::uuid,
          ${input.workspaceId}::uuid,
          ${input.datasetId}::uuid,
          ${input.documentId}::uuid,
          ${input.indexVersionId}::uuid,
          ${chunk.chunkIndex},
          ${chunk.text},
          ${chunk.charCount},
          ${chunk.pageNumber},
          ${chunk.sourceStart},
          ${chunk.sourceEnd},
          ${chunk.contentHash},
          ${vectorText}::vector(384),
          ${input.now}
        )`;
        });
        await tx.$executeRaw(Prisma.sql`
        INSERT INTO "DocumentChunk" (
          "id", "workspaceId", "datasetId", "documentId", "indexVersionId",
          "chunkIndex", "text", "charCount", "pageNumber", "sourceStart",
          "sourceEnd", "contentHash", "embedding", "createdAt"
        ) VALUES ${Prisma.join(values)}
      `);
      }

      await tx.documentIndexVersion.update({
        where: { id: input.indexVersionId },
        data: {
          status: 'completed',
          chunkCount: input.chunks.length,
          extractedCharacters: input.extractedCharacters,
          pageCount: input.pageCount,
          errorStage: null,
          errorCode: null,
          errorMessage: null,
          leaseToken: null,
          leaseExpiresAt: null,
          nextDispatchAt: null,
          finishedAt: input.now,
        },
      });
      const newerVersion = await tx.documentIndexVersion.findFirst({
        where: {
          documentId: input.documentId,
          version: { gt: input.version },
        },
        select: { id: true },
      });
      if (!newerVersion) {
        await tx.document.update({
          where: { id: input.documentId },
          data: { status: 'completed', errorCode: null, errorMessage: null },
        });
      }
      await tx.documentIndexVersion.deleteMany({
        where: {
          documentId: input.documentId,
          version: { lt: input.version - MAX_RETAINED_INDEX_VERSIONS + 1 },
        },
      });
    },
    { timeout: PERSIST_INDEX_TRANSACTION_TIMEOUT_MS },
  );
}

async function persistFailure(
  db: PrismaClient,
  documentId: string,
  indexVersionId: string,
  leaseToken: string,
  error: IndexingError,
  now: Date,
) {
  await db.$transaction(async (tx) => {
    const current = await tx.documentIndexVersion.updateMany({
      where: {
        id: indexVersionId,
        leaseToken,
        leaseExpiresAt: { gt: now },
        status: { in: ['parsing', 'chunking', 'embedding', 'indexing'] },
      },
      data: {
        status: 'failed',
        errorStage: error.stage,
        errorCode: error.code,
        errorMessage: error.message.slice(0, 1_000),
        leaseToken: null,
        leaseExpiresAt: null,
        nextDispatchAt: null,
        finishedAt: now,
      },
    });
    if (!current.count) return;
    const failedRow = await tx.documentIndexVersion.findUnique({
      where: { id: indexVersionId },
      select: { version: true },
    });
    const newerVersion = failedRow
      ? await tx.documentIndexVersion.findFirst({
          where: { documentId, version: { gt: failedRow.version } },
          select: { id: true },
        })
      : null;
    if (newerVersion) return;
    const document = await tx.document.updateMany({
      where: { id: documentId, status: { not: 'deleting' } },
      data: {
        status: 'failed',
        errorCode: error.code,
        errorMessage: error.message.slice(0, 1_000),
      },
    });
    if (!document.count) return;
  });
}

function assertProfileMatches(
  index: {
    provider: string;
    model: string;
    dimension: number;
    embeddingVersion: string;
  },
  provider: EmbeddingProvider,
) {
  if (
    index.provider !== provider.provider ||
    index.model !== provider.model ||
    index.dimension !== provider.dimension ||
    index.embeddingVersion !== provider.embeddingVersion
  ) {
    throw new IndexingError(
      'EMBEDDING_PROFILE_MISMATCH',
      'embedding',
      '索引配置与当前 Embedding Provider 不兼容。',
    );
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
