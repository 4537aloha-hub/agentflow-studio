import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { serializeVector } from '@agentflow/database';
import type { PrismaClient } from '@agentflow/database';
import { MockEmbeddingProvider } from '@agentflow/document-indexing';
import { LEGACY_PLACEHOLDER_NODE_TYPE } from '@agentflow/node-contracts';
import { createRunProducer, runQueueSettings } from '@agentflow/run-queue';
import {
  createEmptyWorkflowDefinition,
  createEmptyWorkflowLayout,
} from '@agentflow/workflow-schema';
import type { WorkflowDefinition } from '@agentflow/workflow-schema';
import { createApiApplication } from '../../src/app-factory.js';
import { PrismaService } from '../../src/database/prisma.service.js';

const prefix = `af3b-${randomUUID()}`;
const origin = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173';
const children = new Set<ChildProcess>();
let app: INestApplication;
let base: string;
let db: PrismaClient;
let owner: Account;
let editor: Account;
let viewer: Account;
let oldPrefix: string | undefined;

interface Account {
  token: string;
  id: string;
  workspaceId: string;
}
interface Run {
  runId: string;
  status: string;
  snapshotRevision: number;
  executionAttempt: number;
  result: unknown;
  error: { code: string } | null;
}
interface Page<T> {
  items: T[];
  total: number;
}
interface Event {
  seq: number;
  type: string;
  nodeRunId: string | null;
  payload: unknown;
}

async function api<T = Record<string, unknown>>(
  path: string,
  options: {
    token?: string;
    method?: string;
    body?: unknown;
    key?: string;
    base?: string;
  } = {},
) {
  const headers: Record<string, string> = { Origin: origin, 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.key) headers['Idempotency-Key'] = options.key;
  const response = await fetch(`${options.base ?? base}/api${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(12_000),
  });
  return { status: response.status, body: (await response.json()) as T };
}

async function account(): Promise<Account> {
  const password = `test-${randomUUID()}`;
  const registered = await api<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `3b-${randomUUID()}@example.test`,
      displayName: 'Run fixture',
      password,
      confirmPassword: password,
    },
  });
  expect(registered.status).toBe(201);
  const workspace = await api<Array<{ id: string }>>('/workspaces', {
    token: registered.body.accessToken,
  });
  return {
    token: registered.body.accessToken,
    id: registered.body.user.id,
    workspaceId: workspace.body[0]!.id,
  };
}

function graph(id: string, template = 'Hello {{start.output.message}}'): WorkflowDefinition {
  const definition = createEmptyWorkflowDefinition(id);
  definition.inputs = {
    type: 'object',
    required: ['message'],
    properties: { message: { type: 'string' } },
    additionalProperties: false,
  };
  definition.nodes = [
    { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
    {
      id: 'template',
      type: 'core.template',
      definitionVersion: 1,
      config: { name: 'Template', template },
    },
    {
      id: 'condition',
      type: 'core.condition',
      definitionVersion: 1,
      config: {
        name: 'Condition',
        expression: '{{start.output.message}}',
        operator: 'contains',
        compareValue: 'world',
      },
    },
    {
      id: 'end-a',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'End A', resultTemplate: '{{template.output.text}}' },
    },
    {
      id: 'end-b',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'End B', resultTemplate: 'also reached' },
    },
    {
      id: 'end-c',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'End C', resultTemplate: 'false branch' },
    },
  ];
  definition.edges = [
    ['start', 'output', 'template'],
    ['template', 'output', 'condition'],
    ['condition', 'true', 'end-a'],
    ['condition', 'true', 'end-b'],
    ['condition', 'false', 'end-c'],
  ].map(([source, sourcePort, target], i) => ({
    id: `edge-${i}`,
    source: source!,
    sourcePort: sourcePort!,
    target: target!,
    targetPort: 'input',
  }));
  return definition;
}

async function workflow() {
  const root = `/workspaces/${owner.workspaceId}`;
  const application = await api<{ id: string }>(`${root}/applications`, {
    token: owner.token,
    method: 'POST',
    body: { name: `3B ${randomUUID()}` },
  });
  expect(application.status).toBe(201);
  const created = await api<{ id: string }>(
    `${root}/applications/${application.body.id}/workflows`,
    {
      token: owner.token,
      method: 'POST',
      body: { name: 'Workflow fixture' },
    },
  );
  expect(created.status).toBe(201);
  const id = created.body.id;
  return { id, root, draft: `${root}/workflows/${id}/draft`, runs: `${root}/workflows/${id}/runs` };
}

async function saveDraft(
  target: Awaited<ReturnType<typeof workflow>>,
  definition: WorkflowDefinition,
  expectedRevision = 1,
  layout = createEmptyWorkflowLayout(),
) {
  const saved = await api(target.draft, {
    token: owner.token,
    method: 'PUT',
    body: { expectedRevision, definition, layout },
  });
  expect(saved.status).toBe(200);
}
function submit(path: string, key = randomUUID(), message = 'world', address?: string) {
  return api<Run>(path, {
    method: 'POST',
    token: owner.token,
    body: { input: { message } },
    key,
    ...(address ? { base: address } : {}),
  });
}

function launch(
  queuePrefix = prefix,
  environment: NodeJS.ProcessEnv = {},
  entry = 'dist-integration/src/main.js',
) {
  const root = resolve(process.cwd(), '../worker');
  const child = spawn(process.execPath, [entry], {
    cwd: root,
    env: {
      ...process.env,
      LLM_MOCK_AGENT_SCENARIO: '',
      ...environment,
      RUN_QUEUE_PREFIX: queuePrefix,
    },
    stdio: 'ignore',
    windowsHide: true,
  });
  children.add(child);
  return child;
}
async function stop(child: ChildProcess) {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  children.delete(child);
}

async function eventually<T>(
  read: () => Promise<T>,
  matches: (value: T) => boolean,
  ms = 12_000,
): Promise<T> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const value = await read();
    if (matches(value)) return value;
    await delay(100);
  }
  throw new Error('The expected persisted state did not arrive in time.');
}
async function terminal(root: string, id: string, timeout?: number) {
  return eventually(
    async () => (await api<Run>(`${root}/runs/${id}`, { token: owner.token })).body,
    (value) => ['succeeded', 'failed', 'canceled'].includes(value.status),
    timeout,
  );
}

beforeAll(async () => {
  const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname;
  if (
    !['/agentflow_test', '/agentflow_5a_test', '/agentflow_5b_test'].includes(databaseName) ||
    new URL(process.env.REDIS_URL ?? '').pathname !== '/15'
  ) {
    throw new Error('A dedicated test database and Redis DB 15 are required.');
  }
  oldPrefix = process.env.RUN_QUEUE_PREFIX;
  process.env.RUN_QUEUE_PREFIX = prefix;
  app = await createApiApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  db = app.get(PrismaService).client;
  owner = await account();
  editor = await account();
  viewer = await account();
  await db.workspaceMember.create({
    data: { workspaceId: owner.workspaceId, userId: editor.id, role: 'editor' },
  });
  await db.workspaceMember.create({
    data: { workspaceId: owner.workspaceId, userId: viewer.id, role: 'viewer' },
  });
});

afterAll(async () => {
  await Promise.all([...children].map(stop));
  await app?.close();
  if (oldPrefix === undefined) delete process.env.RUN_QUEUE_PREFIX;
  else process.env.RUN_QUEUE_PREFIX = oldPrefix;
});

afterEach(async () => {
  await Promise.all([...children].map(stop));
});

describe('real API, PostgreSQL, Redis and standalone Worker', () => {
  it('authorizes streaming, resumes from the last seq, and syncs the real Worker terminal commit', async () => {
    const wf = await workflow();
    await saveDraft(wf, graph(wf.id, 'Hello {{start.output.message}}'));
    const created = await submit(wf.runs, randomUUID(), 'world-private-output-3d');
    expect(created.status).toBe(202);
    const id = created.body.runId;
    const path = `${base}/api${wf.root}/runs/${id}/stream`;
    const open = (url: string, token?: string, cursor?: string) =>
      fetch(url, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(cursor ? { 'Last-Event-ID': cursor } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    expect((await open(path)).status).toBe(401);
    const outsider = await account();
    expect((await open(path, outsider.token)).status).toBe(403);
    const foreign = `${base}/api/workspaces/${viewer.workspaceId}/runs/${id}/stream`;
    expect((await open(foreign, viewer.token)).status).toBe(404);
    expect((await open(path, viewer.token, '-1')).status).toBe(400);
    expect((await open(`${path}?cursorRunId=${randomUUID()}`, viewer.token, '1')).status).toBe(400);
    expect((await open(path, viewer.token, '999999')).status).toBe(409);

    const initial = await open(path, viewer.token);
    expect(initial.status).toBe(200);
    expect(initial.headers.get('content-type')).toContain('text/event-stream');
    expect(initial.headers.get('x-accel-buffering')).toBe('no');
    const read = initial.body!.getReader();
    const decoder = new TextDecoder();
    let initialText = '';
    while (!initialText.includes('event: run.queued')) {
      const chunk = await read.read();
      if (chunk.done) throw new Error('Stream closed before the queued event.');
      initialText += decoder.decode(chunk.value, { stream: true });
    }
    expect(initialText).toContain('id: 1\n');
    await read.cancel();

    const resumed = await open(`${path}?cursorRunId=${id}`, viewer.token, '1');
    expect(resumed.status).toBe(200);
    launch();
    const text = await resumed.text();
    const result = await terminal(wf.root, id);
    expect(result.status).toBe('succeeded');
    const detail = await api<{ items: Event[] }>(
      `${wf.root}/runs/${id}/events?afterSeq=1&limit=50`,
      {
        token: viewer.token,
      },
    );
    expect(detail.status).toBe(200);
    const sequence = detail.body.items.map((row) => row.seq);
    expect(sequence.length).toBeGreaterThan(4);
    expect(Array.from(text.matchAll(/^id: (\d+)$/gm), (match) => Number(match[1]))).toEqual(
      sequence,
    );
    expect(text).toContain('event: node.skipped');
    expect(text).toContain('event: run.completed');
    expect(text).not.toContain('world-private-output-3d');
    expect((await open(path, viewer.token, String(sequence.at(-1)))).status).toBe(204);
  }, 30_000);

  it('catches up committed events when no Redis notification is sent', async () => {
    const wf = await workflow();
    await saveDraft(wf, graph(wf.id));
    const created = await submit(wf.runs);
    expect(created.status).toBe(202);
    const runId = created.body.runId;
    const result = await fetch(`${base}/api${wf.root}/runs/${runId}/stream`, {
      headers: { Authorization: `Bearer ${owner.token}`, 'Last-Event-ID': '1' },
      signal: AbortSignal.timeout(10_000),
    });
    expect(result.status).toBe(200);
    await db.$transaction(async (tx) => {
      const run = await tx.workflowRun.update({
        where: { id: runId },
        data: { nextEventSeq: { increment: 1 }, status: 'failed', finishedAt: new Date() },
        select: { nextEventSeq: true },
      });
      await tx.runEvent.create({
        data: {
          runId,
          seq: run.nextEventSeq - 1,
          protocolVersion: 1,
          type: 'run.failed',
          payload: { privateFixture: 'discard-me' },
        },
      });
    });
    const text = await result.text();
    expect(text).toContain('id: 2\nevent: run.failed');
    expect(text).not.toContain('discard-me');
  });

  it('closes an established stream when its workspace membership is revoked', async () => {
    const wf = await workflow();
    await saveDraft(wf, graph(wf.id));
    const created = await submit(wf.runs);
    expect(created.status).toBe(202);
    const member = await account();
    await db.workspaceMember.create({
      data: { workspaceId: owner.workspaceId, userId: member.id, role: 'viewer' },
    });
    const path = `${base}/api${wf.root}/runs/${created.body.runId}/stream`;
    const open = () =>
      fetch(path, {
        headers: { Authorization: `Bearer ${member.token}` },
        signal: AbortSignal.timeout(12_000),
      });
    const stream = await open();
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('event: run.queued')) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Stream closed before the queued event.');
      text += decoder.decode(chunk.value, { stream: true });
    }
    await db.workspaceMember.delete({
      where: { workspaceId_userId: { workspaceId: owner.workspaceId, userId: member.id } },
    });
    for (;;) {
      if ((await reader.read()).done) break;
    }
    const denied = await open();
    expect(denied.status).toBe(403);
    await denied.body?.cancel();
  }, 20_000);

  it('drains and closes a real Worker session on a cooperative shutdown', async () => {
    const child = spawn(process.execPath, ['tests/graceful-process.mjs'], {
      cwd: resolve(process.cwd(), '../worker'),
      env: { ...process.env, RUN_QUEUE_PREFIX: prefix },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    });
    children.add(child);
    const messages: unknown[] = [];
    child.on('message', (entry) => messages.push(entry));
    try {
      await eventually(
        async () => messages.length,
        (length) => length === 1,
      );
      const exited = once(child, 'exit');
      child.send('shutdown');
      const [code] = await exited;
      expect(code).toBe(0);
      expect(messages).toMatchObject([{ event: 'worker.started' }, { event: 'worker.stopped' }]);
    } finally {
      await stop(child);
    }
  });

  it('rejects unauthorized, foreign, archived, invalid DAG, missing executor, revision and invalid input', async () => {
    const wf = await workflow();
    const post = { method: 'POST', body: { input: { message: 'world' } } };
    expect((await api(wf.runs, post)).status).toBe(401);
    expect((await api(wf.runs, { ...post, token: viewer.token })).status).toBe(403);
    expect((await submit(`${wf.root}/workflows/${randomUUID()}/runs`)).status).toBe(404);
    expect(await api(wf.runs, { ...post, token: owner.token })).toMatchObject({
      status: 422,
      body: { code: 'INVALID_GRAPH' },
    });
    const unsupported = graph(wf.id);
    unsupported.nodes.push({
      id: 'future',
      type: LEGACY_PLACEHOLDER_NODE_TYPE,
      definitionVersion: 1,
      config: { name: 'Future', summary: 'No executor registered.' },
    });
    await saveDraft(wf, unsupported);
    expect(await api(wf.runs, { ...post, token: owner.token })).toMatchObject({
      status: 422,
      body: { code: 'EXECUTOR_NOT_IMPLEMENTED' },
    });
    await saveDraft(wf, graph(wf.id), 2);
    expect(
      await api(wf.runs, { ...post, token: owner.token, body: { input: {}, draftRevision: 2 } }),
    ).toMatchObject({ status: 409, body: { code: 'DRAFT_REVISION_CONFLICT' } });
    expect(await api(wf.runs, { ...post, token: owner.token, body: { input: {} } })).toMatchObject({
      status: 422,
      body: { code: 'INVALID_INPUT' },
    });
    expect(
      await api(wf.runs, {
        ...post,
        token: owner.token,
        body: { input: { message: 'world', apiKey: 'fixture-secret' } },
      }),
    ).toMatchObject({ status: 422, body: { code: 'INVALID_INPUT' } });
    await db.workflow.update({ where: { id: wf.id }, data: { status: 'archived' } });
    expect(await api(wf.runs, { ...post, token: owner.token })).toMatchObject({
      status: 409,
      body: { code: 'WORKFLOW_ARCHIVED' },
    });
  });

  it('deduplicates requests, verifies immutable drafts and commits ordered nodes and events once', async () => {
    const wf = await workflow();
    await saveDraft(wf, graph(wf.id));
    const key = randomUUID();
    const [created, repeated] = await Promise.all([submit(wf.runs, key), submit(wf.runs, key)]);
    expect(created.status).toBe(202);
    expect(repeated.body.runId).toBe(created.body.runId);
    const id = created.body.runId;
    expect(created.body).toMatchObject({ status: 'queued', snapshotRevision: 2 });
    const { Redis } = await import('ioredis');
    const redis = new Redis(process.env.REDIS_URL!);
    try {
      expect(
        JSON.parse((await redis.hget(`${prefix}:workflow-runs-v1:${id}`, 'data')) ?? 'null'),
      ).toEqual({ version: 1, runId: id });
    } finally {
      redis.disconnect();
    }
    expect((await submit(wf.runs, key, 'different')).status).toBe(409);
    await saveDraft(wf, graph(wf.id, 'Changed'), 2);
    await expect(
      db.workflowRun.update({ where: { id }, data: { snapshotRevision: 3 } }),
    ).rejects.toThrow();
    const otherPrefix = `${prefix}-duplicate`;
    const duplicateQueue = createRunProducer(
      { ...runQueueSettings(), prefix: otherPrefix },
      () => undefined,
    );
    try {
      await eventually(
        async () =>
          duplicateQueue.enqueue(id).then(
            () => true,
            () => false,
          ),
        Boolean,
      );
      launch(otherPrefix);
      launch();
      const finished = await terminal(wf.root, id);
      expect(finished).toMatchObject({
        status: 'succeeded',
        executionAttempt: 1,
        result: [
          { nodeId: 'end-a', value: 'Hello world' },
          { nodeId: 'end-b', value: 'also reached' },
        ],
      });
      await duplicateQueue.enqueue(id);
      await delay(250);
      expect((await terminal(wf.root, id)).executionAttempt).toBe(1);
    } finally {
      await duplicateQueue.close();
    }
    const nodes = await api<Page<{ nodeId: string; status: string; output: unknown }>>(
      `${wf.root}/runs/${id}/nodes`,
      { token: viewer.token },
    );
    expect(nodes.body.total).toBe(6);
    expect(nodes.body.items).toContainEqual(
      expect.objectContaining({ nodeId: 'end-c', status: 'skipped', output: null }),
    );
    expect(nodes.body.items).toContainEqual(
      expect.objectContaining({
        nodeId: 'template',
        status: 'succeeded',
        output: { ports: { output: { text: 'Hello world' } } },
      }),
    );
    const read = await api<{ items: Event[]; hasMore: boolean; nextAfterSeq: number }>(
      `${wf.root}/runs/${id}/events?limit=2`,
      { token: owner.token },
    );
    expect(read.body).toMatchObject({
      nextAfterSeq: 2,
      hasMore: true,
      items: [{ type: 'run.queued' }, { type: 'run.started' }],
    });
    const rest = await api<{ items: Event[] }>(`${wf.root}/runs/${id}/events?afterSeq=2`, {
      token: owner.token,
    });
    const events = [...read.body.items, ...rest.body.items];
    expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
    expect(events.filter(({ type }) => type === 'run.completed')).toHaveLength(1);
    expect(
      events.filter(({ type }) => type.startsWith('node.')).every((event) => event.nodeRunId),
    ).toBe(true);
    expect(JSON.stringify(events)).not.toContain('Hello world');
    await expect(
      db.runEvent.updateMany({ where: { runId: id, seq: 1 }, data: { payload: {} } }),
    ).rejects.toThrow();
    await expect(
      db.runEvent.create({ data: { runId: id, seq: 1, type: 'run.queued', payload: {} } }),
    ).rejects.toThrow();
    expect(
      (await api(`/workspaces/${viewer.workspaceId}/runs/${id}`, { token: viewer.token })).status,
    ).toBe(404);
    expect(
      (await api(`/workspaces/${viewer.workspaceId}/runs/${id}/events`, { token: viewer.token }))
        .status,
    ).toBe(404);
    expect(
      (await api(`${wf.runs}?status=succeeded&pageSize=1`, { token: viewer.token })).body,
    ).toMatchObject({ total: 1, pageSize: 1, items: [{ runId: id }] });
    await Promise.all([...children].map(stop));
  });

  it('recovers a queued run after a real producer connection failure and records execution errors', async () => {
    const wf = await workflow();
    const definition = graph(wf.id, '{{start.output.optional}}');
    definition.inputs.properties!.optional = { type: 'string' };
    await saveDraft(wf, definition);
    const unavailable = createServer((socket) => socket.destroy());
    await new Promise<void>((resolveListen) => unavailable.listen(0, '127.0.0.1', resolveListen));
    const address = unavailable.address();
    if (!address || typeof address === 'string') throw new Error('Expected test socket address.');
    const previous = process.env.REDIS_URL!;
    const failing = await createApiApplication({ logger: false });
    await failing.listen(0, '127.0.0.1');
    process.env.REDIS_URL = `redis://127.0.0.1:${address.port}/15`;
    let created;
    try {
      created = await submit(wf.runs, randomUUID(), 'world', await failing.getUrl());
    } finally {
      process.env.REDIS_URL = previous;
      await failing.close();
      await new Promise<void>((resolveClose) => unavailable.close(() => resolveClose()));
    }
    expect(created.status).toBe(202);
    expect(
      await db.workflowRun.findUniqueOrThrow({ where: { id: created.body.runId } }),
    ).toMatchObject({ status: 'queued', executionAttempt: 0 });
    const child = launch();
    try {
      const finished = await terminal(wf.root, created.body.runId);
      expect(finished).toMatchObject({
        status: 'failed',
        executionAttempt: 1,
        error: { code: 'VARIABLE_UNAVAILABLE' },
      });
      const events = await db.runEvent.findMany({
        where: { runId: finished.runId, type: 'run.failed' },
      });
      expect(events).toHaveLength(1);
    } finally {
      await stop(child);
    }
  });

  it('selects a published version by ID and preserves its immutable definition', async () => {
    const wf = await workflow();
    const published = graph(wf.id, 'Published {{start.output.message}}');
    const version = await db.workflowVersion.create({
      data: {
        workflowId: wf.id,
        versionNumber: 7,
        schemaVersion: '1.0',
        definition: JSON.parse(
          JSON.stringify(published),
        ) as import('@agentflow/database/client').Prisma.InputJsonValue,
        definitionHash: createHash('sha256').update(JSON.stringify(published)).digest('hex'),
        createdById: owner.id,
      },
    });
    await expect(
      db.workflowVersion.update({ where: { id: version.id }, data: { versionNumber: 8 } }),
    ).rejects.toThrow();
    await saveDraft(wf, graph(wf.id, 'Draft'));
    const created = await api<Run>(wf.runs, {
      method: 'POST',
      token: owner.token,
      body: { workflowVersionId: version.id, input: { message: 'world' } },
    });
    expect(created).toMatchObject({
      status: 202,
      body: { snapshotRevision: 7, workflowVersionId: version.id },
    });
    const child = launch();
    try {
      expect((await terminal(wf.root, created.body.runId)).result).toEqual([
        { nodeId: 'end-a', value: 'Published world' },
        { nodeId: 'end-b', value: 'also reached' },
      ]);
    } finally {
      await stop(child);
    }
  });

  it('ends an expired run after the database attempt budget is exhausted', async () => {
    const wf = await workflow();
    await saveDraft(wf, graph(wf.id));
    const created = await submit(wf.runs);
    const id = created.body.runId;
    const expired = new Date(Date.now() - 1_000);
    await db.workflowRun.update({
      where: { id },
      data: {
        status: 'running',
        executionAttempt: 3,
        leaseExpiresAt: expired,
        nextDispatchAt: expired,
      },
    });
    const child = launch();
    try {
      expect(await terminal(wf.root, id)).toMatchObject({
        status: 'failed',
        executionAttempt: 3,
        error: { code: 'WORKER_ATTEMPTS_EXHAUSTED' },
      });
      expect(await db.nodeRun.count({ where: { runId: id } })).toBe(0);
      expect(await db.runEvent.count({ where: { runId: id, type: 'run.failed' } })).toBe(1);
    } finally {
      await stop(child);
    }
  });

  it('recovers a killed Worker after a durable claim and fences expired attempts', async () => {
    const wf = await workflow();
    await saveDraft(wf, graph(wf.id));
    const created = await submit(wf.runs, randomUUID(), 'other');
    const id = created.body.runId;
    const first = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`LOCK TABLE "NodeRun" IN SHARE MODE`;
        const child = launch();
        try {
          const running = await eventually(
            () => db.workflowRun.findUniqueOrThrow({ where: { id } }),
            (run) => run.status === 'running',
          );
          expect(running.executionAttempt).toBe(1);
        } finally {
          await stop(child);
        }
        return id;
      },
      { timeout: 18_000 },
    );
    expect(await db.nodeRun.count({ where: { runId: first } })).toBe(0);
    const expired = new Date(Date.now() - 1_000);
    await db.workflowRun.update({
      where: { id: first },
      data: { leaseExpiresAt: expired, nextDispatchAt: expired },
    });
    const restarted = launch();
    try {
      const finished = await terminal(wf.root, first, 50_000);
      expect(finished).toMatchObject({
        status: 'succeeded',
        executionAttempt: 2,
        result: [{ nodeId: 'end-c', value: 'false branch' }],
      });
      const nodes = await db.nodeRun.findMany({ where: { runId: first } });
      expect(nodes).toHaveLength(6);
      expect(nodes.every(({ attempt }) => attempt === 2)).toBe(true);
      const starts = await db.runEvent.findMany({
        where: { runId: first, type: 'run.started' },
        orderBy: { seq: 'asc' },
      });
      expect(starts.map(({ payload }) => payload)).toEqual([{ attempt: 1 }, { attempt: 2 }]);
      expect(await db.runEvent.count({ where: { runId: first, type: 'run.completed' } })).toBe(1);
    } finally {
      await stop(restarted);
    }
  }, 75_000);
});

