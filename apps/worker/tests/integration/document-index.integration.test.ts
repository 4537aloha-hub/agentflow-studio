import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPrismaClient } from '@agentflow/database';
import {
  MOCK_EMBEDDING_DIMENSION,
  MOCK_EMBEDDING_MODEL,
  MOCK_EMBEDDING_PROVIDER,
  MOCK_EMBEDDING_VERSION,
} from '@agentflow/document-indexing';
import { createDocumentIndexProducer, runQueueSettings } from '@agentflow/run-queue';
import type { ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const db = createPrismaClient();
const fixtureId = randomUUID();
const createdFileIds: string[] = [];
const environment = {
  storage: process.env.FILE_STORAGE_DIR,
  prefix: process.env.RUN_QUEUE_PREFIX,
};
let storageRoot: string;
let userId: string;
let workspaceId: string;
let datasetId: string;
let producer: ReturnType<typeof createDocumentIndexProducer>;
let workerProcess: ChildProcess | undefined;

async function createIndexedDocument(name: string, content: Buffer) {
  const storedKey = randomUUID();
  const checksum = createHash('sha256').update(content).digest('hex');
  await writeFile(join(storageRoot, storedKey), content, { flag: 'wx' });
  const file = await db.fileRecord.create({
    data: {
      workspaceId,
      originalName: name,
      storedKey,
      mimeType: 'text/plain',
      fileSize: BigInt(content.byteLength),
      checksum,
      status: 'stored',
    },
  });
  createdFileIds.push(file.id);
  const document = await db.document.create({
    data: {
      workspaceId,
      datasetId,
      fileRecordId: file.id,
      externalKey: randomUUID(),
      name,
      mimeType: 'text/plain',
      sizeBytes: BigInt(content.byteLength),
      checksum,
      storageKey: storedKey,
      status: 'pending',
    },
  });
  const index = await db.documentIndexVersion.create({
    data: {
      workspaceId,
      datasetId,
      documentId: document.id,
      version: 1,
      status: 'queued',
      provider: MOCK_EMBEDDING_PROVIDER,
      model: MOCK_EMBEDDING_MODEL,
      dimension: MOCK_EMBEDDING_DIMENSION,
      embeddingVersion: MOCK_EMBEDDING_VERSION,
      chunkSize: 256,
      chunkOverlap: 32,
      sourceChecksum: checksum,
      nextDispatchAt: new Date(Date.now() - 1_000),
    },
  });
  return { document, index };
}

async function waitForIndex(indexVersionId: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const index = await db.documentIndexVersion.findUnique({ where: { id: indexVersionId } });
    if (index?.status === 'completed' || index?.status === 'failed') return index;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error('Timed out waiting for the independent document index Worker.');
}

async function startWorker() {
  const workerFile = resolve(
    process.cwd(),
    'dist-integration/tests/fixtures/document-index-worker.js',
  );
  const child = spawn(process.execPath, [workerFile], {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  workerProcess = child;
  const ready = new Promise<void>((resolveReady, rejectReady) => {
    let output = '';
    const timeout = setTimeout(
      () => rejectReady(new Error('Worker process did not become ready.')),
      10_000,
    );
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.includes('document-index-worker-ready')) {
        clearTimeout(timeout);
        resolveReady();
      }
    });
    child.once('error', () => {
      clearTimeout(timeout);
      rejectReady(new Error('Worker process could not start.'));
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      rejectReady(new Error(`Worker process exited before readiness (${code ?? 'signal'}).`));
    });
  });
  await ready;
}

async function stopWorker() {
  const child = workerProcess;
  workerProcess = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.stdin?.write('shutdown\n');
  const [code] = (await once(child, 'exit')) as [number | null];
  expect(code).toBe(0);
}

beforeAll(async () => {
  const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname;
  const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0');
  const allowedDatabases = new Set([
    '/agentflow_test',
    '/agentflow_5a_test',
    '/agentflow_5b_test',
    '/agentflow_e2e_test',
  ]);
  if (!allowedDatabases.has(databaseName) || redisUrl.pathname !== '/15') {
    throw new Error(
      'Worker integration suite must use an isolated test database and isolated Redis DB 15.',
    );
  }
  storageRoot = await mkdtemp(join(tmpdir(), 'agentflow-5b-worker-files-'));
  process.env.FILE_STORAGE_DIR = storageRoot;
  process.env.RUN_QUEUE_PREFIX = `agentflow_5b_${fixtureId.replaceAll('-', '')}`;
  producer = createDocumentIndexProducer(runQueueSettings(), () => undefined);
  const user = await db.user.create({
    data: {
      email: `worker-${fixtureId}@example.test`,
      displayName: '5B worker integration',
    },
  });
  userId = user.id;
  const workspace = await db.workspace.create({
    data: {
      name: '5B Worker Integration',
      slug: `5b-worker-${fixtureId.slice(0, 8)}`,
    },
  });
  workspaceId = workspace.id;
  await db.workspaceMember.create({
    data: { workspaceId, userId, role: 'owner' },
  });
  const dataset = await db.dataset.create({
    data: { workspaceId, createdById: userId, name: 'Worker integration documents' },
  });
  datasetId = dataset.id;
  await startWorker();
});

