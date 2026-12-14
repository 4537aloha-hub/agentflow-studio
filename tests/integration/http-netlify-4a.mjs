import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
process.loadEnvFile(join(root, '.env'));

const origin = process.env.NETLIFY_TEST_ORIGIN;
assert(origin, 'Set NETLIFY_TEST_ORIGIN to the deployed Netlify HTTPS origin.');
const parsedOrigin = new URL(origin);
assert.equal(parsedOrigin.protocol, 'https:');
assert.match(parsedOrigin.hostname, /^[a-z0-9-]+\.netlify\.app$/);
assert.equal(parsedOrigin.pathname, '/');
assert.equal(parsedOrigin.search, '');
assert.equal(parsedOrigin.hash, '');

const database = new URL(process.env.DB_TEST_URL);
const redis = new URL(process.env.REDIS_TEST_URL);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname));
assert.equal(database.pathname, '/agentflow_test');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(redis.hostname));
assert.equal(redis.pathname, '/15');

Object.assign(process.env, {
  DATABASE_URL: database.href,
  DIRECT_URL: database.href,
  REDIS_URL: redis.href,
  RUN_QUEUE_PREFIX: 'af-netlify-4a-' + randomUUID(),
  NODE_ENV: 'test',
  LLM_PROVIDER: 'disabled',
  LLM_API_KEY: '',
  HTTP_ALLOWED_ORIGINS: origin,
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
});

const load = (path) => import(pathToFileURL(join(root, path)).href);
const { createApiApplication } = await load('apps/api/dist/app-factory.js');
const { PrismaService } = await load('apps/api/dist/database/prisma.service.js');
const { createEmptyWorkflowDefinition, createEmptyWorkflowLayout } = await load(
  'packages/workflow-schema/dist/index.js',
);