function modelGraph(id: string, direct = false): WorkflowDefinition {
  const definition = graph(id);
  const [start, template] = definition.nodes;
  if (!start || !template) throw new Error('Invalid fixture.');
  definition.nodes = [
    start,
    ...(direct ? [] : [template]),
    {
      id: 'llm',
      type: 'core.llm',
      definitionVersion: 1,
      config: {
        name: 'LLM',
        modelProfileId: 'default',
        prompt: direct
          ? '{{start.output.message}}'
          : '{{template.output.text}} / {{start.output.message}}',
        ...(direct ? {} : { systemPrompt: 'Analyze {{start.output.message}}' }),
        maxTokens: 16,
      },
    },
    {
      id: 'end',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'End', resultTemplate: '{{llm.output.text}}' },
    },
  ];
  const ids = definition.nodes.map(({ id }) => id);
  definition.edges = ids.slice(1).map((target, index) => ({
    id: `model-edge-${index}`,
    source: ids[index]!,
    sourcePort: 'output',
    target,
    targetPort: 'input',
  }));
  return definition;
}

async function modelRun(direct = false) {
  const wf = await workflow();
  await saveDraft(wf, modelGraph(wf.id, direct));
  const previous = process.env.LLM_PROVIDER;
  process.env.LLM_PROVIDER = 'mock';
  try {
    const created = await submit(wf.runs);
    expect(created.status).toBe(202);
    return { wf, id: created.body.runId };
  } finally {
    if (previous === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = previous;
  }
}

async function modelFixture() {
  const responses: ServerResponse[] = [];
  const bodies: unknown[] = [];
  const fixtureKey = 'test-credential-never-persist';
  const server = createHttpServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    if (req.headers.authorization !== `Bearer ${fixtureKey}`) {
      res.writeHead(401).end();
      return;
    }
    bodies.push(JSON.parse(Buffer.concat(chunks).toString()) as unknown);
    responses.push(res);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture did not open a TCP port.');
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    bodies,
    responses,
    fixtureKey,
    env: {
      NODE_ENV: 'test',
      LLM_PROVIDER: 'openai-compatible',
      LLM_API_KEY: fixtureKey,
      LLM_DEFAULT_MODEL: 'fixture-model',
      LLM_TEST_LOOPBACK: '1',
      LLM_PROFILE_ID: 'default',
      LLM_BASE_URL: `${origin}/v1`,
      LLM_ALLOWED_ORIGINS: origin,
      LLM_REQUEST_TIMEOUT_MS: '20000',
    },
    respond() {
      responses[0]!.setHeader('x-request-id', 'fixture-request');
      responses[0]!.end(
        JSON.stringify({
          id: fixtureKey,
          model: 'fixture-model',
          choices: [{ message: { content: 'fixture model result' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 },
        }),
      );
    },
    reject() {
      responses[0]!.writeHead(429).end();
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

function httpGraph(id: string): WorkflowDefinition {
  const definition = createEmptyWorkflowDefinition(id);
  definition.inputs = {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
    additionalProperties: false,
  };
  definition.nodes = [
    { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
    {
      id: 'template',
      type: 'core.template',
      definitionVersion: 1,
      config: { name: 'Prepare', template: '{{start.output.message}}' },
    },
    {
      id: 'http',
      type: 'core.http_request',
      definitionVersion: 1,
      config: {
        name: 'HTTP fixture',
        method: 'POST',
        url: 'https://fixture.agentflow.test/echo',
        queryParams: [{ key: 'source', value: 'workflow' }],
        headers: [{ key: 'x-integration-case', value: '4a' }],
        bodyType: 'json',
        body: '{"message":"{{template.output.text}}"}',
        contentType: 'application/json',
        timeoutMs: 5_000,
        maxResponseBytes: 16_384,
        responseBodyPath: '',
        failOnNon2xx: true,
        maxAttempts: 1,
      },
    },
    {
      id: 'condition',
      type: 'core.condition',
      definitionVersion: 1,
      config: {
        name: 'Check HTTP status',
        expression: '{{http.output.statusCode}}',
        operator: 'equals',
        compareValue: '200',
      },
    },
    {
      id: 'end-ok',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'Accepted', resultTemplate: '{{http.output.body.received}}' },
    },
    {
      id: 'end-fail',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'Rejected', resultTemplate: 'unexpected status' },
    },
  ];
  definition.edges = [
    {
      id: 'start-template',
      source: 'start',
      sourcePort: 'output',
      target: 'template',
      targetPort: 'input',
    },
    {
      id: 'template-http',
      source: 'template',
      sourcePort: 'output',
      target: 'http',
      targetPort: 'input',
    },
    {
      id: 'http-condition',
      source: 'http',
      sourcePort: 'output',
      target: 'condition',
      targetPort: 'input',
    },
    {
      id: 'condition-ok',
      source: 'condition',
      sourcePort: 'true',
      target: 'end-ok',
      targetPort: 'input',
    },
    {
      id: 'condition-fail',
      source: 'condition',
      sourcePort: 'false',
      target: 'end-fail',
      targetPort: 'input',
    },
  ];
  return definition;
}

async function httpFixture(options: { holdResponse?: boolean } = {}) {
  let count = 0;
  let received: unknown;
  const server = createHttpServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    count += 1;
    received = {
      method: req.method,
      url: req.url,
      marker: req.headers['x-integration-case'],
      body: JSON.parse(Buffer.concat(chunks).toString()),
    };
    if (options.holdResponse) return;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        received: (received as { body: { message: string } }).body.message,
      }),
    );
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('HTTP fixture did not open a TCP port.');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    get count() {
      return count;
    },
    get received() {
      return received;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

describe('3C model execution on the real run stack', () => {
  it('cancels a queued job once with editor rights and keeps its execution layout immutable', async () => {
    const wf = await workflow();
    const original = graph(wf.id);
    const layout = createEmptyWorkflowLayout();
    layout.positions.start = { x: 123, y: 456 };
    await saveDraft(wf, original, 1, layout);
    const queued = await submit(wf.runs);
    expect(queued.status).toBe(202);
    const id = queued.body.runId;
    const resource = `${wf.root}/runs/${id}`;
    const snapshot = await api(`${resource}/snapshot`, { token: viewer.token });
    expect(snapshot).toMatchObject({ status: 200, body: { definition: original, layout } });
    await saveDraft(wf, graph(wf.id, 'Changed {{start.output.message}}'), 2);
    expect((await api(`${resource}/snapshot`, { token: viewer.token })).body).toEqual(
      snapshot.body,
    );
    await expect(
      db.workflowRun.update({ where: { id }, data: { layoutSnapshot: { changed: true } } }),
    ).rejects.toThrow();
    expect(
      (await api(`/workspaces/${viewer.workspaceId}/runs/${id}/snapshot`, { token: viewer.token }))
        .status,
    ).toBe(404);
    expect((await api(`${resource}/cancel`, { method: 'POST' })).status).toBe(401);
    expect((await api(`${resource}/cancel`, { method: 'POST', token: viewer.token })).status).toBe(
      403,
    );
    expect(
      (
        await api(`/workspaces/${viewer.workspaceId}/runs/${id}/cancel`, {
          method: 'POST',
          token: viewer.token,
        })
      ).status,
    ).toBe(404);
    const editor = await account();
    await db.workspaceMember.create({
      data: { workspaceId: owner.workspaceId, userId: editor.id, role: 'editor' },
    });
    const [first, second] = await Promise.all([
      api<Run>(`${resource}/cancel`, { method: 'POST', token: editor.token }),
      api<Run>(`${resource}/cancel`, { method: 'POST', token: editor.token }),
    ]);
    for (const result of [first, second])
      expect(result, JSON.stringify(result.body)).toMatchObject({
        status: 202,
        body: { status: 'canceled', executionAttempt: 0 },
      });
    const worker = launch();
    try {
      const { Redis } = await import('ioredis');
      const redis = new Redis(process.env.REDIS_URL!);
      try {
        await eventually(
          () => redis.exists(`${prefix}:workflow-runs-v1:${id}`),
          (count) => count === 0,
        );
      } finally {
        redis.disconnect();
      }
      expect(await db.nodeRun.count({ where: { runId: id } })).toBe(0);
      const events = await db.runEvent.findMany({ where: { runId: id }, orderBy: { seq: 'asc' } });
      expect(events.map(({ seq, type }) => [seq, type])).toEqual([
        [1, 'run.queued'],
        [2, 'run.cancel_requested'],
        [3, 'run.canceled'],
      ]);
      const listed = await api<Page<Run>>(`${wf.root}/runs?pageSize=1&status=canceled`, {
        token: viewer.token,
      });
      expect(listed.status).toBe(200);
      expect(listed.body.items[0]).toMatchObject({ runId: id, status: 'canceled' });
    } finally {
      await stop(worker);
    }
  }, 30_000);

  it.each(['cancel', 'finish', 'race'] as const)(
    'arbitrates running model completion and cancellation (%s)',
    async (order) => {
      const { wf, id } = await modelRun();
      const fixture = await modelFixture();
      const path = `${wf.root}/runs/${id}`;
      const stream = await fetch(`${base}/api${path}/stream`, {
        headers: { Authorization: `Bearer ${viewer.token}` },
        signal: AbortSignal.timeout(18_000),
      });
      const worker = launch(prefix, fixture.env);
      try {
        await eventually(
          async () => fixture.responses.length,
          (count) => count === 1,
        );
        if (order === 'finish') {
          fixture.respond();
          expect(await terminal(wf.root, id)).toMatchObject({ status: 'succeeded' });
        }
        const pending = api<Run>(`${path}/cancel`, { method: 'POST', token: owner.token });
        if (order === 'race') fixture.respond();
        const canceled = await pending;
        if (order === 'cancel') {
          expect(canceled.status).toBe(202);
          expect(await terminal(wf.root, id)).toMatchObject({
            status: 'canceled',
            error: { code: 'LLM_CALL_INDETERMINATE' },
          });
          expect(await db.llmCall.findFirst({ where: { runId: id } })).toMatchObject({
            status: 'indeterminate',
          });
          expect(await db.nodeRun.findFirst({ where: { runId: id, nodeId: 'end' } })).toMatchObject(
            { status: 'canceled', startedAt: null },
          );
          const repeated = await api<Run>(`${path}/cancel`, { method: 'POST', token: owner.token });
          expect(repeated).toMatchObject({ status: 202, body: { status: 'canceled' } });
        } else if (order === 'finish' || canceled.status !== 202) {
          expect(canceled).toMatchObject({ status: 409, body: { code: 'RUN_ALREADY_TERMINAL' } });
        } else {
          expect(await terminal(wf.root, id)).toMatchObject({ status: 'canceled' });
        }
        const text = await stream.text();
        const expected = canceled.status === 202 ? 'run.canceled' : 'run.completed';
        expect(text).toContain(`event: ${expected}`);
        expect(text.includes('event: run.cancel_requested')).toBe(canceled.status === 202);
        const events = await db.runEvent.findMany({
          where: { runId: id },
          orderBy: { seq: 'asc' },
        });
        expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
        expect(
          events
            .filter(({ type }) => ['run.canceled', 'run.completed', 'run.failed'].includes(type))
            .map(({ type }) => type),
        ).toEqual([expected]);
        const request = events.find(({ type }) => type === 'run.cancel_requested');
        if (request)
          expect(
            events.filter(({ seq, type }) => seq > request.seq && type === 'node.started'),
          ).toEqual([]);
        expect(fixture.bodies).toHaveLength(1);
      } finally {
        await stop(worker);
        await fixture.close();
      }
    },
    35_000,
  );

  it.each(['resume', 'without-notification'] as const)(
    'commits the running LLM before the blocked provider responds (%s)',
    async (mode) => {
      const { wf, id } = await modelRun();
      const fixture = await modelFixture();
      const controller = new AbortController();
      const open = (seq: number) =>
        fetch(`${base}/api${wf.root}/runs/${id}/stream`, {
          headers: { Authorization: `Bearer ${viewer.token}`, 'Last-Event-ID': String(seq) },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)]),
        });
      try {
        const stream = await open(0);
        expect(stream.status).toBe(200);
        const reader = stream.body!.getReader();
        const decoder = new TextDecoder();
        const workerPrefix = mode === 'resume' ? prefix : `${prefix}-no-stream-notify`;
        if (workerPrefix !== prefix) {
          const producer = createRunProducer(
            { ...runQueueSettings(), prefix: workerPrefix },
            () => undefined,
          );
          try {
            await producer.enqueue(id);
          } finally {
            await producer.close();
          }
        }
        launch(workerPrefix, fixture.env);
        await eventually(
          async () => fixture.responses.length,
          (count) => count === 1,
        );
        const node = await db.nodeRun.findUniqueOrThrow({
          where: { runId_nodeId_attempt: { runId: id, nodeId: 'llm', attempt: 1 } },
        });
        expect(node).toMatchObject({ status: 'running', finishedAt: null, output: null });
        const started = await db.runEvent.findFirstOrThrow({
          where: { runId: id, nodeRunId: node.id, type: 'node.started' },
        });
        let text = '';
        while (
          !text.includes(`id: ${started.seq}\nevent: node.started\n`) ||
          !text
            .split('\n\n')
            .some(
              (frame) =>
                frame.startsWith(`id: ${started.seq}\n`) && frame.includes('"nodeId":"llm"'),
            )
        ) {
          const chunk = await reader.read();
          if (chunk.done) throw new Error('Stream ended without the started event.');
          text += decoder.decode(chunk.value, { stream: true });
        }
        expect(fixture.responses[0]?.writableEnded).toBe(false);
        expect(await db.workflowRun.findUnique({ where: { id } })).toMatchObject({
          status: 'running',
        });
        expect(await db.runEvent.count({ where: { nodeRunId: node.id } })).toBe(1);

        if (mode === 'resume') {
          await reader.cancel();
          fixture.respond();
          expect(await terminal(wf.root, id)).toMatchObject({
            status: 'succeeded',
            executionAttempt: 1,
          });
          const resumed = await open(started.seq);
          const replay = await resumed.text();
          expect(replay).toContain(`id: ${started.seq + 1}\nevent: node.completed`);
          expect(replay).toContain('event: run.completed');
          expect(replay).not.toContain(`id: ${started.seq}\n`);
        } else {
          fixture.reject();
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            text += decoder.decode(chunk.value, { stream: true });
          }
          expect(text).toContain(`id: ${started.seq + 1}\nevent: node.failed`);
          expect(text).toContain('event: run.failed');
          expect(await terminal(wf.root, id)).toMatchObject({
            status: 'failed',
            executionAttempt: 1,
            error: { code: 'LLM_RATE_LIMITED' },
          });
        }
        expect(await db.nodeRun.findUnique({ where: { id: node.id } })).toMatchObject({
          status: mode === 'resume' ? 'succeeded' : 'failed',
        });
        const events = await db.runEvent.findMany({
          where: { runId: id },
          orderBy: { seq: 'asc' },
        });
        expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
        expect(fixture.bodies).toHaveLength(1);
      } finally {
        controller.abort();
        await Promise.all([...children].map(stop));
        await fixture.close();
      }
    },
    35_000,
  );

  it.each([false, true])(
    'runs with explicit Mock and persists usage (direct=%s)',
    async (direct) => {
      const { wf, id } = await modelRun(direct);
      launch(prefix, {
        LLM_PROVIDER: 'mock',
        LLM_PROFILE_ID: 'default',
        LLM_DEFAULT_MODEL: 'mock-model',
      });
      const finished = await terminal(wf.root, id);
      expect(finished, JSON.stringify(finished)).toMatchObject({
        status: 'succeeded',
        result: [{ nodeId: 'end', value: direct ? 'Mock: world' : 'Mock: Hello world / world' }],
      });
      const nodes = await api<Page<{ nodeId: string; output: unknown }>>(
        `${wf.root}/runs/${id}/nodes`,
        { token: viewer.token },
      );
      expect(nodes.body.items).toContainEqual(
        expect.objectContaining({
          nodeId: 'llm',
          output: expect.objectContaining({
            metadata: expect.objectContaining({
              provider: 'mock',
              usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 },
            }),
          }),
          llmCall: expect.objectContaining({ status: 'succeeded', model: 'mock-model' }),
        }),
      );
      const events = await db.runEvent.findMany({ where: { runId: id }, orderBy: { seq: 'asc' } });
      expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
      expect(JSON.stringify(events)).not.toContain('Mock:');
    },
  );

  it('fails before reserving a call when the Worker profile is missing', async () => {
    const { wf, id } = await modelRun();
    launch(prefix, { LLM_PROVIDER: 'disabled' });
    expect(await terminal(wf.root, id)).toMatchObject({
      status: 'failed',
      error: { code: 'LLM_PROVIDER_NOT_CONFIGURED' },
    });
    expect(await db.llmCall.count({ where: { runId: id } })).toBe(0);
  });

  it.each(['sent', 'response-received', 'success-persisted', 'stale-lease'] as const)(
    'protects a logical call across a %s failure boundary',
    async (boundary) => {
      const { wf, id } = await modelRun();
      const fixture = await modelFixture();
      const call = () =>
        db.llmCall.findUnique({
          where: { runId_nodeId_callId: { runId: id, nodeId: 'llm', callId: 'main' } },
        });
      const worker = launch(prefix, fixture.env);
      try {
        await eventually(
          async () => fixture.bodies.length,
          (length) => length === 1,
        );
        expect(fixture.bodies[0]).toMatchObject({
          messages: [
            { role: 'system', content: 'Analyze world' },
            { role: 'user', content: 'Hello world / world' },
          ],
          max_completion_tokens: 16,
        });
        expect(await call()).toMatchObject({ status: 'in_flight', attempt: 1 });
        const firstNode = await db.nodeRun.findUniqueOrThrow({
          where: { runId_nodeId_attempt: { runId: id, nodeId: 'llm', attempt: 1 } },
        });
        expect(firstNode.status).toBe('running');
        const firstStarted = await db.runEvent.findFirstOrThrow({
          where: { nodeRunId: firstNode.id, type: 'node.started' },
        });
        if (boundary === 'response-received' || boundary === 'success-persisted') {
          await db.$transaction(
            async (tx) => {
              if (boundary === 'response-received')
                await tx.$executeRaw`LOCK TABLE "LlmCall" IN SHARE MODE`;
              else await tx.$executeRaw`LOCK TABLE "NodeRun" IN SHARE MODE`;
              fixture.respond();
              if (boundary === 'response-received') {
                await eventually(
                  () => db.$queryRaw<Array<{ blocked: boolean }>>`
                  SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = '"LlmCall"'::regclass AND NOT granted) AS blocked
                `,
                  (rows) => rows[0]?.blocked === true,
                );
              } else {
                await eventually(call, (row) => row?.status === 'succeeded');
              }
              await stop(worker);
            },
            { timeout: 17_000 },
          );
        } else if (boundary === 'sent') {
          await stop(worker);
        }
        const expired = new Date(Date.now() - 1_000);
        await db.workflowRun.update({
          where: { id },
          data: { nextDispatchAt: expired, leaseExpiresAt: expired },
        });
        const recoveryPrefix = `${prefix}-llm-recovery`;
        const producer = createRunProducer(
          { ...runQueueSettings(), prefix: recoveryPrefix },
          () => undefined,
        );
        try {
          await producer.enqueue(id);
        } finally {
          await producer.close();
        }
        launch(recoveryPrefix, fixture.env);
        if (boundary === 'stale-lease') {
          await eventually(call, (row) => row?.status === 'indeterminate');
          fixture.respond();
        }
        const result = await terminal(wf.root, id);
        if (boundary === 'stale-lease') {
          const { Redis } = await import('ioredis');
          const redis = new Redis(process.env.REDIS_URL!);
          try {
            await eventually(
              () => redis.exists(`${prefix}:workflow-runs-v1:${id}`),
              (count) => count === 0,
            );
          } finally {
            redis.disconnect();
          }
        }
        const replay = boundary === 'success-persisted';
        expect(result).toMatchObject(
          replay
            ? {
                status: 'succeeded',
                executionAttempt: 2,
                result: [{ nodeId: 'end', value: 'fixture model result' }],
              }
            : { status: 'failed', executionAttempt: 2, error: { code: 'LLM_CALL_INDETERMINATE' } },
        );
        expect(fixture.bodies).toHaveLength(1);
        const saved = await call();
        expect(saved).toMatchObject({ status: replay ? 'succeeded' : 'indeterminate', attempt: 1 });
        if (replay)
          expect(saved?.response).toMatchObject({
            requestId: 'fixture-request',
            responseId: '[redacted]',
            usage: { promptTokens: 8, completionTokens: 3, totalTokens: 11 },
          });
        expect(JSON.stringify(saved)).not.toContain(fixture.fixtureKey);
        expect(
          await db.runEvent.count({
            where: { runId: id, type: { in: ['run.completed', 'run.failed'] } },
          }),
        ).toBe(1);
        const attempts = await db.nodeRun.findMany({
          where: { runId: id, nodeId: 'llm' },
          orderBy: { attempt: 'asc' },
        });
        expect(attempts).toMatchObject([
          {
            attempt: 1,
            status: 'failed',
            errorCode: replay ? 'WORKER_ATTEMPT_INTERRUPTED' : 'LLM_CALL_INDETERMINATE',
          },
          { attempt: 2, status: replay ? 'succeeded' : 'failed' },
        ]);
        const firstHistory = await db.runEvent.findMany({
          where: { nodeRunId: firstNode.id },
          orderBy: { seq: 'asc' },
        });
        expect(firstHistory.map(({ type }) => type)).toEqual(['node.started', 'node.failed']);
        expect(firstHistory[0]).toEqual(firstStarted);
        const currentNodes = await api<Page<{ attempt: number }>>(
          `${wf.root}/runs/${id}/nodes?attempt=2`,
          { token: viewer.token },
        );
        expect(currentNodes.status).toBe(200);
        expect(currentNodes.body.items.length).toBeGreaterThan(0);
        expect(currentNodes.body.items.every(({ attempt }) => attempt === 2)).toBe(true);
      } finally {
        await Promise.all([...children].map(stop));
        await fixture.close();
      }
    },
    45_000,
  );
});

