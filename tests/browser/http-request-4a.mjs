import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import * as http from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
process.loadEnvFile(join(root, '.env'));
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
  RUN_QUEUE_PREFIX: 'af4a-chrome-' + randomUUID(),
  NODE_ENV: 'test',
  LLM_PROVIDER: 'disabled',
  LLM_API_KEY: '',
  HTTP_ALLOWED_ORIGINS: 'https://fixture.agentflow.test',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
});
assert(
  process.env.PLAYWRIGHT_CORE_PATH && process.env.CHROME_EXECUTABLE,
  'Set Playwright module and Chrome binary paths.',
);

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH);
const load = (path) => import(pathToFileURL(join(root, path)).href);
const { createApiApplication } = await load('apps/api/dist/app-factory.js');
const { PrismaService } = await load('apps/api/dist/database/prisma.service.js');
const { createEmptyWorkflowDefinition, createEmptyWorkflowLayout } = await load(
  'packages/workflow-schema/dist/index.js',
);

const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
};

let fixtureRequests = [];
let internalRedirectRequests = 0;
const fixture = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = chunks.length ? Buffer.concat(chunks).toString() : '';
  fixtureRequests.push({
    method: req.method,
    url: req.url,
    purpose: req.headers['x-request-purpose'],
    body,
  });
  if (req.url?.startsWith('/internal')) internalRedirectRequests++;
  if (req.url?.startsWith('/unauthorized')) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'unauthorized' }));
    return;
  }
  if (req.url?.startsWith('/rate-limited')) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'rate_limited' }));
    return;
  }
  if (req.url?.startsWith('/redirect')) {
    res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' }).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json', ETag: 'fixture-v1' });
  res.end(
    JSON.stringify({
      ok: true,
      received: body ? JSON.parse(body).message : null,
      key: 'ordinary-value',
    }),
  );
});
const fixtureOrigin = await listen(fixture);

let apiAddress;
const dist = join(root, 'apps/web/dist');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const web = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    const upstream = http.request(
      apiAddress + req.url,
      { method: req.method, headers: req.headers },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers);
        res.flushHeaders();
        reply.pipe(res);
      },
    );
    res.on('close', () => upstream.destroy());
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.end();
    });
    req.pipe(upstream);
    return;
  }
  const target = resolve(dist, '.' + new URL(req.url, 'http://localhost').pathname);
  const file =
    target.startsWith(dist + sep) && extname(target) && existsSync(target)
      ? target
      : join(dist, 'index.html');
  res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
});
const origin = await listen(web);
process.env.WEB_ORIGIN = origin;

