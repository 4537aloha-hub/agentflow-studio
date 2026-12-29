import { randomUUID, createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@agentflow/database/client';
import { serializeVector } from '@agentflow/database';
import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  loadEmbeddingProvider,
  validateEmbedding,
} from '@agentflow/document-indexing';
import type { EmbeddingProvider } from '@agentflow/document-indexing';
import { PrismaService } from '../../database/prisma.service.js';
import { API_ENVIRONMENT } from '../../config/environment.js';
import type { ApiEnvironment } from '../../config/environment.js';
import { StorageProviderError, STORAGE_PROVIDER } from './storage-provider.js';
import type { StorageProvider } from './storage-provider.js';
import { validateDocumentUpload } from './document-upload.js';
import type { UploadedDocumentFile } from './document-upload.js';
import { DocumentIndexProducer } from './document-index-producer.js';
import type {
  CreateDatasetDto,
  DatasetSearchDto,
  DatasetListQueryDto,
  DocumentChunkQueryDto,
  DocumentListQueryDto,
  StartDocumentIndexDto,
} from './datasets.dto.js';

const uploadLeaseMs = 5 * 60 * 1000;
const datasetInclude = { _count: { select: { documents: true } } } as const;
const documentInclude = {
  fileRecord: true,
  indexVersions: { orderBy: { version: 'desc' as const }, take: 1 },
} as const;
type DocumentWithFile = Prisma.DocumentGetPayload<{ include: typeof documentInclude }>;

@Injectable()
export class DatasetsService {
  constructor(
    private readonly database: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment,
    private readonly documentIndexProducer: DocumentIndexProducer,
  ) {}

