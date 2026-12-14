import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@agentflow/database/client';
import { serializeVector } from '@agentflow/database';
import { MockEmbeddingProvider } from '@agentflow/document-indexing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApplication } from '../../src/app-factory.js';
import { PrismaService } from '../../src/database/prisma.service.js';

const origin = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173';
const runId = randomUUID();
const createdUserIds: string[] = [];
const createdWorkspaceIds: string[] = [];
const originalEnvironment = {
  storage: process.env.FILE_STORAGE_DIR,
  max: process.env.DOCUMENT_UPLOAD_MAX_BYTES,
};
let root: string;
let app: INestApplication | undefined;
let base: string;
let db: PrismaClient;
let owner: Account;
let editor: Account;
let viewer: Account;
let datasetId: string;

interface Account {
  token: string;
  id: string;
  workspaceId: string;
}

interface ApiResult<T = Record<string, unknown>> {
  response: Response;
  body: T;
}

async function request<T = Record<string, unknown>>(
  path: string,
  options: { token?: string; method?: string; body?: unknown; originHeader?: boolean } = {},
): Promise<ApiResult<T>> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.originHeader ?? options.method !== undefined) headers.set('Origin', origin);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const body = response.status === 204 ? null : ((await response.json()) as T);
  return { response, body: body as T };
}

async function register(label: string): Promise<Account> {
  const password = `safe-test-${randomUUID()}-Password9!`;
  const email = `5a-${runId.slice(0, 8)}-${label}@example.test`;
  const registered = await request<{ accessToken: string; user: { id: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: { email, displayName: `5A ${label}`, password, confirmPassword: password },
    },
  );
  expect(registered.response.status).toBe(201);
  const workspaces = await request<Array<{ id: string }>>('/api/workspaces', {
    token: registered.body.accessToken,
  });
  expect(workspaces.response.status).toBe(200);
  const account = {
    token: registered.body.accessToken,
    id: registered.body.user.id,
    workspaceId: workspaces.body[0]!.id,
  };
  createdUserIds.push(account.id);
  createdWorkspaceIds.push(account.workspaceId);
  return account;
}

async function upload(
  account: Account,
  targetDatasetId: string,
  name: string,
  content: Uint8Array,
  mimeType: string,
  key: string = randomUUID(),
  suffix = '',
  workspaceId = account.workspaceId,
) {
  const form = new FormData();
  form.append('file', new Blob([Uint8Array.from(content)], { type: mimeType }), name);
  const response = await fetch(
    `${base}/api/workspaces/${workspaceId}/datasets/${targetDatasetId}/documents${suffix}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${account.token}`,
        Origin: origin,
        'Idempotency-Key': key,
      },
      body: form,
    },
  );
  const body: unknown = await response.json();
  return { response, body: body as Record<string, unknown>, key };
}

async function boot() {
  app = await createApiApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
  db = app.get(PrismaService).client;
}

beforeAll(async () => {
  const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname;
  if (!['/agentflow_test', '/agentflow_5a_test', '/agentflow_5b_test'].includes(databaseName)) {
    throw new Error('Knowledge file/index tests require an isolated test database.');
  }
  root = await mkdtemp(join(tmpdir(), 'agentflow-5a-files-'));
  process.env.FILE_STORAGE_DIR = root;
  process.env.DOCUMENT_UPLOAD_MAX_BYTES = '2048';
  await boot();
  owner = await register('owner');
  editor = await register('editor');
  viewer = await register('viewer');
  await db.workspaceMember.createMany({
    data: [
      { workspaceId: owner.workspaceId, userId: editor.id, role: 'editor' },
      { workspaceId: owner.workspaceId, userId: viewer.id, role: 'viewer' },
    ],
  });
  const created = await request<{ id: string }>(
    '/api/workspaces/' + owner.workspaceId + '/datasets',
    {
      token: owner.token,
      method: 'POST',
      body: { name: '5A 文件测试知识库', description: 'isolated integration fixture' },
    },
  );
  expect(created.response.status).toBe(201);
  datasetId = created.body.id;
});