const app = await createApiApplication({ logger: false });
let browser;
let worker;
try {
  await app.listen(0, '127.0.0.1');
  apiAddress = await app.getUrl();
  const db = app.get(PrismaService).client;
  const request = async (path, method = 'GET', body, token) => {
    const response = await fetch(origin + '/api' + path, {
      method,
      headers: {
        Origin: origin,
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
  const account = async (displayName) => {
    const email = 'http-4a-' + randomUUID() + '@example.test';
    const password = 'test-' + randomUUID();
    const registered = await request('/auth/register', 'POST', {
      email,
      password,
      confirmPassword: password,
      displayName,
    });
    assert.equal(registered.status, 201);
    const workspaces = await request('/workspaces', 'GET', undefined, registered.data.accessToken);
    assert.equal(workspaces.status, 200);
    return {
      email,
      password,
      id: registered.data.user.id,
      token: registered.data.accessToken,
      workspace: workspaces.data[0],
    };
  };

  const owner = await account('HTTP acceptance owner');
  const viewer = await account('HTTP acceptance viewer');
  await db.workspaceMember.create({
    data: { workspaceId: owner.workspace.id, userId: viewer.id, role: 'viewer' },
  });
  const workspacePath = '/workspaces/' + owner.workspace.id;
  const application = await request(
    workspacePath + '/applications',
    'POST',
    { name: 'HTTP 4A Chrome acceptance' },
    owner.token,
  );
  assert.equal(application.status, 201);
  const workflowCreated = await request(
    workspacePath + '/applications/' + application.data.id + '/workflows',
    'POST',
    { name: 'HTTP Request acceptance flow' },
    owner.token,
  );
  assert.equal(workflowCreated.status, 201);
  const workflowId = workflowCreated.data.id;
  const editorPath = '/workflows/' + workflowId + '/editor';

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
        name: 'HTTP Request',
        method: 'GET',
        url: 'https://fixture.agentflow.test/original',
        queryParams: [{ key: 'source', value: 'original' }],
        headers: [{ key: 'x-request-purpose', value: 'original' }],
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
  const layout = createEmptyWorkflowLayout();
  definition.nodes.forEach((node, index) => {
    layout.positions[node.id] = { x: index * 240, y: 120 };
  });
  const draftPath = workspacePath + '/workflows/' + workflowId + '/draft';
  const initialDraft = await request(
    draftPath,
    'PUT',
    { expectedRevision: 1, definition, layout },
    owner.token,
  );
  assert.equal(initialDraft.status, 200);

  browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE,
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(origin + editorPath);
  await page.locator('input[type=email]').fill(owner.email);
  await page.locator('input[type=password]').fill(owner.password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(origin + editorPath, { timeout: 15_000 });
  await page.getByLabel('工作流编辑器').waitFor();

  const selectHttpNode = async (tab) => {
    const node = tab.locator('.workflow-node[aria-label*="core.http_request"]');
    await node.click();
    const inspector = tab.getByLabel('节点属性');
    await inspector.getByLabel('节点配置').waitFor();
    return inspector;
  };
  const waitSaved = async (tab) =>
    tab.waitForFunction(
      () => document.querySelector('.editor-save-state')?.textContent?.trim() === '已保存',
      undefined,
      { timeout: 15_000 },
    );

  let inspector = await selectHttpNode(page);
  const form = inspector.getByLabel('节点配置');
  const method = form.locator('#node-config-http-method');
  let url = form.locator('#node-config-http-url');
  const queryKey = form.getByLabel('Query 参数第 1 项的键');
  const queryValue = form.getByLabel('Query 参数第 1 项的值');
  const headerKey = form.getByLabel('请求 Headers第 1 项的键');
  const headerValue = form.getByLabel('请求 Headers第 1 项的值');
  const bodyType = form.locator('#node-config-http-bodyType');
  const body = form.locator('#node-config-http-body');
  const apply = form.getByRole('button', { name: '应用配置' });
  const originalUrl = 'https://fixture.agentflow.test/original';
  const configuredUrl = 'https://fixture.agentflow.test/echo';

  await method.selectOption('POST');
  await url.fill('not a URL');
  assert.equal(await apply.isDisabled(), true, 'Invalid URL must block configuration apply.');
  await url.fill(configuredUrl);
  await queryKey.fill('source');
  await queryValue.fill('{{template.output.text}}');
  await headerKey.fill('Authorization');
  await headerValue.fill('Bearer HTTP-ACCEPTANCE-CANARY');
  assert.equal(await apply.isDisabled(), true, 'Credential headers must be rejected in the form.');
  await headerKey.fill('x-request-purpose');
  await headerValue.fill('{{template.output.text}}');
  await bodyType.selectOption('json');
  await body.fill('{"message":"{{template.output.text}}"}');
  assert.equal(await apply.isDisabled(), false, 'Valid HTTP settings should be applicable.');
  await apply.click();
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  inspector = await selectHttpNode(page);
  url = inspector.locator('#node-config-http-url');
  assert.equal(await url.inputValue(), originalUrl);
  await waitSaved(page);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  inspector = await selectHttpNode(page);
  url = inspector.locator('#node-config-http-url');
  assert.equal(await url.inputValue(), configuredUrl);
  await waitSaved(page);

  const readDraft = async () => {
    const result = await request(draftPath, 'GET', undefined, owner.token);
    assert.equal(result.status, 200);
    return result.data;
  };
  let storedDraft = await readDraft();
  assert(storedDraft.revision > 2, 'HTTP form edits should autosave a new draft revision.');
  assert.deepEqual(storedDraft.definition.nodes.find((node) => node.id === 'http').config, {
    name: 'HTTP Request',
    summary: 'HTTP 请求配置',
    method: 'POST',
    url: configuredUrl,
    queryParams: [{ key: 'source', value: '{{template.output.text}}' }],
    headers: [{ key: 'x-request-purpose', value: '{{template.output.text}}' }],
    bodyType: 'json',
    body: '{"message":"{{template.output.text}}"}',
    contentType: 'application/json',
    timeoutMs: 5_000,
    maxResponseBytes: 16_384,
    responseBodyPath: '',
    failOnNon2xx: true,
    maxAttempts: 1,
  });
  assert(!JSON.stringify(storedDraft).includes('HTTP-ACCEPTANCE-CANARY'));

  await page.reload();
  await page.getByLabel('工作流编辑器').waitFor();
  inspector = await selectHttpNode(page);
  assert.equal(await inspector.locator('#node-config-http-url').inputValue(), configuredUrl);
  assert.equal(await inspector.locator('#node-config-http-method').inputValue(), 'POST');
  assert.equal(await inspector.getByLabel('Query 参数第 1 项的键').inputValue(), 'source');
  assert.equal(
    await inspector.getByLabel('请求 Headers第 1 项的键').inputValue(),
    'x-request-purpose',
  );
  assert.equal(await inspector.locator('#node-config-http-bodyType').inputValue(), 'json');
  assert.equal(
    await inspector.locator('#node-config-http-body').inputValue(),
    '{"message":"{{template.output.text}}"}',
  );
  console.log('CHROME_HTTP_FORM_VALIDATION_AUTOSAVE_UNDO_REDO_REFRESH=true');

  const viewerContext = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const viewerPage = await viewerContext.newPage();
  viewerPage.setDefaultTimeout(15_000);
  await viewerPage.goto(origin + '/runs');
  await viewerPage.locator('input[type=email]').fill(viewer.email);
  await viewerPage.locator('input[type=password]').fill(viewer.password);
  await viewerPage.getByRole('button', { name: '登录', exact: true }).click();
  await viewerPage.waitForURL(origin + '/runs', { timeout: 15_000 });
  await viewerPage.getByLabel('切换工作空间').selectOption(owner.workspace.id);
  await viewerPage.goto(origin + editorPath);
  await viewerPage.getByLabel('工作流编辑器').waitFor();
  const viewerInspector = await selectHttpNode(viewerPage);
  assert.equal(await viewerInspector.locator('#node-config-http-method').isDisabled(), true);
  assert.equal(await viewerInspector.getByRole('button', { name: '应用配置' }).isDisabled(), true);
  assert.equal(
    await viewerPage.getByRole('button', { name: '撤销', exact: true }).isDisabled(),
    true,
  );
  await viewerContext.close();
  console.log('VIEWER_HTTP_FORM_READ_ONLY=true');

  worker = spawn(process.execPath, ['dist-integration/tests/fixtures/http-worker-entry.js'], {
    cwd: join(root, 'apps/worker'),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      DATABASE_URL: database.href,
      DIRECT_URL: database.href,
      REDIS_URL: redis.href,
      NODE_ENV: 'test',
      HTTP_ALLOWED_ORIGINS: 'https://fixture.agentflow.test',
      HTTP_TEST_TRANSPORT_ORIGIN: fixtureOrigin,
    },
  });

  const createRun = async (input) => {
    const result = await request(
      workspacePath + '/workflows/' + workflowId + '/runs',
      'POST',
      { input: { message: input } },
      owner.token,
    );
    assert.equal(result.status, 202, JSON.stringify(result.data));
    return result.data.runId;
  };
  const terminal = async (runId) => {
    const until = Date.now() + 35_000;
    while (Date.now() < until) {
      const result = await request(workspacePath + '/runs/' + runId, 'GET', undefined, owner.token);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      if (['succeeded', 'failed', 'canceled'].includes(result.data.status)) return result.data;
      if (worker.exitCode !== null) throw new Error('HTTP integration Worker exited unexpectedly.');
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    throw new Error('HTTP workflow did not reach a terminal state.');
  };

  const successRunId = await createRun('payload-from-chrome');
  const success = await terminal(successRunId);
  assert.equal(success.status, 'succeeded');
  assert.equal(success.result[0].nodeId, 'http');
  assert.equal(success.result[0].value.statusCode, 200);
  assert.equal(success.result[0].value.body.received, 'payload-from-chrome');
  assert.equal(success.result[1].nodeId, 'end-ok');
  assert.equal(success.result[1].value, 'payload-from-chrome');
  assert.equal(fixtureRequests.length, 1);
  assert.deepEqual(fixtureRequests[0], {
    method: 'POST',
    url: '/echo?source=payload-from-chrome',
    purpose: 'payload-from-chrome',
    body: '{"message":"payload-from-chrome"}',
  });
  const httpCall = await db.httpCall.findUnique({
    where: {
      runId_nodeId_callId: { runId: successRunId, nodeId: 'http', callId: 'main' },
    },
  });
  assert.equal(httpCall.status, 'succeeded');
  assert.deepEqual(httpCall.response.body, {
    ok: true,
    received: 'payload-from-chrome',
    key: 'ordinary-value',
  });
  const nodeRun = await db.nodeRun.findFirst({
    where: { runId: successRunId, nodeId: 'http', attempt: 1 },
  });
  assert.equal(nodeRun.status, 'succeeded');
  assert.equal(nodeRun.output.ports.output.body.key, 'ordinary-value');
  assert(
    !JSON.stringify({ input: nodeRun.input, output: nodeRun.output, call: httpCall }).includes(
      'HTTP-ACCEPTANCE-CANARY',
    ),
  );
  const successEvents = await db.runEvent.findMany({
    where: { runId: successRunId },
    orderBy: { seq: 'asc' },
  });
  assert.deepEqual(
    successEvents.map(({ seq }) => seq),
    successEvents.map((_, index) => index + 1),
  );

  const snapshotBefore = await request(
    workspacePath + '/runs/' + successRunId + '/snapshot',
    'GET',
    undefined,
    owner.token,
  );
  assert.equal(snapshotBefore.status, 200);
  const debugPath = '/runs?workspaceId=' + owner.workspace.id + '&runId=' + successRunId;
  await page.goto(origin + debugPath);
  const debug = page.getByLabel('运行详情', { exact: true });
  await debug.waitFor();
  const timeline = page.getByLabel('运行时间线', { exact: true });
  const sequences = await timeline
    .locator('ol.timeline li button[aria-label^="回放到事件 "]')
    .evaluateAll((buttons) =>
      buttons.map((button) => Number(button.getAttribute('aria-label').replace('回放到事件 ', ''))),
    );
  assert.deepEqual(
    sequences,
    [...sequences].sort((a, b) => a - b),
  );
  await timeline.locator('button.timeline-node').filter({ hasText: 'HTTP Request' }).last().click();
  const nodeDetails = page.getByLabel('节点执行详情', { exact: true });
  await nodeDetails.getByText('HTTP Request', { exact: true }).waitFor();
  const outputDetails = nodeDetails.locator('details').filter({ hasText: '实际输出' });
  await outputDetails.locator('summary').click();
  const debugOutput = await outputDetails.locator('pre').innerText();
  assert(debugOutput.includes('ordinary-value'));
  assert(!debugOutput.includes('HTTP-ACCEPTANCE-CANARY'));
  const inputDetails = nodeDetails.locator('details').filter({ hasText: '实际输入' });
  await inputDetails.locator('summary').click();
  const debugInput = await inputDetails.locator('pre').innerText();
  assert(debugInput.includes('payload-from-chrome'));
  await nodeDetails.getByText(/\b\d+ ms\b/).waitFor();
  console.log('HTTP_RUN_NODE_IO_DURATION_EVENTS_AND_DEBUG=true');

  await page.goto(origin + editorPath);
  await page.getByLabel('工作流编辑器').waitFor();
  inspector = await selectHttpNode(page);
  await inspector.locator('#node-config-http-url').fill('https://fixture.agentflow.test/changed');
  await inspector.getByRole('button', { name: '应用配置' }).click();
  await waitSaved(page);
  const snapshotAfter = await request(
    workspacePath + '/runs/' + successRunId + '/snapshot',
    'GET',
    undefined,
    owner.token,
  );
  assert.deepEqual(snapshotAfter.data, snapshotBefore.data);
  console.log('HTTP_RUN_SNAPSHOT_ISOLATED_FROM_LATER_DRAFT=true');

  let rateLimitedRunId = '';
  for (const [path, status] of [
    ['/unauthorized', 401],
    ['/rate-limited', 429],
  ]) {
    await inspector.locator('#node-config-http-url').fill('https://fixture.agentflow.test' + path);
    await inspector.getByRole('button', { name: '应用配置' }).click();
    await waitSaved(page);
    const statusRunId = await createRun('status-' + status);
    if (status === 429) rateLimitedRunId = statusRunId;
    const statusRun = await terminal(statusRunId);
    assert.equal(statusRun.status, 'failed');
    assert.equal(statusRun.error.code, 'HTTP_NON_SUCCESS_STATUS');
    assert(statusRun.error.message.includes(String(status)));
  }
  assert.equal(fixtureRequests.length, 3);
  assert(rateLimitedRunId);
  await page.goto(
    origin + '/runs?workspaceId=' + owner.workspace.id + '&runId=' + rateLimitedRunId,
  );
  const errorTimeline = page.getByLabel('运行时间线', { exact: true });
  await errorTimeline
    .locator('button.timeline-node')
    .filter({ hasText: 'HTTP Request' })
    .last()
    .click();
  const errorDetails = page.getByLabel('节点执行详情', { exact: true });
  const errorAlert = errorDetails.locator('[role="alert"]').filter({
    hasText: 'HTTP_NON_SUCCESS_STATUS',
  });
  const errorText = await errorAlert.innerText();
  assert(errorText.includes('429'));
  console.log('HTTP_401_429_RETURN_STRUCTURED_STATUS_ERRORS=true');

  await page.goto(origin + editorPath);
  await page.getByLabel('工作流编辑器').waitFor();
  inspector = await selectHttpNode(page);
  await inspector.locator('#node-config-http-url').fill('https://not-approved.invalid/echo');
  await inspector.getByRole('button', { name: '应用配置' }).click();
  await waitSaved(page);
  const deniedRunId = await createRun('denied-target');
  const denied = await terminal(deniedRunId);
  assert.equal(denied.status, 'failed');
  assert.equal(denied.error.code, 'HTTP_URL_NOT_ALLOWED');
  assert.equal(fixtureRequests.length, 3);
  console.log('UNAPPROVED_ORIGIN_REJECTED=true');

  await inspector.locator('#node-config-http-url').fill('https://fixture.agentflow.test/redirect');
  await inspector.getByRole('button', { name: '应用配置' }).click();
  await waitSaved(page);
  const redirectRunId = await createRun('redirect-check');
  const redirected = await terminal(redirectRunId);
  assert.equal(redirected.status, 'failed');
  assert.equal(redirected.error.code, 'HTTP_REDIRECT_BLOCKED');
  assert.equal(fixtureRequests.length, 4);
  assert.equal(fixtureRequests[3].url, '/redirect?source=redirect-check');
  assert.equal(internalRedirectRequests, 0);
  console.log('REDIRECT_BLOCKED_WITHOUT_INTERNAL_FOLLOW=true');

  console.log('HTTP_FORM_AND_RUN_ACCEPTANCE=PASS');
} finally {
  if (browser) await browser.close();
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const exited = once(worker, 'exit');
    worker.kill('SIGTERM');
    await exited;
  }
  fixture.closeAllConnections();
  fixture.close();
  web.closeAllConnections();
  web.close();
  await app.close();
}