  async create(workspaceId: string, userId: string, dto: CreateDatasetDto) {
    const existing = await this.database.client.dataset.findFirst({
      where: { workspaceId, name: dto.name, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DATASET_NAME_EXISTS',
        message: '工作空间中已存在同名知识库',
      });
    }
    try {
      const dataset = await this.database.client.dataset.create({
        data: {
          workspaceId,
          createdById: userId,
          name: dto.name,
          description: dto.description ?? null,
        },
        include: datasetInclude,
      });
      return this.datasetView(dataset);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'DATASET_NAME_EXISTS',
          message: '工作空间中已存在同名知识库',
        });
      }
      throw error;
    }
  }

  async list(workspaceId: string, query: DatasetListQueryDto) {
    const where: Prisma.DatasetWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' as const } },
              { description: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
      ...(query.status === 'ready'
        ? { documents: { some: {} } }
        : query.status === 'empty'
          ? { documents: { none: {} } }
          : {}),
    };

    const [items, total] = await Promise.all([
      this.database.client.dataset.findMany({
        where,
        include: datasetInclude,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.client.dataset.count({ where }),
    ]);

    const refMap = await this.activeWorkflowReferenceMap(
      workspaceId,
      items.map((item) => item.id),
    );
    return {
      items: items.map((item) => this.datasetView(item, refMap.get(item.id) ?? [])),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(workspaceId: string, datasetId: string) {
    const dataset = await this.database.client.dataset.findFirst({
      where: { id: datasetId, workspaceId, deletedAt: null },
      include: datasetInclude,
    });
    if (!dataset) await this.throwForForeignDataset(workspaceId, datasetId);
    if (!dataset)
      throw new NotFoundException({
        code: 'DATASET_NOT_FOUND',
        message: '知识库不存在或已删除。',
      });
    const refMap = await this.activeWorkflowReferenceMap(workspaceId, [datasetId]);
    return this.datasetView(dataset, refMap.get(datasetId) ?? []);
  }

  async uploadPolicy(workspaceId: string, datasetId: string) {
    await this.get(workspaceId, datasetId);
    return {
      maxFileSizeBytes: this.environment.maxDocumentUploadBytes,
      acceptedExtensions: ['.pdf', '.txt', '.md'],
      processingNote: '上传后可启动文档索引；当前使用确定性 MockEmbedding，不提供真实语义检索。',
    };
  }

  async listDocuments(workspaceId: string, datasetId: string, query: DocumentListQueryDto) {
    await this.get(workspaceId, datasetId);
    const where = { workspaceId, datasetId };
    const [items, total] = await Promise.all([
      this.database.client.document.findMany({
        where,
        include: documentInclude,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.client.document.count({ where }),
    ]);
    return {
      items: items.map((item) => this.documentView(item)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async startIndexing(
    workspaceId: string,
    datasetId: string,
    documentId: string,
    dto: StartDocumentIndexDto,
  ) {
    const chunkSize = dto.chunkSize ?? DEFAULT_CHUNK_SIZE;
    const chunkOverlap = dto.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;
    if (chunkOverlap >= chunkSize) {
      throw new BadRequestException({
        code: 'CHUNK_OVERLAP_INVALID',
        message: 'chunkOverlap 必须小于 chunkSize。',
      });
    }
    const provider = this.getEmbeddingProvider();
    if (provider.dimension !== 384) {
      throw new ServiceUnavailableException({
        code: 'EMBEDDING_DIMENSION_UNSUPPORTED',
        message: '当前 pgvector 索引只支持 384 维向量。',
      });
    }
    const currentDocument = await this.findDocument(workspaceId, datasetId, documentId);
    if (
      currentDocument.status === 'deleting' ||
      !currentDocument.fileRecord ||
      currentDocument.fileRecord.status !== 'stored'
    ) {
      throw new ConflictException({
        code: 'DOCUMENT_NOT_INDEXABLE',
        message: '文档文件尚未持久化完成或正在删除。',
      });
    }

    const indexVersion = await this.database.client.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "KnowledgeDocument"
        WHERE "id" = ${documentId}::uuid
          AND "workspaceId" = ${workspaceId}::uuid
          AND "knowledgeBaseId" = ${datasetId}::uuid
          AND "status" <> 'deleting'
        FOR UPDATE
      `;
      if (!locked.length) {
        throw new ConflictException({ code: 'DOCUMENT_NOT_INDEXABLE', message: '文档正在删除。' });
      }
      const active = await tx.documentIndexVersion.findFirst({
        where: {
          workspaceId,
          datasetId,
          documentId,
          status: { in: ['queued', 'parsing', 'chunking', 'embedding', 'indexing'] },
        },
        orderBy: { version: 'desc' },
      });
      if (active) return active;

      const latest = await tx.documentIndexVersion.findFirst({
        where: { workspaceId, datasetId, documentId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const created = await tx.documentIndexVersion.create({
        data: {
          workspaceId,
          datasetId,
          documentId,
          version: (latest?.version ?? 0) + 1,
          status: 'queued',
          provider: provider.provider,
          model: provider.model,
          dimension: provider.dimension,
          embeddingVersion: provider.embeddingVersion,
          chunkSize,
          chunkOverlap,
          sourceChecksum: currentDocument.fileRecord!.checksum,
          nextDispatchAt: new Date(),
        },
      });
      await tx.document.update({
        where: { id: documentId },
        data: { status: 'processing', errorCode: null, errorMessage: null },
      });
      return created;
    });

    if (indexVersion.status === 'queued') {
      await this.documentIndexProducer.enqueue(indexVersion.id);
      await this.database.client.documentIndexVersion.updateMany({
        where: { id: indexVersion.id, status: 'queued' },
        data: { nextDispatchAt: new Date(Date.now() + 5_000) },
      });
    }
    return this.indexVersionView(indexVersion);
  }

  async listChunks(
    workspaceId: string,
    datasetId: string,
    documentId: string,
    query: DocumentChunkQueryDto,
  ) {
    await this.findDocument(workspaceId, datasetId, documentId);
    const indexVersion = await this.database.client.documentIndexVersion.findFirst({
      where: {
        workspaceId,
        datasetId,
        documentId,
        status: 'completed',
        ...(query.indexVersionId ? { id: query.indexVersionId } : {}),
      },
      orderBy: { version: 'desc' },
    });
    if (!indexVersion) {
      throw new NotFoundException({
        code: 'DOCUMENT_INDEX_NOT_FOUND',
        message: '没有可预览的已完成索引版本。',
      });
    }
    const pageSize = Math.min(query.pageSize, 20);
    const [items, total] = await Promise.all([
      this.database.client.documentChunk.findMany({
        where: { workspaceId, datasetId, documentId, indexVersionId: indexVersion.id },
        orderBy: { chunkIndex: 'asc' },
        skip: (query.page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          chunkIndex: true,
          text: true,
          charCount: true,
          pageNumber: true,
          sourceStart: true,
          sourceEnd: true,
          contentHash: true,
        },
      }),
      this.database.client.documentChunk.count({
        where: { workspaceId, datasetId, documentId, indexVersionId: indexVersion.id },
      }),
    ]);
    return {
      index: this.indexVersionView(indexVersion),
      items,
      page: query.page,
      pageSize,
      total,
    };
  }

  async search(workspaceId: string, datasetId: string, dto: DatasetSearchDto) {
    await this.get(workspaceId, datasetId);
    const provider = this.getEmbeddingProvider();
    const selectedDocuments = dto.documentIds ?? [];
    if (selectedDocuments.length) {
      const documents = await this.database.client.document.findMany({
        where: { id: { in: selectedDocuments } },
        select: { id: true, workspaceId: true, datasetId: true },
      });
      if (documents.some((document) => document.workspaceId !== workspaceId)) {
        throw new ForbiddenException({
          code: 'WORKSPACE_FORBIDDEN',
          message: '检索范围包含其他工作空间的文档。',
        });
      }
    }
    const [queryVector] = await provider.embed([dto.query]);
    if (!queryVector) {
      throw new ServiceUnavailableException({
        code: 'EMBEDDING_EMPTY_RESULT',
        message: 'Embedding Provider 没有返回检索向量。',
      });
    }
    validateEmbedding(queryVector, provider.dimension);
    const vectorText = serializeVector(queryVector);
    const documentFilter = selectedDocuments.length
      ? Prisma.sql`AND chunk."documentId" IN (${Prisma.join(selectedDocuments.map((id) => Prisma.sql`${id}::uuid`))})`
      : Prisma.empty;
    const items = await this.database.client.$queryRaw<
      Array<{
        documentId: string;
        documentName: string;
        chunkId: string;
        chunkIndex: number;
        text: string;
        charCount: number;
        pageNumber: number | null;
        sourceStart: number;
        sourceEnd: number;
        indexVersionId: string;
        indexVersion: number;
        similarityScore: number;
      }>
    >`
      SELECT
        chunk."documentId" AS "documentId",
        document."name" AS "documentName",
        chunk."id" AS "chunkId",
        chunk."chunkIndex" AS "chunkIndex",
        left(chunk."text", 1200) AS "text",
        chunk."charCount" AS "charCount",
        chunk."pageNumber" AS "pageNumber",
        chunk."sourceStart" AS "sourceStart",
        chunk."sourceEnd" AS "sourceEnd",
        indexVersion."id" AS "indexVersionId",
        indexVersion."version" AS "indexVersion",
        1 - (chunk."embedding" <=> ${vectorText}::vector(384)) AS "similarityScore"
      FROM "DocumentChunk" AS chunk
      INNER JOIN "DocumentIndexVersion" AS indexVersion
        ON indexVersion."id" = chunk."indexVersionId"
        AND indexVersion."workspaceId" = chunk."workspaceId"
        AND indexVersion."datasetId" = chunk."datasetId"
        AND indexVersion."documentId" = chunk."documentId"
      INNER JOIN "KnowledgeBase" AS knowledgeBase
        ON knowledgeBase."id" = chunk."datasetId"
        AND knowledgeBase."workspaceId" = chunk."workspaceId"
        AND knowledgeBase."deletedAt" IS NULL
      INNER JOIN "KnowledgeDocument" AS document
        ON document."id" = chunk."documentId"
        AND document."workspaceId" = chunk."workspaceId"
        AND document."knowledgeBaseId" = chunk."datasetId"
      WHERE chunk."workspaceId" = ${workspaceId}::uuid
        AND chunk."datasetId" = ${datasetId}::uuid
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
        ${documentFilter}
      ORDER BY chunk."embedding" <=> ${vectorText}::vector(384) ASC
      LIMIT ${dto.topK}
    `;
    return {
      provider: provider.provider,
      model: provider.model,
      dimension: provider.dimension,
      embeddingVersion: provider.embeddingVersion,
      topK: dto.topK,
      notice: '当前为确定性 MockEmbedding 测试管线，不代表真实语义检索质量。',
      searchMode:
        'Cosine distance; PostgreSQL may use an exact scan or the HNSW index according to the query plan.',
      items,
    };
  }

  async upload(
    workspaceId: string,
    datasetId: string,
    idempotencyKey: string,
    file: UploadedDocumentFile | undefined,
  ) {
    this.validateIdempotencyKey(idempotencyKey);
    await this.get(workspaceId, datasetId);
    const validated = await validateDocumentUpload(file, this.environment.maxDocumentUploadBytes);
    const existing = await this.database.client.document.findUnique({
      where: { datasetId_externalKey: { datasetId, externalKey: idempotencyKey } },
      include: documentInclude,
    });
    if (existing) {
      if (existing.checksum !== validated.checksum || existing.name !== validated.originalName) {
        throw new ConflictException({
          code: 'DOCUMENT_IDEMPOTENCY_CONFLICT',
          message: '该上传标识已用于其他文件。',
        });
      }
      if (existing.status === 'pending' && existing.fileRecord?.status === 'stored')
        return this.documentView(existing);
      return this.storeForDocument(existing, validated);
    }

    const storedKey = randomUUID();
    let document: DocumentWithFile;
    try {
      document = await this.database.client.$transaction(async (tx) => {
        const fileRecord = await tx.fileRecord.create({
          data: {
            workspaceId,
            originalName: validated.originalName,
            storedKey,
            mimeType: validated.mimeType,
            fileSize: BigInt(validated.fileSize),
            checksum: validated.checksum,
            status: 'uploading',
          },
        });
        return tx.document.create({
          data: {
            workspaceId,
            datasetId,
            fileRecordId: fileRecord.id,
            externalKey: idempotencyKey,
            name: validated.originalName,
            mimeType: validated.mimeType,
            sizeBytes: BigInt(validated.fileSize),
            checksum: validated.checksum,
            storageKey: fileRecord.storedKey,
            status: 'uploading',
          },
          include: documentInclude,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await this.database.client.document.findUnique({
          where: { datasetId_externalKey: { datasetId, externalKey: idempotencyKey } },
          include: documentInclude,
        });
        if (raced) {
          if (raced.checksum !== validated.checksum || raced.name !== validated.originalName) {
            throw new ConflictException({
              code: 'DOCUMENT_IDEMPOTENCY_CONFLICT',
              message: '该上传标识已用于其他文件。',
            });
          }
          return this.storeForDocument(raced, validated);
        }
      }
      throw error;
    }
    return this.storeForDocument(document, validated);
  }

  async retryUpload(
    workspaceId: string,
    datasetId: string,
    documentId: string,
    file: UploadedDocumentFile | undefined,
  ) {
    const document = await this.findDocument(workspaceId, datasetId, documentId);
    if (
      !document.externalKey ||
      document.status !== 'failed' ||
      document.fileRecord?.status !== 'missing' ||
      document.errorCode === 'FILE_DELETE_FAILED'
    ) {
      throw new ConflictException({
        code: 'DOCUMENT_RETRY_NOT_AVAILABLE',
        message: '该文件当前没有可恢复的上传操作。',
      });
    }
    return this.upload(workspaceId, datasetId, document.externalKey, file);
  }

  async getDocument(workspaceId: string, datasetId: string, documentId: string) {
    return this.documentView(await this.findDocument(workspaceId, datasetId, documentId));
  }

  async download(workspaceId: string, datasetId: string, documentId: string) {
    const document = await this.findDocument(workspaceId, datasetId, documentId);
    const record = document.fileRecord;
    if (!record || record.status !== 'stored' || document.status === 'deleting') {
      throw new ConflictException({
        code: 'DOCUMENT_FILE_UNAVAILABLE',
        message: '原始文件当前不可下载。',
      });
    }
    try {
      const stream = await this.storage.read(record.storedKey);
      return {
        stream,
        name: record.originalName,
        mimeType: record.mimeType,
        fileSize: Number(record.fileSize),
      };
    } catch (error) {
      throw this.storageError(error);
    }
  }

  async deleteDataset(workspaceId: string, datasetId: string) {
    const dataset = await this.database.client.dataset.findFirst({
      where: { id: datasetId, workspaceId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!dataset) {
      await this.throwForForeignDataset(workspaceId, datasetId);
      throw new NotFoundException({
        code: 'DATASET_NOT_FOUND',
        message: '知识库不存在或已删除。',
      });
    }

    const refMap = await this.activeWorkflowReferenceMap(workspaceId, [datasetId]);
    const references = refMap.get(datasetId) ?? [];
    if (references.length) {
      throw new ConflictException({
        code: 'DATASET_REFERENCED_BY_WORKFLOWS',
        message: `该知识库正被 ${references.length} 个工作流引用，请先解除引用后再删除。`,
        refCount: references.length,
        references,
      });
    }

    const deletedAt = new Date();
    const result = await this.database.client.dataset.updateMany({
      where: { id: datasetId, workspaceId, deletedAt: null },
      data: { deletedAt },
    });
    if (result.count !== 1) {
      throw new NotFoundException({
        code: 'DATASET_NOT_FOUND',
        message: '知识库不存在或已删除。',
      });
    }
    return { id: datasetId, name: dataset.name, deletedAt };
  }

  async delete(workspaceId: string, datasetId: string, documentId: string): Promise<void> {
    await this.get(workspaceId, datasetId);
    const document = await this.findDocument(workspaceId, datasetId, documentId);
    if (document.status === 'deleting') {
      throw new ConflictException({
        code: 'DOCUMENT_DELETE_IN_PROGRESS',
        message: '文件删除操作仍在处理中。',
      });
    }

    await this.database.client.$transaction([
      this.database.client.document.update({
        where: { id: document.id },
        data: { status: 'deleting', errorCode: null, errorMessage: null },
      }),
      ...(document.fileRecord
        ? [
            this.database.client.fileRecord.update({
              where: { id: document.fileRecord.id },
              data: { status: 'deleting', leaseExpiresAt: null },
            }),
          ]
        : []),
    ]);

    try {
      if (document.fileRecord?.storedKey) {
        await this.storage.delete(document.fileRecord.storedKey);
      }
      await this.database.client.$transaction([
        this.database.client.document.delete({ where: { id: document.id } }),
        ...(document.fileRecord
          ? [this.database.client.fileRecord.delete({ where: { id: document.fileRecord.id } })]
          : []),
        this.database.client.dataset.update({
          where: { id: datasetId },
          data: { updatedAt: new Date() },
        }),
      ]);
    } catch (error) {
      await this.markDeleteFailure(document);
      throw this.storageError(error);
    }
  }

  private async storeForDocument(
    document: DocumentWithFile,
    content: Awaited<ReturnType<typeof validateDocumentUpload>>,
  ) {
    const record = document.fileRecord;
    if (!record || !document.externalKey) {
      throw new ConflictException({
        code: 'DOCUMENT_UPLOAD_NOT_RECOVERABLE',
        message: '该文件缺少可恢复的上传记录。',
      });
    }
    if (record.status === 'deleting') {
      throw new ConflictException({
        code: 'DOCUMENT_DELETE_IN_PROGRESS',
        message: '文件删除操作仍在处理中。',
      });
    }
    if (
      record.leaseExpiresAt &&
      record.leaseExpiresAt > new Date() &&
      document.status === 'uploading'
    ) {
      const exists = await this.storage.exists(record.storedKey).catch(() => false);
      if (!exists) {
        throw new ConflictException({
          code: 'DOCUMENT_UPLOAD_IN_PROGRESS',
          message: '该文件仍在上传中，请稍后查看状态。',
        });
      }
    }
    if (await this.storage.exists(record.storedKey).catch(() => false)) {
      const actualChecksum = await this.checksumOfStoredFile(record.storedKey);
      if (actualChecksum !== record.checksum) {
        throw new ConflictException({
          code: 'DOCUMENT_STORAGE_CHECKSUM_MISMATCH',
          message: '已保存文件校验失败。',
        });
      }
      if (document.status !== 'pending' || record.status !== 'stored') {
        return this.finishUpload(document.id, record.id);
      }
      return this.documentView(document);
    }

    const claim = await this.database.client.fileRecord.updateMany({
      where: {
        id: record.id,
        workspaceId: document.workspaceId,
        status: { in: ['uploading', 'missing'] },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }],
      },
      data: { status: 'uploading', leaseExpiresAt: new Date(Date.now() + uploadLeaseMs) },
    });
    if (!claim.count) {
      const fresh = await this.database.client.document.findUnique({
        where: { id: document.id },
        include: documentInclude,
      });
      if (fresh?.status === 'pending' && fresh.fileRecord?.status === 'stored')
        return this.documentView(fresh);
      throw new ConflictException({
        code: 'DOCUMENT_UPLOAD_IN_PROGRESS',
        message: '该文件仍在上传中，请稍后重试。',
      });
    }

    try {
      await this.storage.save(record.storedKey, content.content);
    } catch (error) {
      await this.database.client
        .$transaction([
          this.database.client.document.update({
            where: { id: document.id },
            data: {
              status: 'failed',
              errorCode: safeStorageCode(error),
              errorMessage: '文件未能保存到本地存储；可重新选择原文件重试。',
            },
          }),
          this.database.client.fileRecord.update({
            where: { id: record.id },
            data: { status: 'missing', leaseExpiresAt: null },
          }),
        ])
        .catch(() => undefined);
      await this.storage.discardPartial(record.storedKey).catch(() => undefined);
      throw this.storageError(error);
    }
    return this.finishUpload(document.id, record.id);
  }

  private async finishUpload(documentId: string, fileRecordId: string) {
    const updated = await this.database.client.$transaction(async (tx) => {
      await tx.fileRecord.update({
        where: { id: fileRecordId },
        data: { status: 'stored', leaseExpiresAt: null },
      });
      const document = await tx.document.update({
        where: { id: documentId },
        data: { status: 'pending', errorCode: null, errorMessage: null },
        include: documentInclude,
      });
      await tx.dataset.update({
        where: { id: document.datasetId },
        data: { updatedAt: new Date() },
      });
      return document;
    });
    return this.documentView(updated);
  }

  private async markDeleteFailure(document: DocumentWithFile): Promise<void> {
    if (!document.fileRecord) return;
    await this.database.client
      .$transaction([
        this.database.client.document.update({
          where: { id: document.id },
          data: {
            status: 'failed',
            errorCode: 'FILE_DELETE_FAILED',
            errorMessage: '文件清理失败；再次提交删除可安全重试。',
          },
        }),
        this.database.client.fileRecord.update({
          where: { id: document.fileRecord.id },
          data: { status: 'deleting' },
        }),
      ])
      .catch(() => undefined);
  }

  private async findDocument(
    workspaceId: string,
    datasetId: string,
    documentId: string,
  ): Promise<DocumentWithFile> {
    await this.get(workspaceId, datasetId);
    const document = await this.database.client.document.findFirst({
      where: { id: documentId, workspaceId, datasetId },
      include: documentInclude,
    });
    if (!document) {
      const foreign = await this.database.client.document.findUnique({
        where: { id: documentId },
        select: { workspaceId: true },
      });
      if (foreign && foreign.workspaceId !== workspaceId) {
        throw new ForbiddenException({
          code: 'WORKSPACE_FORBIDDEN',
          message: '无权访问该工作空间的文档。',
        });
      }
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: '文档不存在。' });
    }
    return document;
  }

  private async throwForForeignDataset(workspaceId: string, datasetId: string): Promise<void> {
    const foreign = await this.database.client.dataset.findUnique({
      where: { id: datasetId },
      select: { workspaceId: true },
    });
    if (foreign && foreign.workspaceId !== workspaceId) {
      throw new ForbiddenException({
        code: 'WORKSPACE_FORBIDDEN',
        message: '无权访问该工作空间的知识库。',
      });
    }
  }

  private validateIdempotencyKey(key: string): void {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: '上传请求缺少有效的 Idempotency-Key。',
      });
    }
  }

  private async checksumOfStoredFile(key: string): Promise<string> {
    const stream = await this.storage.read(key);
    const hash = createHash('sha256');
    for await (const chunk of stream) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  private datasetView(
    dataset: Prisma.DatasetGetPayload<{ include: typeof datasetInclude }>,
    references: Array<{ id: string; name: string }> = [],
  ) {
    return {
      id: dataset.id,
      workspaceId: dataset.workspaceId,
      name: dataset.name,
      description: dataset.description,
      documentCount: dataset._count.documents,
      workflowRefCount: references.length,
      workflowReferences: references,
      createdAt: dataset.createdAt,
      updatedAt: dataset.updatedAt,
    };
  }

  private documentView(document: DocumentWithFile) {
    const latestIndex = document.indexVersions[0] ?? null;
    return {
      id: document.id,
      datasetId: document.datasetId,
      name: document.name,
      mimeType: document.fileRecord?.mimeType ?? document.mimeType,
      fileSize: Number(document.fileRecord?.fileSize ?? document.sizeBytes ?? 0),
      checksum: document.fileRecord?.checksum ?? document.checksum,
      status: document.status,
      statusDescription: document.status === 'pending' ? '待开始索引' : document.status,
      errorCode: document.errorCode,
      errorMessage: document.errorMessage,
      indexStatus: latestIndex?.status ?? 'not_started',
      latestIndex: latestIndex ? this.indexVersionView(latestIndex) : null,
      canStartIndex:
        document.fileRecord?.status === 'stored' &&
        document.status !== 'deleting' &&
        document.status !== 'uploading',
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      downloadable: document.fileRecord?.status === 'stored' && document.status !== 'deleting',
      canRetryUpload:
        document.status === 'failed' &&
        document.errorCode !== 'FILE_DELETE_FAILED' &&
        document.fileRecord?.status === 'missing',
      canRetryDelete: document.status === 'failed' && document.errorCode === 'FILE_DELETE_FAILED',
    };
  }

  private indexVersionView(version: {
    id: string;
    version: number;
    status: string;
    provider: string;
    model: string;
    dimension: number;
    embeddingVersion: string;
    chunkSize: number;
    chunkOverlap: number;
    chunkCount: number;
    extractedCharacters: number;
    pageCount: number | null;
    errorStage: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: Date;
    startedAt: Date | null;
    finishedAt: Date | null;
  }) {
    return {
      id: version.id,
      version: version.version,
      status: version.status,
      provider: version.provider,
      model: version.model,
      dimension: version.dimension,
      embeddingVersion: version.embeddingVersion,
      chunkSize: version.chunkSize,
      chunkOverlap: version.chunkOverlap,
      chunkCount: version.chunkCount,
      extractedCharacters: version.extractedCharacters,
      pageCount: version.pageCount,
      errorStage: version.errorStage,
      errorCode: version.errorCode,
      errorMessage: version.errorMessage,
      createdAt: version.createdAt,
      startedAt: version.startedAt,
      finishedAt: version.finishedAt,
    };
  }

  private getEmbeddingProvider(): EmbeddingProvider {
    try {
      return loadEmbeddingProvider(process.env);
    } catch {
      throw new ServiceUnavailableException({
        code: 'EMBEDDING_PROVIDER_UNAVAILABLE',
        message: '当前知识库没有可用的 Embedding Provider。',
      });
    }
  }

  private storageError(error: unknown): Error {
    if (error instanceof StorageProviderError) {
      return new ServiceUnavailableException({
        code: error.code,
        message: '本地文件存储暂不可用，请稍后重试。',
      });
    }
    return new ServiceUnavailableException({
      code: 'FILE_STORAGE_UNAVAILABLE',
      message: '本地文件存储暂不可用，请稍后重试。',
    });
  }

  private async activeWorkflowReferenceMap(
    workspaceId: string,
    datasetIds: string[],
  ): Promise<Map<string, Array<{ id: string; name: string }>>> {
    const map = new Map<string, Array<{ id: string; name: string }>>();
    const set = new Set(datasetIds);
    for (const datasetId of datasetIds) map.set(datasetId, []);

    const workflows = await this.database.client.workflow.findMany({
      where: { workspaceId, deletedAt: null },
      select: {
        id: true,
        name: true,
        draftDefinition: true,
        versions: { select: { definition: true } },
      },
    });

    const collectIds = (definition: unknown, target: Set<string>) => {
      if (!definition || typeof definition !== 'object') return;
      const record = definition as { nodes?: unknown };
      if (!Array.isArray(record.nodes)) return;
      for (const node of record.nodes) {
        if (!node || typeof node !== 'object') continue;
        const nodeRecord = node as { type?: unknown; config?: unknown };
        if (nodeRecord.type !== 'core.knowledge_retrieval') continue;
        if (!nodeRecord.config || typeof nodeRecord.config !== 'object') continue;
        const kbId = (nodeRecord.config as { knowledgeBaseId?: unknown }).knowledgeBaseId;
        if (typeof kbId === 'string' && set.has(kbId)) target.add(kbId);
      }
    };

    for (const workflow of workflows) {
      const refs = new Set<string>();
      collectIds(workflow.draftDefinition, refs);
      for (const version of workflow.versions) collectIds(version.definition, refs);
      for (const datasetId of refs) {
        map.get(datasetId)!.push({ id: workflow.id, name: workflow.name });
      }
    }
    return map;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function safeStorageCode(error: unknown): string {
  if (error instanceof StorageProviderError) return error.code.slice(0, 100);
  return 'STORAGE_WRITE_FAILED';
}