afterAll(async () => {
  await stopWorker();
  await producer?.close();
  if (datasetId) {
    await db.document.deleteMany({ where: { datasetId } });
    await db.fileRecord.deleteMany({ where: { id: { in: createdFileIds } } });
    await db.dataset.deleteMany({ where: { id: datasetId } });
  }
  if (workspaceId) {
    await db.workspaceMember.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
  }
  if (userId) await db.user.deleteMany({ where: { id: userId } });
  if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
  if (environment.storage === undefined) delete process.env.FILE_STORAGE_DIR;
  else process.env.FILE_STORAGE_DIR = environment.storage;
  if (environment.prefix === undefined) delete process.env.RUN_QUEUE_PREFIX;
  else process.env.RUN_QUEUE_PREFIX = environment.prefix;
  await db.$disconnect();
});

describe('document indexing in an independent Redis Worker process', () => {
  it('parses a local file, persists chunks and a 384-dimensional pgvector embedding exactly once', async () => {
    const content = Buffer.from(
      'AgentFlow stores a durable document. The independent worker parses UTF-8 text, creates chunks, and persists vectors in PostgreSQL.',
      'utf8',
    );
    const { document, index } = await createIndexedDocument('worker-proof.txt', content);
    await producer.enqueue(index.id);

    const completed = await waitForIndex(index.id);
    expect(completed?.status).toBe('completed');
    expect(completed).toMatchObject({
      provider: MOCK_EMBEDDING_PROVIDER,
      model: MOCK_EMBEDDING_MODEL,
      dimension: MOCK_EMBEDDING_DIMENSION,
      embeddingVersion: MOCK_EMBEDDING_VERSION,
      chunkCount: 1,
      extractedCharacters: content.toString('utf8').length,
      pageCount: null,
      leaseToken: null,
      leaseExpiresAt: null,
      finishedAt: expect.any(Date),
    });
    const storedDocument = await db.document.findUnique({ where: { id: document.id } });
    expect(storedDocument?.status).toBe('completed');
    const chunks = await db.documentChunk.findMany({
      where: { indexVersionId: index.id },
      orderBy: { chunkIndex: 'asc' },
      select: { id: true, text: true, charCount: true, contentHash: true },
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.text).toBe(content.toString('utf8'));
    expect(chunks[0]?.charCount).toBe(content.toString('utf8').length);
    const vectorRows = await db.$queryRaw<Array<{ embedding: string }>>`
      SELECT "embedding"::text AS "embedding"
      FROM "DocumentChunk"
      WHERE "indexVersionId" = ${index.id}::uuid
    `;
    expect(vectorRows).toHaveLength(1);
    expect(vectorRows[0]?.embedding).toMatch(/^\[[^\]]+,/u);
    const hnsw = await db.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname = 'DocumentChunk_embedding_cosine_hnsw_idx'
    `;
    expect(hnsw).toHaveLength(1);

    await producer.enqueue(index.id);
    await new Promise((resolveWait) => setTimeout(resolveWait, 200));
    expect(await db.documentChunk.count({ where: { indexVersionId: index.id } })).toBe(1);
  });

  it('persists a safe failed state for a file with invalid UTF-8', async () => {
    const content = Buffer.from([0xff, 0x00, 0xc3, 0x28]);
    const { document, index } = await createIndexedDocument('invalid-utf8.txt', content);
    await producer.enqueue(index.id);

    const failed = await waitForIndex(index.id);
    expect(failed).toMatchObject({
      status: 'failed',
      errorStage: 'parse',
      errorCode: 'DOCUMENT_TEXT_ENCODING_INVALID',
      leaseToken: null,
      leaseExpiresAt: null,
      nextDispatchAt: null,
      finishedAt: expect.any(Date),
    });
    const storedDocument = await db.document.findUnique({ where: { id: document.id } });
    expect(storedDocument).toMatchObject({
      status: 'failed',
      errorCode: 'DOCUMENT_TEXT_ENCODING_INVALID',
    });
    expect(await db.documentChunk.count({ where: { indexVersionId: index.id } })).toBe(0);
  });
});