describe('4A HTTP execution on the real API, PostgreSQL, Redis and standalone Worker', () => {
  it('executes Start → Template → HTTP → Condition → End and persists the actual response', async () => {
    const wf = await workflow();
    const definition = httpGraph(wf.id);
    await saveDraft(wf, definition);
    const fixture = await httpFixture();
    const created = await submit(wf.runs, randomUUID(), 'controlled HTTP payload');
    expect(created, JSON.stringify(created.body)).toMatchObject({ status: 202 });
    const id = created.body.runId;
    const stream = await fetch(`${base}/api${wf.root}/runs/${id}/stream`, {
      headers: { Authorization: `Bearer ${viewer.token}` },
      signal: AbortSignal.timeout(20_000),
    });
    expect(stream.status).toBe(200);
    const worker = launch(
      prefix,
      {
        NODE_ENV: 'test',
        HTTP_ALLOWED_ORIGINS: 'https://fixture.agentflow.test',
        HTTP_TEST_TRANSPORT_ORIGIN: fixture.origin,
      },
      'dist-integration/tests/fixtures/http-worker-entry.js',
    );
    try {
      const [eventsText, result] = await Promise.all([stream.text(), terminal(wf.root, id)]);
      expect(result.status).toBe('succeeded');
      expect(result.result).toEqual([
        {
          nodeId: 'http',
          value: expect.objectContaining({
            statusCode: 200,
            body: { ok: true, received: 'controlled HTTP payload' },
          }),
        },
        { nodeId: 'end-ok', value: 'controlled HTTP payload' },
      ]);
      expect(fixture.count).toBe(1);
      expect(fixture.received).toEqual({
        method: 'POST',
        url: '/echo?source=workflow',
        marker: '4a',
        body: { message: 'controlled HTTP payload' },
      });

      const call = await db.httpCall.findUnique({
        where: { runId_nodeId_callId: { runId: id, nodeId: 'http', callId: 'main' } },
      });
      expect(call).toMatchObject({
        status: 'succeeded',
        method: 'POST',
        targetOrigin: 'https://fixture.agentflow.test',
        statusCode: 200,
      });
      expect(call?.requestHash).toMatch(/^[a-f\d]{64}$/);
      expect(call?.response).toMatchObject({
        body: { ok: true, received: 'controlled HTTP payload' },
      });
      const nodeRun = await db.nodeRun.findFirst({
        where: { runId: id, nodeId: 'http', attempt: 1 },
      });
      expect(nodeRun).toMatchObject({ status: 'succeeded', nodeType: 'core.http_request' });
      expect(nodeRun?.output).toMatchObject({
        ports: {
          output: {
            statusCode: 200,
            ok: true,
            body: { ok: true, received: 'controlled HTTP payload' },
          },
        },
      });
      const history = await db.runEvent.findMany({ where: { runId: id }, orderBy: { seq: 'asc' } });
      expect(history.map(({ seq }) => seq)).toEqual(history.map((_, index) => index + 1));
      expect(history.map(({ type }) => type)).toEqual(
        expect.arrayContaining(['node.started', 'node.completed', 'run.completed']),
      );
      expect(eventsText).toContain('event: node.started');
      expect(eventsText).toContain('event: node.completed');
      expect(eventsText).toContain('event: run.completed');
      expect(eventsText).not.toContain('controlled HTTP payload');
    } finally {
      await stop(worker);
      await fixture.close();
    }
  }, 30_000);

  it('does not repeat an HTTP side effect after a Worker lease expires with an in-flight call', async () => {
    const wf = await workflow();
    await saveDraft(wf, httpGraph(wf.id));
    const fixture = await httpFixture({ holdResponse: true });
    const created = await submit(wf.runs, randomUUID(), 'single side effect');
    expect(created, JSON.stringify(created.body)).toMatchObject({ status: 202 });
    const id = created.body.runId;
    const environment = {
      NODE_ENV: 'test',
      HTTP_ALLOWED_ORIGINS: 'https://fixture.agentflow.test',
      HTTP_TEST_TRANSPORT_ORIGIN: fixture.origin,
    };
    const worker = launch(
      prefix,
      environment,
      'dist-integration/tests/fixtures/http-worker-entry.js',
    );
    try {
      await eventually(
        async () => fixture.count,
        (count) => count === 1,
      );
      const call = await eventually(
        () =>
          db.httpCall.findUnique({
            where: { runId_nodeId_callId: { runId: id, nodeId: 'http', callId: 'main' } },
          }),
        (row) => row?.status === 'in_flight',
      );
      expect(call).toMatchObject({ attempt: 1, status: 'in_flight' });
      expect(
        await db.nodeRun.findFirst({
          where: { runId: id, nodeId: 'http', attempt: 1, status: 'running' },
        }),
      ).not.toBeNull();
      expect(
        await db.runEvent.findFirst({
          where: { runId: id, nodeRun: { nodeId: 'http' }, type: 'node.started' },
        }),
      ).not.toBeNull();

      await stop(worker);
      const expired = new Date(Date.now() - 1_000);
      await db.workflowRun.update({
        where: { id },
        data: { nextDispatchAt: expired, leaseExpiresAt: expired },
      });
      const recoveryPrefix = `${prefix}-http-recovery`;
      const producer = createRunProducer(
        { ...runQueueSettings(), prefix: recoveryPrefix },
        () => undefined,
      );
      try {
        await producer.enqueue(id);
      } finally {
        await producer.close();
      }
      launch(recoveryPrefix, environment, 'dist-integration/tests/fixtures/http-worker-entry.js');

      const result = await terminal(wf.root, id);
      expect(result).toMatchObject({
        status: 'failed',
        executionAttempt: 2,
        error: { code: 'HTTP_CALL_INDETERMINATE' },
      });
      expect(fixture.count).toBe(1);
      expect(
        await db.httpCall.findUnique({
          where: { runId_nodeId_callId: { runId: id, nodeId: 'http', callId: 'main' } },
        }),
      ).toMatchObject({
        status: 'indeterminate',
        attempt: 1,
        errorCode: 'HTTP_CALL_INDETERMINATE',
      });
      expect(await db.runEvent.count({ where: { runId: id, type: 'run.failed' } })).toBe(1);
    } finally {
      await Promise.all([...children].map(stop));
      await fixture.close();
    }
  }, 30_000);
});