afterAll(async () => {
  if (app) {
    await app.close();
    app = undefined;
  }
  if (db && createdWorkspaceIds.length) {
    await db.$transaction(async (tx) => {
      const records = await tx.fileRecord.findMany({
        where: { workspaceId: { in: createdWorkspaceIds } },
        select: { id: true },
      });
      await tx.document.deleteMany({ where: { workspaceId: { in: createdWorkspaceIds } } });
      await tx.fileRecord.deleteMany({ where: { id: { in: records.map((record) => record.id) } } });
      await tx.dataset.deleteMany({ where: { workspaceId: { in: createdWorkspaceIds } } });
      await tx.authRefreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await tx.workspaceMember.deleteMany({
        where: {
          OR: [{ userId: { in: createdUserIds } }, { workspaceId: { in: createdWorkspaceIds } }],
        },
      });
      await tx.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
      await tx.user.deleteMany({ where: { id: { in: createdUserIds } } });
    });
  }
  await rm(root, { recursive: true, force: true });
  if (originalEnvironment.storage === undefined) delete process.env.FILE_STORAGE_DIR;
  else process.env.FILE_STORAGE_DIR = originalEnvironment.storage;
  if (originalEnvironment.max === undefined) delete process.env.DOCUMENT_UPLOAD_MAX_BYTES;
  else process.env.DOCUMENT_UPLOAD_MAX_BYTES = originalEnvironment.max;
});