let apiAddress;
let worker;
let app;
try {
  app = await createApiApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  apiAddress = await app.getUrl();
  const db = app.get(PrismaService).client;
  const callApi = async (path, method = 'GET', body, token) => {
    const response = await fetch(apiAddress + '/api' + path, {
      method,
      headers: {
        Origin: process.env.WEB_ORIGIN,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(method === 'POST' && path.endsWith('/runs') ? { 'Idempotency-Key': randomUUID() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
    let data;
    try {
      data = response.status === 204 ? undefined : await response.json();
    } catch {
      data = undefined;
    }
    return { status: response.status, data };
  };

  const email = 'netlify-4a-' + randomUUID() + '@example.test';
  const password = 'test-' + randomUUID();
  const registered = await callApi('/auth/register', 'POST', {
    email,
    password,
    confirmPassword: password,
    displayName: 'Netlify HTTP acceptance owner',
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const token = registered.data.accessToken;
  const workspaces = await callApi('/workspaces', 'GET', undefined, token);
  assert.equal(workspaces.status, 200);
  const workspace = workspaces.data[0];

  const workspacePath = '/workspaces/' + workspace.id;
  const application = await callApi(
    workspacePath + '/applications',
    'POST',
    { name: 'Netlify HTTP acceptance' },
    token,
  );
  assert.equal(application.status, 201);
  const workflowCreated = await callApi(
    workspacePath + '/applications/' + application.data.id + '/workflows',
    'POST',
    { name: 'Netlify SafeHttpClient acceptance' },
    token,
  );
  assert.equal(workflowCreated.status, 201);
  const workflowId = workflowCreated.data.id;
  const definition = createEmptyWorkflowDefinition(workflowId);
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
        name: 'Netlify POST',
        method: 'POST',
        url: origin + '/echo',
        queryParams: [],
        headers: [{ key: 'x-request-purpose', value: 'agentflow-4a-acceptance' }],
        bodyType: 'json',
        body: '{"message":"{{template.output.text}}"}',
        contentType: 'application/json',
        timeoutMs: 8_000,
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
        name: 'Check public response',
        expression: '{{http.output.statusCode}}',
        operator: 'equals',
        compareValue: '200',
      },
    },
    {
      id: 'end-ok',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'Accepted', resultTemplate: '{{http.output.body.received.message}}' },
    },
    {
      id: 'end-fail',
      type: 'core.end',
      definitionVersion: 1,
      config: { name: 'Rejected', resultTemplate: 'unexpected public HTTP response' },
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
  const layout = createEmptyWorkflowLayout();
  definition.nodes.forEach((node, index) => {
    layout.positions[node.id] = { x: index * 240, y: 120 };
  });
  const draftPath = workspacePath + '/workflows/' + workflowId + '/draft';
  const saved = await callApi(draftPath, 'PUT', { expectedRevision: 1, definition, layout }, token);
  assert.equal(saved.status, 200);

  worker = spawn(process.execPath, ['dist/main.js'], {
    cwd: join(root, 'apps/worker'),
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env },
  });

  const runPath = workspacePath + '/workflows/' + workflowId + '/runs';
  const startRun = async (message) => {
    const created = await callApi(runPath, 'POST', { input: { message } }, token);
    assert.equal(created.status, 202, JSON.stringify(created.data));
    return created.data.runId;
  };
  const waitForTerminal = async (runId) => {
    const until = Date.now() + 45_000;
    while (Date.now() < until) {
      const result = await callApi(workspacePath + '/runs/' + runId, 'GET', undefined, token);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      if (['succeeded', 'failed', 'canceled'].includes(result.data.status)) return result.data;
      if (worker.exitCode !== null)
        throw new Error('Production Worker exited before the run finished.');
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error('Netlify HTTP workflow did not reach a terminal state.');
  };

  const message = 'agentflow-netlify-api-worker-' + randomUUID();
  const runId = await startRun(message);
  const run = await waitForTerminal(runId);
  assert.equal(run.status, 'succeeded', JSON.stringify(run.error));
  assert.equal(run.result[0].nodeId, 'http');
  assert.equal(run.result[0].value.statusCode, 200);
  assert.equal(run.result[0].value.body.received.message, message);
  assert.equal(run.result[1].nodeId, 'end-ok');
  assert.equal(run.result[1].value, message);

  const nodeRun = await db.nodeRun.findFirst({
    where: { runId, nodeId: 'http', attempt: 1 },
  });
  assert.equal(nodeRun.status, 'succeeded');
  assert.equal(nodeRun.input.incoming[0].value.text, message);
  assert.equal(nodeRun.output.ports.output.body.received.message, message);

  const httpCall = await db.httpCall.findUnique({
    where: { runId_nodeId_callId: { runId, nodeId: 'http', callId: 'main' } },
  });
  assert.equal(httpCall.status, 'succeeded');
  assert.equal(httpCall.targetOrigin, origin);
  assert.equal(httpCall.method, 'POST');
  assert.equal(httpCall.response.body.received.message, message);

  const events = await db.runEvent.findMany({
    where: { runId },
    orderBy: { seq: 'asc' },
  });
  assert.deepEqual(
    events.map(({ seq }) => seq),
    events.map((_, index) => index + 1),
  );
  assert(events.some(({ type, payload }) => type === 'node.started' && payload.nodeId === 'http'));
  assert(
    events.some(({ type, payload }) => type === 'node.completed' && payload.nodeId === 'http'),
  );

  const draft = await callApi(draftPath, 'GET', undefined, token);
  assert.equal(draft.status, 200);
  const redirectDefinition = structuredClone(definition);
  const redirectConfig = redirectDefinition.nodes.find((node) => node.id === 'http').config;
  redirectConfig.method = 'GET';
  redirectConfig.url = origin + '/redirect';
  redirectConfig.bodyType = 'none';
  redirectConfig.body = '';
  const redirectSaved = await callApi(
    draftPath,
    'PUT',
    { expectedRevision: draft.data.revision, definition: redirectDefinition, layout },
    token,
  );
  assert.equal(redirectSaved.status, 200);
  const redirectRunId = await startRun('redirect-metadata-check');
  const redirectRun = await waitForTerminal(redirectRunId);
  assert.equal(redirectRun.status, 'failed');
  assert.equal(redirectRun.error.code, 'HTTP_REDIRECT_BLOCKED');
  const redirectCall = await db.httpCall.findUnique({
    where: { runId_nodeId_callId: { runId: redirectRunId, nodeId: 'http', callId: 'main' } },
  });
  assert.equal(redirectCall.status, 'failed');
  assert.equal(redirectCall.targetOrigin, origin);

  const redirectEvents = await db.runEvent.findMany({
    where: { runId: redirectRunId },
    orderBy: { seq: 'asc' },
  });
  assert.deepEqual(
    redirectEvents.map(({ seq }) => seq),
    redirectEvents.map((_, index) => index + 1),
  );

  console.log('NETLIFY_PUBLIC_API_POSTGRES_BULLMQ_WORKER_HTTP=PASS');
  console.log('NETLIFY_HTTP_NODE_RUN_HTTP_CALL_RUN_EVENT_OUTPUT=PASS');
  console.log('NETLIFY_METADATA_REDIRECT_BLOCKED=PASS');
  console.log(
    JSON.stringify({ origin, workspaceId: workspace.id, workflowId, runId, redirectRunId }),
  );
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const exited = once(worker, 'exit');
    worker.kill('SIGTERM');
    const killTimer = setTimeout(() => worker.kill('SIGKILL'), 10_000);
    killTimer.unref?.();
    await exited;
    clearTimeout(killTimer);
  }
  if (app) await app.close();
}