describe('4C durable approval pause and resume on the real API, PostgreSQL, Redis and Worker', () => {
  it('persists approval before the protected HTTP tool, enforces RBAC, and resumes from its checkpoint', async () => {
    const wf = await workflow();
    const definition = createEmptyWorkflowDefinition(wf.id);
    definition.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    definition.nodes = [
      { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'agent',
        type: 'core.agent',
        definitionVersion: 1,
        config: {
          name: 'Approval Agent',
          modelProfileId: 'default',
          instructions: 'Use Calculator and then the authorized HTTP tool.',
          prompt: 'Calculate 128 + 256, then read the fixture.',
          toolIds: ['calculator', 'http_get'],
          temperature: 0.7,
          maxTokens: 256,
          maxSteps: 6,
          maxToolCalls: 4,
          timeoutMs: 20_000,
          tokenBudget: 1_024,
        },
      },
      {
        id: 'end',
        type: 'core.end',
        definitionVersion: 1,
        config: { name: 'End', resultTemplate: '{{agent.output.result}}' },
      },
    ];
    definition.edges = [
      {
        id: 'start-agent',
        source: 'start',
        sourcePort: 'output',
        target: 'agent',
        targetPort: 'input',
      },
      {
        id: 'agent-end',
        source: 'agent',
        sourcePort: 'output',
        target: 'end',
        targetPort: 'input',
      },
    ];
    await saveDraft(wf, definition);
    let requestCount = 0;
    const fixture = createHttpServer((_req, res) => {
      requestCount++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'approval-http-fixture' }));
    });
    await new Promise<void>((ready) => fixture.listen(0, '127.0.0.1', ready));
    const fixtureAddress = fixture.address();
    if (!fixtureAddress || typeof fixtureAddress === 'string')
      throw new Error('Approval HTTP fixture did not open a TCP port.');
    const fixtureOrigin = `http://127.0.0.1:${fixtureAddress.port}`;
    const submitWithMock = async (message: string) => {
      const previousProvider = process.env.LLM_PROVIDER;
      process.env.LLM_PROVIDER = 'mock';
      try {
        return await submit(wf.runs, randomUUID(), message);
      } finally {
        if (previousProvider === undefined) delete process.env.LLM_PROVIDER;
        else process.env.LLM_PROVIDER = previousProvider;
      }
    };
    const created = await submitWithMock('approval task');
    expect(created.status, JSON.stringify(created.body)).toBe(202);
    const runId = created.body.runId;

    const workerEnvironment: NodeJS.ProcessEnv = {
      NODE_ENV: 'test',
      LLM_PROVIDER: 'mock',
      LLM_PROFILE_ID: 'default',
      LLM_DEFAULT_MODEL: 'mock-model',
      LLM_MOCK_AGENT_SCENARIO: 'calculator-http',
      APPROVAL_TTL_MS: '30000',
      AGENT_MOCK_HTTP_URL: 'https://fixture.agentflow.test/echo',
      AGENT_HTTP_GET_APPROVAL_POLICY: 'require_approval',
      HTTP_ALLOWED_ORIGINS: 'https://fixture.agentflow.test',
      HTTP_TEST_TRANSPORT_ORIGIN: fixtureOrigin,
    };
    let worker = launch(
      prefix,
      workerEnvironment,
      'dist-integration/tests/fixtures/http-worker-entry.js',
    );
    try {
      const waiting = await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: runId } }),
        (run) => run.status === 'waiting_approval',
      );
      expect(waiting).toMatchObject({ status: 'waiting_approval', leaseExpiresAt: null });
      expect(requestCount).toBe(0);
      const pending = await db.pendingApproval.findMany({ where: { runId } });
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        status: 'pending',
        toolName: 'http_get',
        logicalCallId: 'agent-tool-2-0',
        parameters: { url: 'https://fixture.agentflow.test/echo' },
      });
      const checkpoint = await db.agentCheckpoint.findUniqueOrThrow({
        where: { id: pending[0]!.checkpointId },
      });
      expect(checkpoint).toMatchObject({ status: 'pending', snapshotHash: waiting.snapshotHash });
      expect(checkpoint.state).toMatchObject({
        messages: expect.arrayContaining([
          expect.objectContaining({ role: 'tool', content: '{"value":384}' }),
        ]),
      });
      expect(
        await db.agentStep.count({ where: { runId, kind: 'model', status: 'succeeded' } }),
      ).toBe(2);
      expect(
        await db.agentStep.count({ where: { runId, nodeId: 'agent', status: 'waiting_approval' } }),
      ).toBe(1);
      const completedModelsBeforeRestart = await db.llmCall.count({
        where: { runId, status: 'succeeded' },
      });
      await stop(worker);
      worker = launch(
        prefix,
        workerEnvironment,
        'dist-integration/tests/fixtures/http-worker-entry.js',
      );
      await delay(1_200);
      expect(await db.workflowRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
        status: 'waiting_approval',
        leaseExpiresAt: null,
        nextDispatchAt: null,
      });
      expect(await db.llmCall.count({ where: { runId, status: 'succeeded' } })).toBe(
        completedModelsBeforeRestart,
      );
      expect(requestCount).toBe(0);
      const approvalPath = `/workspaces/${owner.workspaceId}/approvals/${pending[0]!.id}`;
      expect(
        (await api(`${approvalPath}/approve`, { method: 'POST', token: viewer.token })).status,
      ).toBe(403);
      expect(
        (
          await api(`${approvalPath}/reject`, {
            method: 'POST',
            token: viewer.token,
            body: { reason: 'Viewer is read-only.' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await api(`/workspaces/${viewer.workspaceId}/approvals/${pending[0]!.id}`, {
            token: viewer.token,
          })
        ).status,
      ).toBe(404);

      // A pending checkpoint must survive both API and Worker process restarts. The waiting run
      // has no lease or dispatch time, so a new Worker must not replay the paused Agent job.
      await stop(worker);
      await app.close();
      app = await createApiApplication({ logger: false });
      await app.listen(0, '127.0.0.1');
      base = await app.getUrl();
      db = app.get(PrismaService).client;
      worker = launch(
        prefix,
        workerEnvironment,
        'dist-integration/tests/fixtures/http-worker-entry.js',
      );
      await delay(1_200);
      expect(await db.workflowRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
        status: 'waiting_approval',
        leaseExpiresAt: null,
        nextDispatchAt: null,
      });
      expect(await db.llmCall.count({ where: { runId, status: 'succeeded' } })).toBe(
        completedModelsBeforeRestart,
      );
      const approvalsAfterRestart = await api<{
        items: Array<{ id: string; status: string }>;
      }>(`/workspaces/${owner.workspaceId}/approvals?runId=${runId}`, { token: owner.token });
      expect(approvalsAfterRestart.status).toBe(200);
      expect(approvalsAfterRestart.body.items).toContainEqual(
        expect.objectContaining({ id: pending[0]!.id, status: 'pending' }),
      );
      const eventsResponse = await fetch(`${base}/api${wf.root}/runs/${runId}/stream`, {
        headers: { Authorization: `Bearer ${viewer.token}` },
        signal: AbortSignal.timeout(25_000),
      });
      expect(eventsResponse.status).toBe(200);

      const approvalResponse = await api(`${approvalPath}/approve`, {
        method: 'POST',
        token: owner.token,
      });
      expect(approvalResponse.status).toBe(202);
      expect(approvalResponse.body).toMatchObject({ id: pending[0]!.id, status: 'approved' });
      const duplicateDecision = await api(`${approvalPath}/approve`, {
        method: 'POST',
        token: owner.token,
      });
      expect(duplicateDecision.status).toBe(202);

      const [streamText, result] = await Promise.all([
        eventsResponse.text(),
        terminal(wf.root, runId, 25_000),
      ]);
      expect(result).toMatchObject({
        status: 'succeeded',
        result: [
          {
            nodeId: 'agent',
            value: { result: '已使用 Calculator 得到 384，并读取了批准的 HTTP fixture。' },
          },
          {
            nodeId: 'end',
            value: '已使用 Calculator 得到 384，并读取了批准的 HTTP fixture。',
          },
        ],
      });
      expect(requestCount).toBe(1);
      expect(
        await db.httpCall.findUnique({
          where: { runId_nodeId_callId: { runId, nodeId: 'agent', callId: 'agent-tool-2-0' } },
        }),
      ).toMatchObject({
        status: 'succeeded',
        method: 'GET',
        targetOrigin: 'https://fixture.agentflow.test',
      });
      expect(await db.llmCall.count({ where: { runId, status: 'succeeded' } })).toBe(3);
      expect(await db.agentStep.count({ where: { runId, logicalCallId: 'agent-tool-0-0' } })).toBe(
        1,
      );
      expect(
        await db.agentStep.findFirst({
          where: { runId, logicalCallId: 'agent-tool-2-0', attempt: 1 },
        }),
      ).toMatchObject({ status: 'waiting_approval' });
      expect(
        await db.agentStep.findFirst({
          where: { runId, logicalCallId: 'agent-tool-2-0', attempt: 2 },
        }),
      ).toMatchObject({ status: 'succeeded' });
      expect(await db.agentCheckpoint.findUnique({ where: { id: checkpoint.id } })).toMatchObject({
        status: 'consumed',
      });
      const events = await db.runEvent.findMany({ where: { runId }, orderBy: { seq: 'asc' } });
      expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
      expect(events.map(({ type }) => type)).toContain('run.waiting_approval');
      expect(events.map(({ type }) => type)).toContain('approval.approved');
      expect(events.map(({ type }) => type)).toContain('run.resumed');
      expect(streamText).toContain('event: run.waiting_approval');
      expect(streamText).toContain('event: approval.approved');
      expect(streamText).toContain('event: run.resumed');
      expect(streamText).toContain('event: run.completed');
      const detail = await api<{
        items: Array<{ nodeId: string; agentSteps: Array<{ status: string }> }>;
      }>(`${wf.root}/runs/${runId}/nodes`, { token: viewer.token });
      expect(detail.status).toBe(200);
      expect(
        detail.body.items.flatMap(({ agentSteps }) => agentSteps).map(({ status }) => status),
      ).toContain('waiting_approval');
      expect(
        detail.body.items.flatMap(({ agentSteps }) => agentSteps).map(({ status }) => status),
      ).toContain('succeeded');

      const editorRun = await submitWithMock('editor approval task');
      expect(editorRun.status).toBe(202);
      await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: editorRun.body.runId } }),
        (run) => run.status === 'waiting_approval',
      );
      const editorApproval = await db.pendingApproval.findFirstOrThrow({
        where: { runId: editorRun.body.runId },
      });
      expect(
        (
          await api(`/workspaces/${owner.workspaceId}/approvals/${editorApproval.id}/approve`, {
            method: 'POST',
            token: editor.token,
          })
        ).status,
      ).toBe(202);
      expect(await terminal(wf.root, editorRun.body.runId)).toMatchObject({ status: 'succeeded' });
      expect(requestCount).toBe(2);

      const revokedRun = await submitWithMock('revoked member approval task');
      expect(revokedRun.status).toBe(202);
      await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: revokedRun.body.runId } }),
        (run) => run.status === 'waiting_approval',
      );
      const revokedApproval = await db.pendingApproval.findFirstOrThrow({
        where: { runId: revokedRun.body.runId },
      });
      await db.workspaceMember.delete({
        where: { workspaceId_userId: { workspaceId: owner.workspaceId, userId: editor.id } },
      });
      expect(
        (
          await api(`/workspaces/${owner.workspaceId}/approvals/${revokedApproval.id}/approve`, {
            method: 'POST',
            token: editor.token,
          })
        ).status,
      ).toBe(403);
      expect(
        await db.pendingApproval.findUnique({ where: { id: revokedApproval.id } }),
      ).toMatchObject({
        status: 'pending',
      });
      expect(
        (
          await api(`/workspaces/${owner.workspaceId}/runs/${revokedRun.body.runId}/cancel`, {
            method: 'POST',
            token: owner.token,
          })
        ).status,
      ).toBe(202);
      expect(requestCount).toBe(2);

      const competingRun = await submitWithMock('competing approval decision');
      expect(competingRun.status).toBe(202);
      await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: competingRun.body.runId } }),
        (run) => run.status === 'waiting_approval',
      );
      const competingApproval = await db.pendingApproval.findFirstOrThrow({
        where: { runId: competingRun.body.runId },
      });
      const [approveDecision, rejectDecision] = await Promise.all([
        api(`/workspaces/${owner.workspaceId}/approvals/${competingApproval.id}/approve`, {
          method: 'POST',
          token: owner.token,
        }),
        api(`/workspaces/${owner.workspaceId}/approvals/${competingApproval.id}/reject`, {
          method: 'POST',
          token: owner.token,
          body: { reason: 'Concurrent decision test.' },
        }),
      ]);
      expect([approveDecision.status, rejectDecision.status].sort()).toEqual([202, 409]);
      const competingFinal = await terminal(wf.root, competingRun.body.runId);
      const persistedCompetingDecision = await db.pendingApproval.findUniqueOrThrow({
        where: { id: competingApproval.id },
      });
      expect(['approved', 'rejected']).toContain(persistedCompetingDecision.status);
      expect(competingFinal.status).toBe(
        persistedCompetingDecision.status === 'approved' ? 'succeeded' : 'failed',
      );
      expect(
        await db.runEvent.count({
          where: {
            runId: competingRun.body.runId,
            type: { in: ['run.completed', 'run.failed', 'run.canceled'] },
          },
        }),
      ).toBe(1);
      expect(requestCount).toBe(persistedCompetingDecision.status === 'approved' ? 3 : 2);

      const rejectedRun = await submitWithMock('reject this request');
      expect(rejectedRun.status).toBe(202);
      await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: rejectedRun.body.runId } }),
        (run) => run.status === 'waiting_approval',
      );
      const rejectedApproval = await db.pendingApproval.findFirstOrThrow({
        where: { runId: rejectedRun.body.runId },
      });
      const requestsBeforeReject = requestCount;
      const rejected = await api(
        `/workspaces/${owner.workspaceId}/approvals/${rejectedApproval.id}/reject`,
        { method: 'POST', token: owner.token, body: { reason: 'Not needed for this test.' } },
      );
      expect(rejected.status).toBe(202);
      expect(rejected.body).toMatchObject({ status: 'rejected' });
      expect(await terminal(wf.root, rejectedRun.body.runId)).toMatchObject({
        status: 'failed',
        error: { code: 'APPROVAL_REJECTED' },
      });
      expect(requestCount).toBe(requestsBeforeReject);

      const canceledRun = await submitWithMock('cancel this request');
      expect(canceledRun.status).toBe(202);
      await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: canceledRun.body.runId } }),
        (run) => run.status === 'waiting_approval',
      );
      const canceledApproval = await db.pendingApproval.findFirstOrThrow({
        where: { runId: canceledRun.body.runId },
      });
      const canceled = await api(
        `/workspaces/${owner.workspaceId}/runs/${canceledRun.body.runId}/cancel`,
        {
          method: 'POST',
          token: owner.token,
        },
      );
      expect(canceled.status).toBe(202);
      expect(await terminal(wf.root, canceledRun.body.runId)).toMatchObject({ status: 'canceled' });
      expect(
        (
          await api(`/workspaces/${owner.workspaceId}/approvals/${canceledApproval.id}/approve`, {
            method: 'POST',
            token: owner.token,
          })
        ).status,
      ).toBe(409);
      expect(
        await db.pendingApproval.findUnique({ where: { id: canceledApproval.id } }),
      ).toMatchObject({
        status: 'canceled',
      });
      const requestsBeforeExpiry = requestCount;

      await stop(worker);
      worker = launch(
        prefix,
        { ...workerEnvironment, APPROVAL_TTL_MS: '1000' },
        'dist-integration/tests/fixtures/http-worker-entry.js',
      );
      const expiredRun = await submitWithMock('expire this request');
      expect(expiredRun.status).toBe(202);
      await eventually(
        () => db.workflowRun.findUniqueOrThrow({ where: { id: expiredRun.body.runId } }),
        (run) => run.status === 'waiting_approval',
      );
      const expiredApproval = await db.pendingApproval.findFirstOrThrow({
        where: { runId: expiredRun.body.runId },
      });
      expect(await terminal(wf.root, expiredRun.body.runId, 12_000)).toMatchObject({
        status: 'failed',
        error: { code: 'APPROVAL_EXPIRED' },
      });
      expect(
        await db.pendingApproval.findUnique({ where: { id: expiredApproval.id } }),
      ).toMatchObject({ status: 'expired' });
      expect(
        (
          await api(`/workspaces/${owner.workspaceId}/approvals/${expiredApproval.id}/approve`, {
            method: 'POST',
            token: owner.token,
          })
        ).status,
      ).toBe(409);
      expect(requestCount).toBe(requestsBeforeExpiry);
      expect(
        await db.runEvent.findMany({
          where: { runId: expiredRun.body.runId },
          select: { type: true },
        }),
      ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'approval.expired' })]));
    } finally {
      await stop(worker);
      fixture.closeAllConnections();
      await new Promise<void>((done) => fixture.close(() => done()));
    }
  }, 45_000);
});