describe('knowledge datasets and original files', () => {
  it('creates workspace datasets and paginates results', async () => {
    const second = await request<{ id: string }>(
      '/api/workspaces/' + owner.workspaceId + '/datasets',
      {
        token: owner.token,
        method: 'POST',
        body: { name: '5A 分页测试知识库' },
      },
    );
    expect(second.response.status).toBe(201);
    const page = await request<{ items: Array<{ id: string }>; total: number; page: number }>(
      `/api/workspaces/${owner.workspaceId}/datasets?page=1&pageSize=1`,
      { token: owner.token },
    );
    expect(page.response.status).toBe(200);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.total).toBe(2);
    expect(page.body.page).toBe(1);
  });

  it('uploads PDF, TXT and Markdown, persists state, and downloads identical bytes', async () => {
    const pdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n',
    );
    const text = Buffer.from('AgentFlow TXT fixture\n', 'utf8');
    const markdown = Buffer.from('# 5A Markdown\n\nOriginal bytes.\n', 'utf8');
    const fixtures = [
      ['brief.pdf', pdf, 'application/pdf'],
      ['notes.txt', text, 'text/plain'],
      ['guide.md', markdown, 'text/markdown'],
    ] as const;
    const stored: Array<{ id: string; name: string; content: Buffer }> = [];
    for (const [name, content, mime] of fixtures) {
      const result = await upload(owner, datasetId, name, content, mime);
      expect(result.response.status).toBe(201);
      expect(result.body.status).toBe('pending');
      expect(result.body.statusDescription).toContain('待开始索引');
      stored.push({ id: String(result.body.id), name, content });
    }
    const list = await request<{ items: Array<{ id: string; name: string; status: string }> }>(
      `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents?page=1&pageSize=10`,
      { token: owner.token },
    );
    expect(list.body.items).toHaveLength(3);
    expect(list.body.items.every((document) => document.status === 'pending')).toBe(true);

    for (const document of stored) {
      const response = await fetch(
        `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${document.id}/download`,
        { headers: { Authorization: `Bearer ${owner.token}` } },
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-disposition')).toContain('attachment');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(document.content);
    }

    const persisted = await request<{ id: string; status: string }>(
      `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${stored[1]!.id}/status`,
      { token: owner.token },
    );
    expect(persisted.response.status).toBe(200);
    expect(persisted.body.status).toBe('pending');

    const duplicateA = await upload(owner, datasetId, 'same.txt', text, 'text/plain');
    const duplicateB = await upload(owner, datasetId, 'same.txt', text, 'text/plain');
    expect(duplicateA.body.id).not.toBe(duplicateB.body.id);
    const replay = await upload(owner, datasetId, 'same.txt', text, 'text/plain', duplicateA.key);
    expect(replay.body.id).toBe(duplicateA.body.id);
    const conflict = await upload(
      owner,
      datasetId,
      'same.txt',
      Buffer.from('different'),
      'text/plain',
      duplicateA.key,
    );
    expect(conflict.response.status).toBe(409);
  });

  it('preserves UTF-8 upload names through Multer, Prisma, API responses, and downloads', async () => {
    const pdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n',
    );
    const fixtures = [
      ['中文说明.txt', Buffer.from('UTF-8 中文 TXT 内容。', 'utf8'), 'text/plain'],
      ['中文扫描报告.pdf', pdf, 'application/pdf'],
      ['AgentFlow Mixed-混合说明.md', Buffer.from('# 混合 Markdown\n', 'utf8'), 'text/markdown'],
      ['ascii-50%-notes.txt', Buffer.from('ASCII filename 50%.\n', 'ascii'), 'text/plain'],
      ['报告 "最终版" (50%).txt', Buffer.from('特殊字符文件名。', 'utf8'), 'text/plain'],
    ] as const;

    for (const [name, content, mimeType] of fixtures) {
      const expectedChecksum = createHash('sha256').update(content).digest('hex');
      const uploaded = await upload(owner, datasetId, name, content, mimeType);
      expect(uploaded.response.status).toBe(201);
      expect(uploaded.body.name).toBe(name);
      expect(uploaded.body.checksum).toBe(expectedChecksum);

      const persisted = await db.document.findUnique({
        where: { id: String(uploaded.body.id) },
        include: { fileRecord: true },
      });
      expect(persisted?.name).toBe(name);
      expect(persisted?.fileRecord?.originalName).toBe(name);
      expect(persisted?.checksum).toBe(expectedChecksum);
      expect(persisted?.fileRecord?.checksum).toBe(expectedChecksum);

      const downloaded = await fetch(
        `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${String(uploaded.body.id)}/download`,
        { headers: { Authorization: `Bearer ${owner.token}` } },
      );
      expect(downloaded.status).toBe(200);
      const contentDisposition = downloaded.headers.get('content-disposition') ?? '';
      const encodedName = contentDisposition.match(/filename\*=UTF-8''([^;]+)/iu)?.[1];
      const fallbackName = contentDisposition.match(/filename="([^"]*)"/iu)?.[1];
      expect(encodedName).toBeDefined();
      expect(decodeURIComponent(encodedName!)).toBe(name);
      expect(fallbackName).toBeDefined();
      expect([...fallbackName!].every((character) => character.charCodeAt(0) <= 0x7e)).toBe(true);

      const bytes = Buffer.from(await downloaded.arrayBuffer());
      expect(bytes).toEqual(content);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(expectedChecksum);
    }
  });

  it('rejects unsafe types, forged MIME, traversal names, empty and oversized files', async () => {
    const plain = Buffer.from('not a PDF');
    expect(
      (await upload(owner, datasetId, 'malware.exe', plain, 'application/octet-stream')).response
        .status,
    ).toBe(400);
    expect((await upload(owner, datasetId, 'fake.txt', plain, 'text/html')).response.status).toBe(
      400,
    );
    expect(
      (await upload(owner, datasetId, 'not-pdf.pdf', plain, 'application/pdf')).response.status,
    ).toBe(400);
    expect(
      (await upload(owner, datasetId, 'malware.exe.pdf', plain, 'application/pdf')).response.status,
    ).toBe(400);
    expect(
      (await upload(owner, datasetId, 'binary.txt', Uint8Array.from([0xff, 0x00]), 'text/plain'))
        .response.status,
    ).toBe(400);
    const traversal = await upload(owner, datasetId, '../escape.txt', plain, 'text/plain');
    expect(traversal.response.status).toBe(201);
    expect(String(traversal.body.name)).not.toContain('..');
    const traversalRecord = await db.document.findUnique({
      where: { id: String(traversal.body.id) },
      include: { fileRecord: true },
    });
    expect(traversalRecord?.fileRecord?.storedKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(
      (await upload(owner, datasetId, 'empty.txt', new Uint8Array(), 'text/plain')).response.status,
    ).toBe(400);
    const large = Buffer.alloc(2049, 'x');
    expect((await upload(owner, datasetId, 'large.txt', large, 'text/plain')).response.status).toBe(
      413,
    );
  });

  it('enforces member roles, cross-workspace file isolation and live revocation', async () => {
    const viewerUpload = await upload(
      viewer,
      datasetId,
      'viewer.txt',
      Buffer.from('read only'),
      'text/plain',
      randomUUID(),
      '',
      owner.workspaceId,
    );
    expect(viewerUpload.response.status).toBe(403);
    const viewerDataset = await request<{ id: string }>(
      `/api/workspaces/${owner.workspaceId}/datasets`,
      {
        token: viewer.token,
        method: 'POST',
        body: { name: 'Viewer write should fail' },
      },
    );
    expect(viewerDataset.response.status).toBe(403);

    const editorUpload = await upload(
      editor,
      datasetId,
      'editor.txt',
      Buffer.from('editor can write'),
      'text/plain',
      randomUUID(),
      '',
      owner.workspaceId,
    );
    expect(editorUpload.response.status).toBe(201);
    const editorDocumentId = String(editorUpload.body.id);
    const viewerDownload = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${editorDocumentId}/download`,
      { headers: { Authorization: `Bearer ${viewer.token}` } },
    );
    expect(viewerDownload.status).toBe(200);
    const editorDataset = await request<{ id: string }>(
      `/api/workspaces/${owner.workspaceId}/datasets`,
      {
        token: editor.token,
        method: 'POST',
        body: { name: 'Editor 创建的知识库' },
      },
    );
    expect(editorDataset.response.status).toBe(201);
    const viewerDelete = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${editorDocumentId}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${viewer.token}`, Origin: origin } },
    );
    expect(viewerDelete.status).toBe(403);
    const editorDelete = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${editorDocumentId}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${editor.token}`, Origin: origin } },
    );
    expect(editorDelete.status).toBe(204);

    const foreignDataset = await request<{ id: string }>(
      `/api/workspaces/${editor.workspaceId}/datasets`,
      {
        token: editor.token,
        method: 'POST',
        body: { name: '5A 另一工作空间' },
      },
    );
    expect(foreignDataset.response.status).toBe(201);
    const foreignUpload = await upload(
      editor,
      foreignDataset.body.id,
      'foreign.txt',
      Buffer.from('secret'),
      'text/plain',
      randomUUID(),
      '',
      editor.workspaceId,
    );
    expect(foreignUpload.response.status).toBe(201);
    const crossWorkspace = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${foreignUpload.body.id}/download`,
      { headers: { Authorization: `Bearer ${owner.token}` } },
    );
    expect(crossWorkspace.status).toBe(403);

    await db.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId: owner.workspaceId, userId: viewer.id } },
    });
    const afterRevocation = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${editorDocumentId}/download`,
      { headers: { Authorization: `Bearer ${viewer.token}` } },
    );
    expect(afterRevocation.status).toBe(403);

    const unauthenticated = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents`,
      { method: 'POST', body: new FormData() },
    );
    expect(unauthenticated.status).toBe(401);
  });

  it('recovers interrupted uploads, cleans failed storage attempts, and keeps records consistent on delete', async () => {
    const content = Buffer.from('recover after interrupted request', 'utf8');
    const key = randomUUID();
    const storedKey = randomUUID();
    const fileRecord = await db.fileRecord.create({
      data: {
        workspaceId: owner.workspaceId,
        originalName: 'interrupted.txt',
        storedKey,
        mimeType: 'text/plain',
        fileSize: BigInt(content.length),
        checksum: (await import('node:crypto')).createHash('sha256').update(content).digest('hex'),
        status: 'uploading',
        leaseExpiresAt: new Date(Date.now() - 1000),
      },
    });
    const interrupted = await db.document.create({
      data: {
        workspaceId: owner.workspaceId,
        datasetId,
        fileRecordId: fileRecord.id,
        externalKey: key,
        name: 'interrupted.txt',
        mimeType: 'text/plain',
        sizeBytes: BigInt(content.length),
        checksum: fileRecord.checksum,
        storageKey: storedKey,
        status: 'uploading',
      },
    });
    const resumed = await upload(owner, datasetId, 'interrupted.txt', content, 'text/plain', key);
    expect(resumed.response.status).toBe(201);
    expect(resumed.body.id).toBe(interrupted.id);
    expect(resumed.body.status).toBe('pending');

    const backup = `${root}-backup`;
    await rename(root, backup);
    await writeFile(root, 'not a directory');
    const failed = await upload(
      owner,
      datasetId,
      'retry.txt',
      Buffer.from('retry me'),
      'text/plain',
    );
    expect(failed.response.status).toBe(503);
    await unlink(root);
    await rename(backup, root);
    const failedRecord = await db.document.findUnique({
      where: { datasetId_externalKey: { datasetId, externalKey: failed.key } },
      include: { fileRecord: true },
    });
    expect(failedRecord?.status).toBe('failed');
    expect(failedRecord?.fileRecord?.status).toBe('missing');
    const retried = await upload(
      owner,
      datasetId,
      'retry.txt',
      Buffer.from('retry me'),
      'text/plain',
      String(failedRecord?.externalKey),
      `/${String(failedRecord?.id)}/retry`,
    );
    expect(retried.response.status).toBe(201);
    expect(retried.body.status).toBe('pending');

    const deleteTargetId = String(retried.body.id);
    const targetBefore = await db.document.findUnique({
      where: { id: deleteTargetId },
      include: { fileRecord: true },
    });
    expect(targetBefore?.fileRecord).not.toBeNull();
    const deleted = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${deleteTargetId}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${owner.token}`, Origin: origin } },
    );
    expect(deleted.status).toBe(204);
    expect(await db.document.findUnique({ where: { id: deleteTargetId } })).toBeNull();
    expect(
      await db.fileRecord.findUnique({ where: { id: targetBefore!.fileRecordId! } }),
    ).toBeNull();
    await expect(readFile(join(root, targetBefore!.fileRecord!.storedKey))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('serves stored bytes after API restart and retains history on a fresh list request', async () => {
    const files = await request<{ items: Array<{ id: string }> }>(
      `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents?page=1&pageSize=100`,
      { token: owner.token },
    );
    expect(files.response.status).toBe(200);
    const first = files.body.items[0];
    expect(first).toBeDefined();
    await app?.close();
    app = undefined;
    await boot();
    const reloaded = await request<{ items: Array<{ id: string }> }>(
      `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents?page=1&pageSize=100`,
      { token: owner.token },
    );
    expect(reloaded.response.status).toBe(200);
    expect(reloaded.body.items.some((item) => item.id === first!.id)).toBe(true);
    const id = reloaded.body.items[0]!.id;
    const downloaded = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${id}/download`,
      { headers: { Authorization: `Bearer ${owner.token}` } },
    );
    expect(downloaded.status).toBe(200);
    expect((await downloaded.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });
});