describe('4D Agent conversations on the real API, PostgreSQL, Redis and Worker', () => {
  it('persists a conversation, runs the Agent, and restores its answer and trace with workspace isolation', async () => {
    const wf = await workflow();
    const definition = createEmptyWorkflowDefinition(wf.id);
    definition.inputs = {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    };
    definition.nodes = [
      { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'agent',
        type: 'core.agent',
        definitionVersion: 1,
        config: {
          name: 'Conversation Agent',
          modelProfileId: 'default',
          instructions: 'Use Calculator when needed and return a concise answer.',
          prompt: '{{start.output.message}}',
          toolIds: ['calculator'],
          temperature: 0.7,
          maxTokens: 256,
          maxSteps: 6,
          maxToolCalls: 3,
          timeoutMs: 20_000,
          tokenBudget: 1_024,
        },
      },
      {
        id: 'end',
        type: 'core.end',
        definitionVersion: 1,
        config: { name: 'End', resultTemplate: '{{agent.output.result}}' },
      },
    ];
    definition.edges = [
      {
        id: 'start-agent',
        source: 'start',
        sourcePort: 'output',
        target: 'agent',
        targetPort: 'input',
      },
      {
        id: 'agent-end',
        source: 'agent',
        sourcePort: 'output',
        target: 'end',
        targetPort: 'input',
      },
    ];
    await saveDraft(wf, definition);

    const previousProvider = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = 'mock';
    let created: { status: number; body: { id: string } };
    try {
      created = await api<{ id: string }>(`${wf.root}/agent/conversations`, {
        token: owner.token,
        method: 'POST',
        body: { workflowId: wf.id },
      });
    } finally {
      if (previousProvider === undefined) delete process.env.LLM_PROVIDER;
      else process.env.LLM_PROVIDER = previousProvider;
    }
    expect(created.status).toBe(201);
    const conversationId = created.body.id;
    const conversationPath = `${wf.root}/agent/conversations/${conversationId}`;
    expect((await api(`${conversationPath}/messages`)).status).toBe(401);
    const viewerCanRead = await api<{ items: unknown[] }>(`${conversationPath}/messages`, {
      token: viewer.token,
    });
    expect(viewerCanRead.status).toBe(200);
    expect(viewerCanRead.body.items).toEqual([]);
    expect(
      (
        await api(`${conversationPath}/messages`, {
          token: viewer.token,
          method: 'POST',
          body: { clientMessageId: randomUUID(), content: 'must not send' },
        })
      ).status,
    ).toBe(403);
    const outsider = await account();
    expect((await api(`${conversationPath}/messages`, { token: outsider.token })).status).toBe(403);
    expect(
      (
        await api(
          `/workspaces/${outsider.workspaceId}/agent/conversations/${conversationId}/messages`,
          {
            token: outsider.token,
          },
        )
      ).status,
    ).toBe(404);

    const clientMessageId = randomUUID();
    const sendPath = `${conversationPath}/messages`;
    const message = 'Calculate 128 + 256 and explain the result.';
    const providerBeforeSend = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = 'mock';
    const first = await api<{
      run: { runId: string; status: string; workflowId: string };
      messages: { items: Array<{ role: string; runId: string | null }> };
    }>(sendPath, {
      token: owner.token,
      method: 'POST',
      body: { clientMessageId, content: message },
    });
    if (providerBeforeSend === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = providerBeforeSend;
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.run.status).toBe('queued');
    const runId = first.body.run.runId;
    expect(first.body.messages.items).toHaveLength(2);
    expect(first.body.messages.items.every((item) => item.runId === runId)).toBe(true);

    const duplicate = await api<{ run: { runId: string } }>(sendPath, {
      token: owner.token,
      method: 'POST',
      body: { clientMessageId, content: message },
    });
    expect(duplicate.status).toBe(201);
    expect(duplicate.body.run.runId).toBe(runId);
    expect(await db.agentMessage.count({ where: { conversationId } })).toBe(2);
    expect(
      (
        await api(sendPath, {
          token: owner.token,
          method: 'POST',
          body: { clientMessageId, content: 'different content' },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await api(sendPath, {
          token: owner.token,
          method: 'POST',
          body: { clientMessageId: randomUUID(), content: 'concurrent second message' },
        })
      ).status,
    ).toBe(409);

    const worker = launch(prefix, {
      NODE_ENV: 'test',
      LLM_PROVIDER: 'mock',
      LLM_PROFILE_ID: 'default',
      LLM_DEFAULT_MODEL: 'mock-model',
      LLM_MOCK_AGENT_SCENARIO: 'calculator-128-256',
    });
    try {
      const finished = await terminal(wf.root, runId, 25_000);
      expect(finished.status).toBe('succeeded');
      const finalMessages = await eventually(
        () => db.agentMessage.findMany({ where: { conversationId }, orderBy: { sequence: 'asc' } }),
        (rows) => rows.length === 2 && rows[1]?.status === 'succeeded' && Boolean(rows[1]?.content),
      );
      expect(finalMessages).toMatchObject([
        { role: 'user', content: message, workflowRunId: runId },
        {
          role: 'assistant',
          status: 'succeeded',
          workflowRunId: runId,
          content: '128 + 256 = 384。',
        },
      ]);
      expect(
        await db.agentStep.count({ where: { runId, kind: 'tool', toolName: 'calculator' } }),
      ).toBe(1);
      expect(
        await db.agentStep.count({ where: { runId, kind: 'model', status: 'succeeded' } }),
      ).toBe(2);
      const events = await db.runEvent.findMany({
        where: { runId },
        orderBy: { seq: 'asc' },
        select: { seq: true },
      });
      expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => index + 1));
      const restored = await api<{
        items: Array<{ role: string; content: string | null; status: string }>;
      }>(`${conversationPath}/messages`, { token: owner.token });
      expect(restored.status).toBe(200);
      expect(restored.body.items[1]).toMatchObject({
        role: 'assistant',
        content: '128 + 256 = 384。',
        status: 'succeeded',
      });
      const listed = await api<{ items: Array<{ id: string }> }>(`${wf.root}/agent/conversations`, {
        token: viewer.token,
      });
      expect(listed.status).toBe(200);
      expect(listed.body.items).toContainEqual(expect.objectContaining({ id: conversationId }));

      const secondConversation = await api<{ id: string }>(`${wf.root}/agent/conversations`, {
        token: owner.token,
        method: 'POST',
        body: { workflowId: wf.id },
      });
      expect(secondConversation.status).toBe(201);
      const providerBeforeSecondSend = process.env.LLM_PROVIDER;
      process.env.LLM_PROVIDER = 'mock';
      const secondSend = await api<{ run: { runId: string } }>(
        `${wf.root}/agent/conversations/${secondConversation.body.id}/messages`,
        {
          token: owner.token,
          method: 'POST',
          body: { clientMessageId, content: message },
        },
      );
      if (providerBeforeSecondSend === undefined) delete process.env.LLM_PROVIDER;
      else process.env.LLM_PROVIDER = providerBeforeSecondSend;
      expect(secondSend.status).toBe(201);
      expect(secondSend.body.run.runId).not.toBe(runId);
      expect((await terminal(wf.root, secondSend.body.run.runId, 25_000)).status).toBe('succeeded');
    } finally {
      await stop(worker);
    }
  }, 45_000);
});