describe('document indexing and pgvector management APIs', () => {
  it('creates one queued version, supports restart requests idempotently, and denies Viewer writes', async () => {
    const uploaded = await upload(
      owner,
      datasetId,
      'index-request.txt',
      Buffer.from('Document indexing queue request fixture.', 'utf8'),
      'text/plain',
    );
    expect(uploaded.response.status).toBe(201);
    const documentId = String(uploaded.body.id);
    const endpoint = `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${documentId}/index`;

    const viewerAttempt = await request(endpoint, {
      token: viewer.token,
      method: 'POST',
      body: {},
    });
    expect(viewerAttempt.response.status).toBe(403);

    const first = await request<{
      id: string;
      version: number;
      status: string;
      provider: string;
      model: string;
      dimension: number;
      chunkSize: number;
      chunkOverlap: number;
    }>(endpoint, {
      token: owner.token,
      method: 'POST',
      body: { chunkSize: 256, chunkOverlap: 32 },
    });
    expect(first.response.status).toBe(201);
    expect(first.body).toMatchObject({
      version: 1,
      status: 'queued',
      provider: 'mock',
      model: 'mock-hash-bow-384',
      dimension: 384,
      chunkSize: 256,
      chunkOverlap: 32,
    });

    const duplicate = await request<{ id: string }>(endpoint, {
      token: owner.token,
      method: 'POST',
      body: { chunkSize: 999, chunkOverlap: 10 },
    });
    expect(duplicate.response.status).toBe(201);
    expect(duplicate.body.id).toBe(first.body.id);
    expect(await db.documentIndexVersion.count({ where: { documentId, status: 'queued' } })).toBe(
      1,
    );
  });

  it('returns persisted chunks and cosine-ranked results while rejecting cross-Workspace document filters', async () => {
    const content = Buffer.from('Atlas workflow indexes documents for Chinese search.', 'utf8');
    const uploaded = await upload(owner, datasetId, 'indexed.txt', content, 'text/plain');
    expect(uploaded.response.status).toBe(201);
    const documentId = String(uploaded.body.id);
    const vectorProvider = new MockEmbeddingProvider();
    const chunkText = 'Atlas workflow indexes documents for Chinese search.';
    const [vector] = await vectorProvider.embed([chunkText]);
    const index = await db.documentIndexVersion.create({
      data: {
        workspaceId: owner.workspaceId,
        datasetId,
        documentId,
        version: 1,
        status: 'completed',
        provider: vectorProvider.provider,
        model: vectorProvider.model,
        dimension: vectorProvider.dimension,
        embeddingVersion: vectorProvider.embeddingVersion,
        chunkSize: 1200,
        chunkOverlap: 150,
        chunkCount: 1,
        extractedCharacters: chunkText.length,
        sourceChecksum: String(uploaded.body.checksum),
        startedAt: new Date(),
        finishedAt: new Date(),
      },
    });
    await db.$executeRaw`
      INSERT INTO "DocumentChunk" (
        "id", "workspaceId", "datasetId", "documentId", "indexVersionId",
        "chunkIndex", "text", "charCount", "pageNumber", "sourceStart", "sourceEnd",
        "contentHash", "embedding"
      ) VALUES (
        ${randomUUID()}::uuid,
        ${owner.workspaceId}::uuid,
        ${datasetId}::uuid,
        ${documentId}::uuid,
        ${index.id}::uuid,
        0,
        ${chunkText},
        ${chunkText.length},
        NULL,
        0,
        ${chunkText.length},
        ${createHash('sha256').update(chunkText, 'utf8').digest('hex')},
        ${serializeVector(vector!)}::vector(384)
      )
    `;
    await db.document.update({ where: { id: documentId }, data: { status: 'completed' } });

    await db.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: owner.workspaceId, userId: viewer.id } },
      create: { workspaceId: owner.workspaceId, userId: viewer.id, role: 'viewer' },
      update: { role: 'viewer' },
    });

    const chunks = await request<{
      total: number;
      index: { status: string; chunkCount: number };
      items: Array<{ text: string; pageNumber: number | null }>;
    }>(
      `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/documents/${documentId}/chunks`,
      { token: viewer.token },
    );
    expect(chunks.response.status).toBe(200);
    expect(chunks.body).toMatchObject({
      total: 1,
      index: { status: 'completed', chunkCount: 1 },
      items: [{ text: chunkText, pageNumber: null }],
    });

    const search = await request<{
      provider: string;
      model: string;
      dimension: number;
      items: Array<{ documentId: string; similarityScore: number; text: string }>;
    }>(`/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/search`, {
      token: owner.token,
      method: 'POST',
      body: { query: 'Atlas workflow indexes', topK: 3 },
    });
    expect(search.response.status).toBe(201);
    expect(search.body).toMatchObject({
      provider: 'mock',
      model: vectorProvider.model,
      dimension: 384,
    });
    expect(search.body.items[0]).toMatchObject({ documentId, text: chunkText });
    expect(search.body.items[0]?.similarityScore).toBeGreaterThan(0);

    const foreignDataset = await request<{ id: string }>(
      `/api/workspaces/${editor.workspaceId}/datasets`,
      { token: editor.token, method: 'POST', body: { name: '5B cross-workspace fixture' } },
    );
    expect(foreignDataset.response.status).toBe(201);
    const foreignDocument = await upload(
      editor,
      foreignDataset.body.id,
      'foreign.txt',
      Buffer.from('foreign workspace only', 'utf8'),
      'text/plain',
      randomUUID(),
      '',
      editor.workspaceId,
    );
    expect(foreignDocument.response.status).toBe(201);
    const crossWorkspace = await request(
      `/api/workspaces/${owner.workspaceId}/datasets/${datasetId}/search`,
      {
        token: owner.token,
        method: 'POST',
        body: { query: 'foreign', documentIds: [foreignDocument.body.id] },
      },
    );
    expect(crossWorkspace.response.status).toBe(403);
  });
});