describe('5C RAG Knowledge Retrieval on the real API, PostgreSQL/pgvector, Redis and Worker', () => {
  it('runs Start -> Knowledge Retrieval -> LLM -> End with grounded citations and blocks cross-workspace datasets', async () => {
    const provider = new MockEmbeddingProvider();
    const datasetRes = await api<{ id: string }>(`/workspaces/${owner.workspaceId}/datasets`, {
      token: owner.token,
      method: 'POST',
      body: { name: `5C RAG Dataset ${randomUUID().slice(0, 8)}` },
    });
    expect(datasetRes.status).toBe(201);
    const datasetId = datasetRes.body.id;

    const pdfText = 'AgentFlow 5C运维手册：pgvector 余弦检索与真实页码定位已验证。';
    const txtText = '无页码纪要：不得虚构页码，仅展示分块与字符偏移。';
    const [pdfVector, txtVector] = await provider.embed([pdfText, txtText]);
    const now = new Date();

    const pdfDocId = randomUUID();
    const pdfVersionId = randomUUID();
    const pdfChunkId = randomUUID();
    const txtDocId = randomUUID();
    const txtVersionId = randomUUID();
    const txtChunkId = randomUUID();

    await db.$transaction(async (tx) => {
      await tx.document.createMany({
        data: [
          {
            id: pdfDocId,
            workspaceId: owner.workspaceId,
            datasetId,
            name: '5C-运维手册.pdf',
            mimeType: 'application/pdf',
            sizeBytes: BigInt(1024),
            checksum: createHash('sha256').update(pdfText).digest('hex'),
            externalKey: randomUUID(),
            status: 'completed',
          },
          {
            id: txtDocId,
            workspaceId: owner.workspaceId,
            datasetId,
            name: '5C-无页码纪要.txt',
            mimeType: 'text/plain',
            sizeBytes: BigInt(256),
            checksum: createHash('sha256').update(txtText).digest('hex'),
            externalKey: randomUUID(),
            status: 'completed',
          },
        ],
      });
      await tx.documentIndexVersion.createMany({
        data: [
          {
            id: pdfVersionId,
            workspaceId: owner.workspaceId,
            datasetId,
            documentId: pdfDocId,
            version: 1,
            status: 'completed',
            sourceChecksum: createHash('sha256').update(pdfText).digest('hex'),
            provider: provider.provider,
            model: provider.model,
            dimension: provider.dimension,
            embeddingVersion: provider.embeddingVersion,
            chunkSize: 1200,
            chunkOverlap: 150,
            chunkCount: 1,
            extractedCharacters: [...pdfText].length,
            pageCount: 2,
            finishedAt: now,
          },
          {
            id: txtVersionId,
            workspaceId: owner.workspaceId,
            datasetId,
            documentId: txtDocId,
            version: 1,
            status: 'completed',
            sourceChecksum: createHash('sha256').update(txtText).digest('hex'),
            provider: provider.provider,
            model: provider.model,
            dimension: provider.dimension,
            embeddingVersion: provider.embeddingVersion,
            chunkSize: 1200,
            chunkOverlap: 150,
            chunkCount: 1,
            extractedCharacters: [...txtText].length,
            pageCount: null,
            finishedAt: now,
          },
        ],
      });
      await tx.$executeRaw`
        INSERT INTO "DocumentChunk" (
          "id", "workspaceId", "datasetId", "documentId", "indexVersionId",
          "chunkIndex", "text", "charCount", "pageNumber", "sourceStart",
          "sourceEnd", "contentHash", "embedding", "createdAt"
        ) VALUES (
          ${pdfChunkId}::uuid, ${owner.workspaceId}::uuid, ${datasetId}::uuid,
          ${pdfDocId}::uuid, ${pdfVersionId}::uuid, 0, ${pdfText},
          ${[...pdfText].length}, 2, 0, ${pdfText.length},
          ${createHash('sha256').update(pdfText).digest('hex')},
          ${serializeVector(pdfVector!)}::vector(384), ${now}
        ), (
          ${txtChunkId}::uuid, ${owner.workspaceId}::uuid, ${datasetId}::uuid,
          ${txtDocId}::uuid, ${txtVersionId}::uuid, 0, ${txtText},
          ${[...txtText].length}, NULL, 0, ${txtText.length},
          ${createHash('sha256').update(txtText).digest('hex')},
          ${serializeVector(txtVector!)}::vector(384), ${now}
        )
      `;
    });

    const buildRagDefinition = (
      workflowId: string,
      targetDatasetId: string,
    ): WorkflowDefinition => {
      const definition = createEmptyWorkflowDefinition(workflowId);
      definition.inputs = {
        type: 'object',
        properties: { question: { type: 'string' } },
        required: ['question'],
        additionalProperties: false,
      };
      definition.nodes = [
        { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
        {
          id: 'knowledge',
          type: 'core.knowledge_retrieval',
          definitionVersion: 1,
          config: {
            name: 'Knowledge Retrieval',
            knowledgeBaseId: targetDatasetId,
            query: '{{start.output.question}}',
            topK: 5,
            minScore: 0,
          },
        },
        {
          id: 'llm',
          type: 'core.llm',
          definitionVersion: 1,
          config: {
            name: 'RAG Answer LLM',
            modelProfileId: 'default',
            prompt: '问题：{{start.output.question}}\n{{knowledge.output.context}}',
            temperature: 0.2,
            maxTokens: 256,
          },
        },
        {
          id: 'end',
          type: 'core.end',
          definitionVersion: 1,
          config: { name: 'End', resultTemplate: '{{llm.output.text}}' },
        },
      ];
      definition.edges = [
        {
          id: 'e1',
          source: 'start',
          sourcePort: 'output',
          target: 'knowledge',
          targetPort: 'input',
        },
        {
          id: 'e2',
          source: 'knowledge',
          sourcePort: 'output',
          target: 'llm',
          targetPort: 'input',
        },
        { id: 'e3', source: 'llm', sourcePort: 'output', target: 'end', targetPort: 'input' },
      ];
      return definition;
    };

    const wf = await workflow();
    await saveDraft(wf, buildRagDefinition(wf.id, datasetId));

    const prevProvider = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = 'mock';
    const submitted = await api<{ runId: string }>(wf.runs, {
      token: owner.token,
      method: 'POST',
      key: randomUUID(),
      body: { input: { question: 'pgvector 余弦检索 真实页码定位' } },
    });
    if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = prevProvider;
    expect(submitted.status).toBe(202);

    const worker = launch(prefix, {
      LLM_PROVIDER: 'mock',
      LLM_PROFILE_ID: 'default',
      LLM_DEFAULT_MODEL: 'mock-model',
      DOCUMENT_EMBEDDING_PROVIDER: 'mock',
    });
    try {
      const finished = await terminal(wf.root, submitted.body.runId, 25_000);
      expect(finished.status).toBe('succeeded');
      expect(JSON.stringify(finished.result)).toContain('AgentFlow 5C运维手册');

      const nodePage = await api<{
        items: Array<{
          nodeId: string;
          output: { ports?: { output?: { citations?: Array<Record<string, unknown>> } } };
        }>;
      }>(`${wf.root}/runs/${submitted.body.runId}/nodes?nodeId=knowledge&pageSize=1`, {
        token: owner.token,
      });
      expect(nodePage.status).toBe(200);
      const citations = nodePage.body.items[0]?.output?.ports?.output?.citations ?? [];
      expect(citations).toHaveLength(2);
      const pdfCitation = citations.find((item) => item.chunkId === pdfChunkId);
      const txtCitation = citations.find((item) => item.chunkId === txtChunkId);
      expect(pdfCitation).toMatchObject({
        datasetId,
        documentId: pdfDocId,
        documentName: '5C-运维手册.pdf',
        page: 2,
      });
      expect(txtCitation).toMatchObject({
        datasetId,
        documentId: txtDocId,
        documentName: '5C-无页码纪要.txt',
      });
      expect('page' in txtCitation!).toBe(false);
    } finally {
      await stop(worker);
    }

    // Cross-workspace unauthorized dataset retrieval must be rejected with 403.
    const outsider = await account();
    const outsiderApp = await api<{ id: string }>(
      `/workspaces/${outsider.workspaceId}/applications`,
      {
        token: outsider.token,
        method: 'POST',
        body: { name: 'Outsider App' },
      },
    );
    expect(outsiderApp.status).toBe(201);
    const outsiderWf = await api<{ id: string }>(
      `/workspaces/${outsider.workspaceId}/applications/${outsiderApp.body.id}/workflows`,
      { token: outsider.token, method: 'POST', body: { name: 'Cross-tenant RAG' } },
    );
    expect(outsiderWf.status).toBe(201);
    const outsiderDraft = await api<{ revision: number }>(
      `/workspaces/${outsider.workspaceId}/workflows/${outsiderWf.body.id}/draft`,
      {
        token: outsider.token,
        method: 'PUT',
        body: {
          expectedRevision: 1,
          definition: buildRagDefinition(outsiderWf.body.id, datasetId),
          layout: createEmptyWorkflowLayout(),
        },
      },
    );
    expect(outsiderDraft.status).toBe(200);

    const prevProvider2 = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = 'mock';
    const forbidden = await api<{ code: string }>(
      `/workspaces/${outsider.workspaceId}/workflows/${outsiderWf.body.id}/runs`,
      {
        token: outsider.token,
        method: 'POST',
        key: randomUUID(),
        body: { input: { question: '偷看别人知识库' } },
      },
    );
    if (prevProvider2 === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = prevProvider2;
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('KNOWLEDGE_DATASET_FORBIDDEN');
  }, 45_000);
});

describe('6A immutable workflow versions, structural diff, rollback and schema migration', () => {
  it('publishes immutable snapshots, diffs versions, keeps published runs isolated from draft edits, and rolls back without losing history', async () => {
    const wf = await workflow();

    // Empty default draft has no Start/End -> publish validation must fail with 422.
    const invalidPublish = await api<{ code: string }>(`${wf.root}/workflows/${wf.id}/publish`, {
      token: owner.token,
      method: 'POST',
      body: { expectedRevision: 1 },
    });
    expect(invalidPublish.status).toBe(422);

    // Save v1 graph and publish as immutable v1.
    await saveDraft(wf, graph(wf.id, 'v1 {{start.output.message}}'), 1);
    const publishedV1 = await api<{
      id: string;
      versionNumber: number;
      definitionHash: string;
      schemaVersion: string;
    }>(`${wf.root}/workflows/${wf.id}/publish`, {
      token: owner.token,
      method: 'POST',
      body: { expectedRevision: 2 },
    });
    expect(publishedV1.status).toBe(201);
    expect(publishedV1.body).toMatchObject({ versionNumber: 1, schemaVersion: '1.0' });

    // Viewer cannot publish or rollback.
    const viewerPublish = await api(`${wf.root}/workflows/${wf.id}/publish`, {
      token: viewer.token,
      method: 'POST',
      body: { expectedRevision: 2 },
    });
    expect(viewerPublish.status).toBe(403);

    // Edit draft to v2 and publish as v2.
    await saveDraft(wf, graph(wf.id, 'v2 {{start.output.message}}'), 2);
    const publishedV2 = await api<{
      id: string;
      versionNumber: number;
      definitionHash: string;
    }>(`${wf.root}/workflows/${wf.id}/publish`, {
      token: owner.token,
      method: 'POST',
      body: { expectedRevision: 3 },
    });
    expect(publishedV2.status).toBe(201);
    expect(publishedV2.body.versionNumber).toBe(2);
    expect(publishedV2.body.definitionHash).not.toBe(publishedV1.body.definitionHash);

    // Structural diff v1 -> v2 must report template config change.
    const diffRes = await api<{
      diff: {
        hasChanges: boolean;
        summary: { nodesModified: number };
        nodes: { modified: Array<{ nodeId: string; configChanges: Array<{ key: string }> }> };
      };
    }>(
      `${wf.root}/workflows/${wf.id}/versions/diff?from=${publishedV1.body.id}&to=${publishedV2.body.id}`,
      { token: viewer.token },
    );
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.diff.hasChanges).toBe(true);
    expect(diffRes.body.diff.summary.nodesModified).toBe(1);
    expect(diffRes.body.diff.nodes.modified[0]).toMatchObject({
      nodeId: 'template',
      configChanges: [expect.objectContaining({ key: 'template' })],
    });

    // Run bound to immutable v1 while concurrently modifying draft to v3 content.
    const v1Run = await api<{ runId: string; workflowVersionId: string | null }>(wf.runs, {
      token: owner.token,
      method: 'POST',
      key: randomUUID(),
      body: {
        input: { message: 'world' },
        workflowVersionId: publishedV1.body.id,
      },
    });
    expect(v1Run.status).toBe(202);
    expect(v1Run.body.workflowVersionId).toBe(publishedV1.body.id);

    // Mutate draft immediately before Worker finishes.
    await saveDraft(wf, graph(wf.id, 'draft-mutated {{start.output.message}}'), 3);

    const worker = launch();
    try {
      const finished = await terminal(wf.root, v1Run.body.runId, 25_000);
      expect(finished).toMatchObject({
        status: 'succeeded',
        result: [
          { nodeId: 'end-a', value: 'v1 world' },
          { nodeId: 'end-b', value: 'also reached' },
        ],
      });
    } finally {
      await stop(worker);
    }

    // Rollback to v1 with mode=publish creates new version v3 without altering v1 or v2.
    const rollbackRes = await api<{
      mode: string;
      targetVersionNumber: number;
      draft: { revision: number };
      publishedVersion: { id: string; versionNumber: number; definitionHash: string } | null;
    }>(`${wf.root}/workflows/${wf.id}/versions/${publishedV1.body.id}/rollback`, {
      token: owner.token,
      method: 'POST',
      body: { expectedRevision: 4, mode: 'publish' },
    });
    expect(rollbackRes.status).toBe(201);
    expect(rollbackRes.body.targetVersionNumber).toBe(1);
    expect(rollbackRes.body.draft.revision).toBe(5);
    expect(rollbackRes.body.publishedVersion).toMatchObject({
      versionNumber: 3,
      definitionHash: publishedV1.body.definitionHash,
    });

    const versionsList = await api<{
      items: Array<{ versionNumber: number; definitionHash: string }>;
      total: number;
    }>(`${wf.root}/workflows/${wf.id}/versions`, { token: viewer.token });
    expect(versionsList.status).toBe(200);
    expect(versionsList.body.total).toBe(3);
    expect(versionsList.body.items.map((item) => item.versionNumber)).toEqual([3, 2, 1]);

    // Unsupported legacy schema version returns explicit SCHEMA_VERSION_UNSUPPORTED.
    const unsupportedSchema = await api<{ code: string }>(wf.draft, {
      token: owner.token,
      method: 'PUT',
      body: {
        expectedRevision: 5,
        definition: { ...graph(wf.id), schemaVersion: '0.5' },
        layout: createEmptyWorkflowLayout(),
      },
    });
    expect(unsupportedSchema.status).toBe(422);
    expect(unsupportedSchema.body.code).toBe('SCHEMA_VERSION_UNSUPPORTED');

    // Supported legacy 0.9 schema migrates cleanly to 1.0 on saveDraft.
    const legacy09 = graph(wf.id, 'migrated {{start.output.message}}');
    const migratedDraft = await api<{ revision: number; schemaVersion: string }>(wf.draft, {
      token: owner.token,
      method: 'PUT',
      body: {
        expectedRevision: 5,
        definition: {
          schemaVersion: '0.9',
          workflowId: wf.id,
          inputs: legacy09.inputs,
          nodes: legacy09.nodes.map((node) => ({
            id: node.id,
            type: node.type,
            config: node.config,
          })),
          edges: legacy09.edges,
        },
        layout: createEmptyWorkflowLayout(),
      },
    });
    expect(migratedDraft.status).toBe(200);
    expect(migratedDraft.body).toMatchObject({ revision: 6, schemaVersion: '1.0' });
  }, 45_000);
});

describe('6C analytics overview, cost uncalculability, workspace/time filtering and redacted error logs', () => {
  it('matches real database counts, flags unpriced mock costs, isolates workspaces, and redacts sensitive error logs', async () => {
    const isolatedOwner = await account();
    const outsider = await account();
    const appRes = await api<{ id: string }>(
      `/workspaces/${isolatedOwner.workspaceId}/applications`,
      {
        token: isolatedOwner.token,
        method: 'POST',
        body: { name: `6C Analytics App ${randomUUID().slice(0, 8)}` },
      },
    );
    expect(appRes.status).toBe(201);

    const wfRes = await api<{ id: string }>(
      `/workspaces/${isolatedOwner.workspaceId}/applications/${appRes.body.id}/workflows`,
      {
        token: isolatedOwner.token,
        method: 'POST',
        body: {
          name: `6C Analytics Workflow ${randomUUID().slice(0, 8)}`,
        },
      },
    );
    expect(wfRes.status).toBe(201);
    const wfId = wfRes.body.id;

    // 1. Empty workspace must report state=no_data without fabricating metrics.
    const emptyOverview = await api<{
      state: string;
      summary: { totalRuns: number; successRate: number | null };
      usage: { costStatus: string; estimatedCostUsd: number | null };
    }>(`/workspaces/${isolatedOwner.workspaceId}/analytics/overview?range=7d`, {
      token: isolatedOwner.token,
    });
    expect(emptyOverview.status).toBe(200);
    expect(emptyOverview.body).toMatchObject({
      state: 'no_data',
      summary: { totalRuns: 0, successRate: null },
      usage: { costStatus: 'no_usage', estimatedCostUsd: null },
    });

    // 2. Outsider from another workspace must receive 403.
    const crossWorkspace = await api(
      `/workspaces/${isolatedOwner.workspaceId}/analytics/overview?range=7d`,
      { token: outsider.token },
    );
    expect(crossWorkspace.status).toBe(403);

    // 3. Run one real succeeded LLM workflow (mock-model) + one real failed run + one queued run.
    const llmDef = modelGraph(wfId, true);

    const saved = await api<{ revision: number }>(
      `/workspaces/${isolatedOwner.workspaceId}/workflows/${wfId}/draft`,
      {
        token: isolatedOwner.token,
        method: 'PUT',
        body: {
          expectedRevision: 1,
          definition: llmDef,
          layout: createEmptyWorkflowLayout(),
        },
      },
    );
    expect(saved.status).toBe(200);

    const prevProvider = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = 'mock';
    const succeededRun = await api<{ runId: string }>(
      `/workspaces/${isolatedOwner.workspaceId}/workflows/${wfId}/runs`,
      {
        token: isolatedOwner.token,
        method: 'POST',
        key: randomUUID(),
        body: { input: { message: 'hello analytics' } },
      },
    );
    if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = prevProvider;
    expect(succeededRun.status).toBe(202);

    const worker = launch(undefined, {
      LLM_PROVIDER: 'mock',
      LLM_PROFILE_ID: 'default',
      LLM_DEFAULT_MODEL: 'mock-model',
    });
    try {
      const done = await eventually(
        () =>
          api<{ status: string }>(
            `/workspaces/${isolatedOwner.workspaceId}/runs/${succeededRun.body.runId}`,
            { token: isolatedOwner.token },
          ),
        (res) => res.status === 200 && res.body.status === 'succeeded',
        20_000,
      );
      expect(done.body.status).toBe('succeeded');
    } finally {
      await stop(worker);
    }

    // Create a failed run with a failed NodeRun whose message contains sensitive prompt/secret data
    // plus an in-flight queued run to verify dataFreshness=delayed and redaction.
    const failedRunId = randomUUID();
    const queuedRunId = randomUUID();
    const now = new Date();
    const failedStart = new Date(now.getTime() - 1200);
    await db.workflowRun.create({
      data: {
        id: failedRunId,
        workspaceId: isolatedOwner.workspaceId,
        workflowId: wfId,
        createdById: isolatedOwner.id,
        status: 'failed',
        snapshotSchemaVersion: '1.0',
        snapshotRevision: 2,
        snapshotHash: createHash('sha256').update('failed-snapshot').digest('hex'),
        definitionSnapshot: JSON.parse(JSON.stringify(llmDef)),
        input: { secretPrompt: 'SUPER_SECRET_USER_PROMPT_999' },
        errorCode: 'LLM_TIMEOUT',
        safeErrorMessage:
          'Upstream failure prompt="SUPER_SECRET_USER_PROMPT_999" apiKey=sk-live1234567890abcd',
        idempotencyKey: `6c-fail-${randomUUID()}`,
        startedAt: failedStart,
        finishedAt: now,
      },
    });
    await db.nodeRun.create({
      data: {
        runId: failedRunId,
        nodeId: 'llm',
        nodeType: 'core.llm',
        attempt: 1,
        status: 'failed',
        input: { prompt: 'SUPER_SECRET_USER_PROMPT_999' },
        errorCode: 'LLM_TIMEOUT',
        safeErrorMessage:
          'Model timeout prompt="SUPER_SECRET_USER_PROMPT_999" user=victim@example.test',
        startedAt: failedStart,
        finishedAt: now,
        durationMs: 1200,
      },
    });
    await db.workflowRun.create({
      data: {
        id: queuedRunId,
        workspaceId: isolatedOwner.workspaceId,
        workflowId: wfId,
        createdById: isolatedOwner.id,
        status: 'queued',
        snapshotSchemaVersion: '1.0',
        snapshotRevision: 2,
        snapshotHash: createHash('sha256').update('queued-snapshot').digest('hex'),
        definitionSnapshot: JSON.parse(JSON.stringify(llmDef)),
        input: { message: 'still queued' },
        idempotencyKey: `6c-queued-${randomUUID()}`,
      },
    });

    // 4. Verify overview matches direct database queries and shows delayed + uncalculable cost.
    const overviewRes = await api<{
      state: string;
      dataFreshness: string;
      inFlightRuns: number;
      summary: {
        totalRuns: number;
        terminalRuns: number;
        succeededRuns: number;
        failedRuns: number;
        canceledRuns: number;
        successRate: number | null;
      };
      usage: {
        totalTokens: number;
        llmCallCount: number;
        costStatus: string;
        estimatedCostUsd: number | null;
        unpricedModels: string[];
      };
      errorBreakdown: Array<{ errorCode: string; count: number }>;
      nodeHotspots: Array<{ nodeType: string; executions: number; failedCount: number }>;
      durationBuckets: Array<{ count: number }>;
    }>(`/workspaces/${isolatedOwner.workspaceId}/analytics/overview?range=7d&workflowId=${wfId}`, {
      token: isolatedOwner.token,
    });
    expect(overviewRes.status).toBe(200);

    const dbTotalRuns = await db.workflowRun.count({
      where: { workspaceId: isolatedOwner.workspaceId, workflowId: wfId },
    });
    const dbSucceeded = await db.workflowRun.count({
      where: { workspaceId: isolatedOwner.workspaceId, workflowId: wfId, status: 'succeeded' },
    });
    const dbFailed = await db.workflowRun.count({
      where: { workspaceId: isolatedOwner.workspaceId, workflowId: wfId, status: 'failed' },
    });

    expect(overviewRes.body.state).toBe('ready');
    expect(overviewRes.body.dataFreshness).toBe('delayed');
    expect(overviewRes.body.inFlightRuns).toBe(1);
    expect(overviewRes.body.summary).toMatchObject({
      totalRuns: dbTotalRuns,
      terminalRuns: dbSucceeded + dbFailed,
      succeededRuns: dbSucceeded,
      failedRuns: dbFailed,
      canceledRuns: 0,
      successRate: 0.5,
    });
    expect(overviewRes.body.usage.llmCallCount).toBe(1);
    expect(overviewRes.body.usage.totalTokens).toBeGreaterThan(0);
    expect(overviewRes.body.usage.costStatus).toBe('uncalculable');
    expect(overviewRes.body.usage.estimatedCostUsd).toBeNull();
    expect(overviewRes.body.usage.unpricedModels).toContain('mock/mock-model');
    expect(overviewRes.body.errorBreakdown).toEqual([
      expect.objectContaining({ errorCode: 'LLM_TIMEOUT', count: 1 }),
    ]);
    expect(overviewRes.body.nodeHotspots.find((n) => n.nodeType === 'core.llm')).toMatchObject({
      executions: 2,
      failedCount: 1,
    });
    expect(overviewRes.body.durationBuckets.reduce((s, b) => s + b.count, 0)).toBe(2);

    // 5. Verify custom past time range returns no_data.
    const pastWindow = await api<{ state: string; summary: { totalRuns: number } }>(
      `/workspaces/${isolatedOwner.workspaceId}/analytics/overview?range=custom&from=2020-01-01T00:00:00.000Z&to=2020-01-02T00:00:00.000Z`,
      { token: isolatedOwner.token },
    );
    expect(pastWindow.status).toBe(200);
    expect(pastWindow.body).toMatchObject({ state: 'no_data', summary: { totalRuns: 0 } });

    // 6. Verify error-logs locate by traceId and never leak prompt or sensitive credentials.
    const expectedTraceId = `tr_${failedRunId.replace(/-/g, '').toLowerCase()}`;
    const logsRes = await api<{
      total: number;
      items: Array<{
        traceId: string;
        runId: string;
        nodeId: string | null;
        nodeType: string | null;
        errorCode: string;
        safeMessage: string;
      }>;
    }>(
      `/workspaces/${isolatedOwner.workspaceId}/analytics/error-logs?range=7d&traceQuery=${expectedTraceId}`,
      { token: isolatedOwner.token },
    );
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.total).toBe(1);
    expect(logsRes.body.items[0]).toMatchObject({
      traceId: expectedTraceId,
      runId: failedRunId,
      nodeId: 'llm',
      nodeType: 'core.llm',
      errorCode: 'LLM_TIMEOUT',
    });
    const rawLogsJson = JSON.stringify(logsRes.body);
    expect(rawLogsJson).not.toContain('SUPER_SECRET_USER_PROMPT_999');
    expect(rawLogsJson).not.toContain('victim@example.test');
    expect(rawLogsJson).not.toContain('sk-live1234567890abcd');
  }, 45_000);
});

describe('6B published WebApps, default-private access control, one-time API tokens, rate limiting and workspace isolation', () => {
  it('publishes default-private WebApp, enforces one-time tokens, executes pinned version, rate-limits, and isolates workspaces', async () => {
    const wf = await workflow();
    const outsider = await account();

    await saveDraft(wf, graph(wf.id, 'webapp-v1 {{start.output.message}}'), 1);
    const v1Res = await api<{ id: string; versionNumber: number }>(
      `${wf.root}/workflows/${wf.id}/publish`,
      { token: owner.token, method: 'POST', body: { expectedRevision: 2 } },
    );
    expect(v1Res.status).toBe(201);

    // 1. Create PublishedApp without specifying accessMode -> must default to private.
    const slug = `webapp-${randomUUID().slice(0, 8)}`;
    const upsertRes = await api<{
      slug: string;
      accessMode: string;
      versionNumber: number;
      available: boolean;
    }>(`${wf.root}/workflows/${wf.id}/published-app`, {
      token: owner.token,
      method: 'PUT',
      body: {
        workflowVersionId: v1Res.body.id,
        name: '6B 独立测试应用',
        icon: '🤖',
        slug,
        rateLimitPerMinute: 2,
        maxInputBytes: 1024,
      },
    });
    expect(upsertRes.status).toBe(200);
    expect(upsertRes.body).toMatchObject({
      slug,
      accessMode: 'private',
      versionNumber: 1,
      available: true,
    });

    // 2. Anonymous & cross-workspace requests to private app must be rejected.
    const anonDesc = await api<{
      authorized: boolean;
      requiresAuth: boolean;
      inputConfig: unknown[];
    }>(`/published-apps/${slug}`);
    expect(anonDesc.status).toBe(200);
    expect(anonDesc.body).toMatchObject({
      authorized: false,
      requiresAuth: true,
      inputConfig: [],
    });

    const anonInvoke = await api<{ code: string }>(`/published-apps/${slug}/runs`, {
      method: 'POST',
      body: { input: { message: 'world' } },
    });
    expect(anonInvoke.status).toBe(401);
    expect(anonInvoke.body.code).toBe('PUBLISHED_APP_UNAUTHORIZED');

    const outsiderInvoke = await api<{ code: string }>(`/published-apps/${slug}/runs`, {
      token: outsider.token,
      method: 'POST',
      body: { input: { message: 'world' } },
    });
    expect(outsiderInvoke.status).toBe(403);
    expect(outsiderInvoke.body.code).toBe('PUBLISHED_APP_FORBIDDEN');

    // 3. Create API token -> plainToken returned once, never exposed in subsequent GET config.
    const tokenRes = await api<{
      token: { id: string; tokenPrefix: string };
      plainToken: string;
    }>(`${wf.root}/workflows/${wf.id}/published-app/tokens`, {
      token: owner.token,
      method: 'POST',
      body: { name: 'CI 集成密钥' },
    });
    expect(tokenRes.status).toBe(201);
    expect(tokenRes.body.plainToken).toMatch(/^af_app_[0-9a-f]{48}$/);

    const configAfterToken = await api<Record<string, unknown>>(
      `${wf.root}/workflows/${wf.id}/published-app`,
      { token: owner.token },
    );
    expect(configAfterToken.status).toBe(200);
    expect(JSON.stringify(configAfterToken.body)).not.toContain(tokenRes.body.plainToken);

    // 4. Invoke via non-browser API token (no Origin header) -> executes pinned v1 via real Worker.
    const apiTokenCall = await fetch(`${base}/api/published-apps/${slug}/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenRes.body.plainToken}`,
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({ input: { message: 'world' } }),
    });
    expect(apiTokenCall.status).toBe(202);
    const createdRun = (await apiTokenCall.json()) as {
      runId: string;
      traceId: string;
      versionNumber: number;
    };
    expect(createdRun.versionNumber).toBe(1);

    const worker = launch();
    try {
      const done = await eventually(
        async () => {
          const res = await fetch(`${base}/api/published-apps/${slug}/runs/${createdRun.runId}`, {
            headers: { 'X-Api-Key': tokenRes.body.plainToken },
          });
          return {
            status: res.status,
            body: (await res.json()) as { status: string; result: unknown },
          };
        },
        (res) => res.status === 200 && res.body.status === 'succeeded',
        25_000,
      );
      expect(done.body.result).toEqual([
        { nodeId: 'end-a', value: 'webapp-v1 world' },
        { nodeId: 'end-b', value: 'also reached' },
      ]);
    } finally {
      await stop(worker);
    }

    // 5. Input size limit (maxInputBytes = 1024) must reject oversized payloads (422).
    const oversized = await fetch(`${base}/api/published-apps/${slug}/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': tokenRes.body.plainToken,
      },
      body: JSON.stringify({ input: { message: 'x'.repeat(2000) } }),
    });
    expect(oversized.status).toBe(422);
    expect(((await oversized.json()) as { code: string }).code).toBe('INPUT_LIMIT_EXCEEDED');

    // 6. Rate limiting (limit = 2/min; 1st accepted + 2nd oversized counted -> 3rd hits 429).
    const rateLimited = await fetch(`${base}/api/published-apps/${slug}/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': tokenRes.body.plainToken,
      },
      body: JSON.stringify({ input: { message: 'world' } }),
    });
    expect(rateLimited.status).toBe(429);
    expect(((await rateLimited.json()) as { code: string }).code).toBe('RATE_LIMIT_EXCEEDED');

    // 7. Revoking token immediately blocks further calls with 401.
    const revokeRes = await fetch(
      `${base}/api${wf.root}/workflows/${wf.id}/published-app/tokens/${tokenRes.body.token.id}`,
      {
        method: 'DELETE',
        headers: { Origin: origin, Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(revokeRes.status).toBe(204);

    const revokedCall = await fetch(`${base}/api/published-apps/${slug}/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': tokenRes.body.plainToken,
      },
      body: JSON.stringify({ input: { message: 'world' } }),
    });
    expect(revokedCall.status).toBe(401);

    // 8. Disabling published app returns 503 PUBLISHED_VERSION_UNAVAILABLE.
    const disableRes = await api(`${wf.root}/workflows/${wf.id}/published-app`, {
      token: owner.token,
      method: 'PUT',
      body: {
        workflowVersionId: v1Res.body.id,
        name: '6B 独立测试应用',
        slug,
        enabled: false,
      },
    });
    expect(disableRes.status).toBe(200);

    const unavailableCall = await api<{ code: string }>(`/published-apps/${slug}/runs`, {
      token: owner.token,
      method: 'POST',
      body: { input: { message: 'world' } },
    });
    expect(unavailableCall.status).toBe(503);
    expect(unavailableCall.body.code).toBe('PUBLISHED_VERSION_UNAVAILABLE');

    // 9. Audit logs recorded all attempts (accepted, unauthorized, forbidden, input_rejected, rate_limited, version_unavailable).
    const auditsRes = await api<{ items: Array<{ outcome: string }> }>(
      `${wf.root}/workflows/${wf.id}/published-app/audit-logs`,
      { token: owner.token },
    );
    expect(auditsRes.status).toBe(200);
    const outcomes = new Set(auditsRes.body.items.map((a) => a.outcome));
    expect(outcomes.has('accepted')).toBe(true);
    expect(outcomes.has('unauthorized')).toBe(true);
    expect(outcomes.has('forbidden')).toBe(true);
    expect(outcomes.has('rate_limited')).toBe(true);
    expect(outcomes.has('version_unavailable')).toBe(true);

    // 10. Cross-workspace resource isolation: a published version referencing another workspace's dataset cannot be published as WebApp.
    const foreignDataset = await db.dataset.create({
      data: { workspaceId: owner.workspaceId, name: `6B Secret KB ${randomUUID().slice(0, 8)}` },
    });
    const outApp = await api<{ id: string }>(`/workspaces/${outsider.workspaceId}/applications`, {
      token: outsider.token,
      method: 'POST',
      body: { name: `6B Outsider App ${randomUUID().slice(0, 8)}` },
    });
    const outWf = await api<{ id: string }>(
      `/workspaces/${outsider.workspaceId}/applications/${outApp.body.id}/workflows`,
      {
        token: outsider.token,
        method: 'POST',
        body: { name: `6B Outsider WF ${randomUUID().slice(0, 8)}` },
      },
    );
    const badDef = createEmptyWorkflowDefinition(outWf.body.id);
    badDef.inputs = {
      type: 'object',
      required: ['question'],
      properties: { question: { type: 'string' } },
      additionalProperties: false,
    };
    badDef.nodes = [
      { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
      {
        id: 'kb',
        type: 'core.knowledge_retrieval',
        definitionVersion: 1,
        config: {
          name: 'KB',
          knowledgeBaseId: foreignDataset.id,
          query: '{{start.output.question}}',
          topK: 3,
          minScore: 0,
        },
      },
      {
        id: 'end',
        type: 'core.end',
        definitionVersion: 1,
        config: { name: 'End', resultTemplate: '{{kb.output.context}}' },
      },
    ];
    badDef.edges = [
      { id: 'e1', source: 'start', sourcePort: 'output', target: 'kb', targetPort: 'input' },
      { id: 'e2', source: 'kb', sourcePort: 'output', target: 'end', targetPort: 'input' },
    ];
    const injectedVersion = await db.workflowVersion.create({
      data: {
        workflowId: outWf.body.id,
        versionNumber: 1,
        schemaVersion: '1.0',
        definition: JSON.parse(JSON.stringify(badDef)),
        definitionHash: createHash('sha256').update(JSON.stringify(badDef)).digest('hex'),
        createdById: outsider.id,
      },
    });
    const crossKbPublish = await api<{ code: string }>(
      `/workspaces/${outsider.workspaceId}/workflows/${outWf.body.id}/published-app`,
      {
        token: outsider.token,
        method: 'PUT',
        body: {
          workflowVersionId: injectedVersion.id,
          name: 'Attempted Leak App',
          accessMode: 'public',
        },
      },
    );
    expect(crossKbPublish.status).toBe(403);
    expect(crossKbPublish.body.code).toBe('KNOWLEDGE_DATASET_FORBIDDEN');
  }, 45_000);
});

describe('Model Profiles management, AES-256-GCM encryption, SSRF protection and RBAC', () => {
  it('encrypts API keys at rest, blocks SSRF base URLs, tests mock profile, and enforces RBAC', async () => {
    const outsider = await account();
    const secretKey = 'sk-never-leak-to-browser-99887766';
    const profileKey = `gpt-mini-${randomUUID().slice(0, 6)}`;

    // 1. SSRF base URL must be rejected with 422.
    const ssrfRes = await api<{ code: string }>(`/workspaces/${owner.workspaceId}/model-profiles`, {
      token: owner.token,
      method: 'POST',
      body: {
        profileKey: `ssrf-${randomUUID().slice(0, 6)}`,
        name: 'Bad SSRF Model',
        provider: 'openai_compatible',
        model: 'gpt-4o-mini',
        baseUrl: 'https://169.254.169.254/latest',
        apiKey: secretKey,
      },
    });
    expect(ssrfRes.status).toBe(422);
    expect(ssrfRes.body.code).toBe('INVALID_MODEL_BASE_URL');

    // 2. Owner creates OpenAI-compatible profile -> response never contains plaintext or ciphertext.
    const created = await api<{
      id: string;
      hasApiKey: boolean;
      apiKeyMasked: string | null;
      isDefault: boolean;
    }>(`/workspaces/${owner.workspaceId}/model-profiles`, {
      token: owner.token,
      method: 'POST',
      body: {
        profileKey,
        name: 'OpenAI GPT-4o Mini',
        provider: 'openai_compatible',
        model: 'gpt-4o-mini',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: secretKey,
        inputPricePerMillionUsd: 0.15,
        outputPricePerMillionUsd: 0.6,
        isDefault: true,
      },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      hasApiKey: true,
      apiKeyMasked: 'sk-••••7766',
      isDefault: true,
    });
    expect(JSON.stringify(created.body)).not.toContain(secretKey);

    const dbRow = await db.modelProfile.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(dbRow.apiKeyEncrypted).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(dbRow.apiKeyEncrypted).not.toContain(secretKey);

    // 3. Create mock profile & run connectivity test.
    const mockRes = await api<{ id: string }>(`/workspaces/${owner.workspaceId}/model-profiles`, {
      token: owner.token,
      method: 'POST',
      body: {
        profileKey: `mock-${randomUUID().slice(0, 6)}`,
        name: 'Local Mock Provider',
        provider: 'mock',
        model: 'mock-model',
      },
    });
    expect(mockRes.status).toBe(201);

    const testRes = await api<{ ok: boolean; status: string }>(
      `/workspaces/${owner.workspaceId}/model-profiles/${mockRes.body.id}/test`,
      { token: owner.token, method: 'POST' },
    );
    expect(testRes.status).toBe(200);
    expect(testRes.body).toMatchObject({ ok: true, status: 'ok' });

    const profilesBeforeDraftTest = await db.modelProfile.count({
      where: { workspaceId: owner.workspaceId },
    });
    const draftTest = await api<{ ok: boolean; model: string; message: string }>(
      `/workspaces/${owner.workspaceId}/model-profiles/test-connection`,
      {
        token: owner.token,
        method: 'POST',
        body: { provider: 'mock', model: 'unsaved-mock-model' },
      },
    );
    expect(draftTest.status).toBe(200);
    expect(draftTest.body).toMatchObject({ ok: true, model: 'unsaved-mock-model' });
    expect(draftTest.body.message).toContain('未发起外部请求');
    expect(await db.modelProfile.count({ where: { workspaceId: owner.workspaceId } })).toBe(
      profilesBeforeDraftTest,
    );

    const viewerDraftTest = await api(
      `/workspaces/${owner.workspaceId}/model-profiles/test-connection`,
      {
        token: viewer.token,
        method: 'POST',
        body: { provider: 'mock', model: 'unsaved-mock-model' },
      },
    );
    expect(viewerDraftTest.status).toBe(403);

    // 4. Viewer can list (without secret) but cannot create/test/delete; outsider receives 403.
    const viewerList = await api<{ items: Array<{ id: string }> }>(
      `/workspaces/${owner.workspaceId}/model-profiles`,
      { token: viewer.token },
    );
    expect(viewerList.status).toBe(200);
    expect(JSON.stringify(viewerList.body)).not.toContain(secretKey);

    const viewerCreate = await api(`/workspaces/${owner.workspaceId}/model-profiles`, {
      token: viewer.token,
      method: 'POST',
      body: {
        profileKey: 'viewer-attempt',
        name: 'Blocked',
        provider: 'mock',
        model: 'mock-model',
      },
    });
    expect(viewerCreate.status).toBe(403);

    const outsiderList = await api(`/workspaces/${owner.workspaceId}/model-profiles`, {
      token: outsider.token,
    });
    expect(outsiderList.status).toBe(403);

    // 5. Delete profile returns 204.
    const delRes = await fetch(
      `${base}/api/workspaces/${owner.workspaceId}/model-profiles/${mockRes.body.id}`,
      {
        method: 'DELETE',
        headers: { Origin: origin, Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(delRes.status).toBe(204);
  }, 30_000);
});

describe('6D real MCP server integration, allowlist, schema validation, approval interception and retry', () => {
  it('syncs tools from a real JSON-RPC MCP server, enforces allowlist/auth/output limits, intercepts high-risk approvals, and retries failed calls', async () => {
    const validToken = 'mcp-integration-secret-token-999';
    let flakyCount = 0;
    let refundExecutions = 0;

    const mcpServer = createHttpServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${validToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32001, message: 'Unauthorized' },
          }),
        );
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id: string;
        method: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };
      if (rpc.method === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } },
          }),
        );
        return;
      }
      if (rpc.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              tools: [
                {
                  name: 'order_lookup',
                  description: 'Read order status',
                  inputSchema: {
                    type: 'object',
                    required: ['orderId'],
                    properties: { orderId: { type: 'string' } },
                    additionalProperties: false,
                  },
                  annotations: { readOnlyHint: true },
                },
                {
                  name: 'ticket_refund',
                  description: 'Refund customer order',
                  inputSchema: {
                    type: 'object',
                    required: ['orderId', 'amount'],
                    properties: { orderId: { type: 'string' }, amount: { type: 'number' } },
                    additionalProperties: false,
                  },
                  annotations: { destructiveHint: true },
                },
                {
                  name: 'flaky_sync',
                  description: 'Fails once then succeeds on retry',
                  inputSchema: {
                    type: 'object',
                    required: ['key'],
                    properties: { key: { type: 'string' } },
                  },
                },
                {
                  name: 'huge_output',
                  description: 'Returns oversized response',
                  inputSchema: { type: 'object', properties: {} },
                  annotations: { readOnlyHint: true },
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === 'tools/call') {
        const name = rpc.params?.name;
        const args = rpc.params?.arguments ?? {};
        if (name === 'order_lookup') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                content: [{ type: 'text', text: `order:${String(args.orderId)}:paid` }],
                isError: false,
              },
            }),
          );
          return;
        }
        if (name === 'ticket_refund') {
          refundExecutions += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                content: [
                  { type: 'text', text: `refunded:${String(args.orderId)}:${String(args.amount)}` },
                ],
                isError: false,
              },
            }),
          );
          return;
        }
        if (name === 'flaky_sync') {
          flakyCount += 1;
          if (flakyCount === 1) {
            res.writeHead(503, { 'Content-Type': 'application/json' }).end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: rpc.id,
                error: { code: -32002, message: 'Temporary error' },
              }),
            );
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'text', text: 'synced-ok' }], isError: false },
            }),
          );
          return;
        }
        if (name === 'huge_output') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { content: [{ type: 'text', text: 'A'.repeat(4096) }], isError: false },
            }),
          );
          return;
        }
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolveListen) => mcpServer.listen(0, '127.0.0.1', resolveListen));
    const addr = mcpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('MCP test server failed to bind.');
    const mcpOrigin = `http://127.0.0.1:${addr.port}`;
    const mcpEndpoint = `${mcpOrigin}/mcp`;
    const prevAllowlist = process.env.MCP_ALLOWED_ORIGINS;
    process.env.MCP_ALLOWED_ORIGINS = mcpOrigin;

    try {
      // 1. Unlisted origin must be rejected with 403 MCP_ORIGIN_NOT_ALLOWED.
      const blockedServer = await api<{ code: string }>(
        `/workspaces/${owner.workspaceId}/mcp/servers`,
        {
          token: owner.token,
          method: 'POST',
          body: { name: 'Blocked MCP', endpointUrl: 'https://evil.example.com/mcp' },
        },
      );
      expect(blockedServer.status).toBe(403);
      expect(blockedServer.body.code).toBe('MCP_ORIGIN_NOT_ALLOWED');

      // 2. Create server with bad token -> sync must be rejected (403 MCP_AUTH_FAILED).
      const created = await api<{ id: string; hasAuthSecret: boolean }>(
        `/workspaces/${owner.workspaceId}/mcp/servers`,
        {
          token: owner.token,
          method: 'POST',
          body: {
            name: `Real MCP ${randomUUID().slice(0, 6)}`,
            endpointUrl: mcpEndpoint,
            authSecret: 'wrong-token-value',
            maxOutputBytes: 1024,
          },
        },
      );
      expect(created.status).toBe(201);
      expect(created.body.hasAuthSecret).toBe(true);
      expect(JSON.stringify(created.body)).not.toContain('wrong-token-value');

      const badSync = await api<{ code: string }>(
        `/workspaces/${owner.workspaceId}/mcp/servers/${created.body.id}/sync`,
        { token: owner.token, method: 'POST' },
      );
      expect(badSync.status).toBe(403);
      expect(badSync.body.code).toBe('MCP_AUTH_FAILED');

      // 3. Update with valid token -> sync discovers all 4 real tools.
      const patched = await api(`/workspaces/${owner.workspaceId}/mcp/servers/${created.body.id}`, {
        token: owner.token,
        method: 'PATCH',
        body: { authSecret: validToken },
      });
      expect(patched.status).toBe(200);
      expect(JSON.stringify(patched.body)).not.toContain(validToken);

      const synced = await api<{
        syncedCount: number;
        tools: Array<{ id: string; toolName: string; riskLevel: string; requireApproval: boolean }>;
      }>(`/workspaces/${owner.workspaceId}/mcp/servers/${created.body.id}/sync`, {
        token: owner.token,
        method: 'POST',
      });
      expect(synced.status).toBe(200);
      expect(synced.body.syncedCount).toBe(4);

      const lookupTool = synced.body.tools.find((t) => t.toolName === 'order_lookup')!;
      const refundTool = synced.body.tools.find((t) => t.toolName === 'ticket_refund')!;
      const flakyTool = synced.body.tools.find((t) => t.toolName === 'flaky_sync')!;
      const hugeTool = synced.body.tools.find((t) => t.toolName === 'huge_output')!;
      expect(refundTool).toMatchObject({ riskLevel: 'high', requireApproval: true });

      // 4. Schema validation rejects missing required parameter (422).
      const badArgs = await api<{ code: string }>(
        `/workspaces/${owner.workspaceId}/mcp/tools/${lookupTool.id}/invoke`,
        { token: owner.token, method: 'POST', body: { arguments: {} } },
      );
      expect(badArgs.status).toBe(422);
      expect(badArgs.body.code).toBe('MCP_INVALID_ARGUMENTS');

      // 5. Low-risk tool executes immediately and persists succeeded audit.
      const lookupRun = await api<{ status: string; output: unknown }>(
        `/workspaces/${owner.workspaceId}/mcp/tools/${lookupTool.id}/invoke`,
        { token: owner.token, method: 'POST', body: { arguments: { orderId: 'ORD-1001' } } },
      );
      expect(lookupRun.status).toBe(200);
      expect(lookupRun.body.status).toBe('succeeded');
      expect(JSON.stringify(lookupRun.body.output)).toContain('order:ORD-1001:paid');

      // 6. High-risk tool intercepts for approval (not executed until approved).
      const pendingRefund = await api<{ id: string; status: string }>(
        `/workspaces/${owner.workspaceId}/mcp/tools/${refundTool.id}/invoke`,
        {
          token: owner.token,
          method: 'POST',
          body: { arguments: { orderId: 'ORD-1001', amount: 120 } },
        },
      );
      expect(pendingRefund.status).toBe(200);
      expect(pendingRefund.body.status).toBe('pending_approval');
      expect(refundExecutions).toBe(0);

      // Viewer cannot approve (403).
      const viewerApprove = await api(
        `/workspaces/${owner.workspaceId}/mcp/calls/${pendingRefund.body.id}/approve`,
        { token: viewer.token, method: 'POST' },
      );
      expect(viewerApprove.status).toBe(403);

      // Owner approves -> executes real MCP server tool.
      const approvedRefund = await api<{ status: string; output: unknown }>(
        `/workspaces/${owner.workspaceId}/mcp/calls/${pendingRefund.body.id}/approve`,
        { token: owner.token, method: 'POST' },
      );
      expect(approvedRefund.status).toBe(200);
      expect(approvedRefund.body.status).toBe('succeeded');
      expect(refundExecutions).toBe(1);
      expect(JSON.stringify(approvedRefund.body.output)).toContain('refunded:ORD-1001:120');

      // 7. Flaky tool fails first, then succeeds on controlled retry.
      const failedCall = await api<{ id: string; status: string; errorCode: string }>(
        `/workspaces/${owner.workspaceId}/mcp/tools/${flakyTool.id}/invoke`,
        { token: owner.token, method: 'POST', body: { arguments: { key: 'job-1' } } },
      );
      expect(failedCall.status).toBe(200);
      expect(failedCall.body.status).toBe('failed');
      expect(failedCall.body.errorCode).toBe('MCP_REMOTE_ERROR');

      const retriedCall = await api<{ status: string; retryCount: number; output: unknown }>(
        `/workspaces/${owner.workspaceId}/mcp/calls/${failedCall.body.id}/retry`,
        { token: owner.token, method: 'POST' },
      );
      expect(retriedCall.status).toBe(200);
      expect(retriedCall.body).toMatchObject({ status: 'succeeded', retryCount: 1 });
      expect(JSON.stringify(retriedCall.body.output)).toContain('synced-ok');

      // 8. Output exceeding maxOutputBytes (1024 B) is blocked with MCP_OUTPUT_TOO_LARGE.
      const hugeCall = await api<{ status: string; errorCode: string }>(
        `/workspaces/${owner.workspaceId}/mcp/tools/${hugeTool.id}/invoke`,
        { token: owner.token, method: 'POST', body: { arguments: {} } },
      );
      expect(hugeCall.status).toBe(200);
      expect(hugeCall.body).toMatchObject({ status: 'failed', errorCode: 'MCP_OUTPUT_TOO_LARGE' });
    } finally {
      if (prevAllowlist === undefined) delete process.env.MCP_ALLOWED_ORIGINS;
      else process.env.MCP_ALLOWED_ORIGINS = prevAllowlist;
      await new Promise<void>((resolveClose) => mcpServer.close(() => resolveClose()));
    }
  }, 45_000);
});
