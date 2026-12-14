import * as http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const root = process.cwd();
process.loadEnvFile(join(root, '.env'));
const database = new URL(process.env.DB_TEST_URL);
const redis = new URL(process.env.REDIS_TEST_URL);
const local = (url) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
assert(local(database) && database.pathname === '/agentflow_test');
assert(local(redis) && redis.pathname === '/15');
Object.assign(process.env, {
  DATABASE_URL: database.href,
  DIRECT_URL: database.href,
  REDIS_URL: redis.href,
  RUN_QUEUE_PREFIX: 'af3er-chrome-' + randomUUID(),
  NODE_ENV: 'test',
  LLM_PROVIDER: 'mock',
  LLM_PROFILE_ID: 'default',
  LLM_DEFAULT_MODEL: 'fixture-model',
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
const providerGate = Promise.withResolvers();
const releaseProvider = providerGate.resolve;
let providerRequests = 0;
const provider = http.createServer(async (req, res) => {
  req.resume();
  await once(req, 'end');
  providerRequests++;
  await providerGate.promise;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      model: 'fixture-model',
      choices: [{ message: { content: 'Controlled browser result' }, finish_reason: 'stop' }],
    }),
  );
});
const upstreamModel = await listen(provider);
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
  const request = async (path, method, body, token) => {
    const response = await fetch(origin + '/api' + path, {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert(response.ok, method + ' ' + path + ' HTTP ' + response.status);
    return response.json();
  };
  async function account(displayName) {
    const email = 'workspace-chrome-' + randomUUID() + '@example.test';
    const password = 'test-' + randomUUID();
    const session = await request('/auth/register', 'POST', {
      email,
      password,
      confirmPassword: password,
      displayName,
    });
    const [space] = await request('/workspaces', 'GET', undefined, session.accessToken);
    return { email, password, id: session.user.id, space, token: session.accessToken };
  }
  const editor = await account('Default workspace');
  const owner = await account('Secondary workspace');
  await db.workspaceMember.create({
    data: {
      workspaceId: owner.space.id,
      userId: editor.id,
      role: 'editor',
    },
  });
  async function makeRun(owner, model) {
    const api = (path, method, body) => request(path, method, body, owner.token);
    const workspace = '/workspaces/' + owner.space.id;
    const application = await api(workspace + '/applications', 'POST', {
      name: '3E-R Chrome fixture',
    });
    const wf = await api(workspace + '/applications/' + application.id + '/workflows', 'POST', {
      name: model ? 'Secondary LLM' : 'Default workflow',
    });
    const definition = createEmptyWorkflowDefinition(wf.id);
    definition.inputs = {
      type: 'object',
      required: ['message'],
      properties: { message: { type: 'string' } },
      additionalProperties: false,
    };
    definition.nodes = [
      { id: 'start', type: 'core.start', definitionVersion: 1, config: { name: 'Start' } },
      ...(model
        ? [
            {
              id: 'llm',
              type: 'core.llm',
              definitionVersion: 1,
              config: {
                name: 'LLM',
                modelProfileId: 'default',
                prompt: '{{start.output.message}}',
                maxTokens: 16,
              },
            },
          ]
        : []),
      {
        id: 'end',
        type: 'core.end',
        definitionVersion: 1,
        config: {
          name: 'End',
          resultTemplate: model ? '{{llm.output.text}}' : '{{start.output.message}}',
        },
      },
    ];
    definition.edges = definition.nodes.slice(1).map((node, i) => ({
      id: 'edge-' + i,
      source: definition.nodes[i].id,
      sourcePort: 'output',
      target: node.id,
      targetPort: 'input',
    }));
    const workflow = workspace + '/workflows/' + wf.id;
    await api(workflow + '/draft', 'PUT', {
      expectedRevision: 1,
      definition,
      layout: createEmptyWorkflowLayout(),
    });
    return await api(workflow + '/runs', 'POST', { input: { message: 'Chrome' } });
  }
  const first = await makeRun(editor, false);
  const second = await makeRun(owner, true);
  const firstPath = '/runs?workspaceId=' + editor.space.id + '&runId=' + first.runId;
  const secondPath = '/runs?workspaceId=' + owner.space.id + '&runId=' + second.runId;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE,
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  async function signIn(tab, credentials, path) {
    await tab.goto(origin + path);
    await tab.locator('input[type=email]').fill(credentials.email);
    await tab.locator('input[type=password]').fill(credentials.password);
    await tab.getByRole('button', { name: '登录', exact: true }).click();
    await tab.waitForURL(origin + path, { timeout: 12_000 });
  }
  const selector = (tab) => tab.getByRole('combobox', { name: '切换工作空间' });
  async function assertRunView(tab, status) {
    const snapshot = tab.getByLabel('执行快照画布');
    await snapshot.getByText('只读', { exact: true }).waitFor();
    await snapshot
      .locator('.workflow-node')
      .filter({ hasText: 'LLM' })
      .locator('[data-status=' + status + ']')
      .waitFor();
    const sequences = await tab
      .getByLabel('运行时间线')
      .locator('ol.timeline li button[aria-label^="回放到事件 "]')
      .evaluateAll((buttons) =>
        buttons.map((button) =>
          Number(button.getAttribute('aria-label').replace('回放到事件 ', '')),
        ),
      );
    assert(sequences.length > 0, 'Run timeline should contain persisted events');
    assert.deepEqual(
      sequences,
      [...sequences].sort((a, b) => a - b),
    );
  }
  await signIn(page, editor, '/runs');
  assert.equal(await selector(page).inputValue(), editor.space.id);
  await selector(page).selectOption(owner.space.id);
  const refreshResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === 'GET' &&
      url.pathname === '/api/workspaces/' + owner.space.id + '/runs'
    );
  });
  await page.getByRole('button', { name: '刷新列表', exact: true }).click();
  assert.equal((await refreshResponse).status(), 200);
  await page.getByRole('link', { name: /Secondary LLM/ }).click();
  await page.waitForURL(origin + secondPath);
  const runRequests = [];
  page.on('request', (outgoing) => {
    const url = new URL(outgoing.url());
    if (url.pathname.startsWith('/api/') && url.pathname.includes('/runs'))
      runRequests.push({ path: url.pathname, method: outgoing.method() });
  });

  worker = spawn(process.execPath, ['dist/main.js'], {
    cwd: join(root, 'apps/worker'),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      LLM_PROVIDER: 'openai-compatible',
      LLM_BASE_URL: upstreamModel + '/v1',
      LLM_ALLOWED_ORIGINS: upstreamModel,
      LLM_TEST_LOOPBACK: '1',
      LLM_API_KEY: 'test-fixture-' + randomUUID(),
      LLM_REQUEST_TIMEOUT_MS: '20000',
    },
  });
  const llm = page.locator('.workflow-node').filter({ hasText: 'core.llm' });
  await llm.locator('[data-status=running]').waitFor({ timeout: 15000 });
  await assertRunView(page, 'running');
  await page.reload();
  assert.equal(page.url(), origin + secondPath);
  await llm.locator('[data-status=running]').waitFor({ timeout: 12000 });
  await assertRunView(page, 'running');
  assert.equal(await selector(page).inputValue(), owner.space.id);
  await page.waitForFunction(() =>
    document.querySelector('.timeline')?.textContent.includes('LLM'),
  );
  assert.equal(providerRequests, 1);
  releaseProvider();
  await llm.locator('[data-status=succeeded]').waitFor({ timeout: 15000 });
  await assertRunView(page, 'succeeded');
  await page.reload();
  assert.equal(page.url(), origin + secondPath);
  await llm.locator('[data-status=succeeded]').waitFor();
  await assertRunView(page, 'succeeded');
  assert.equal(await selector(page).inputValue(), owner.space.id);
  await page.getByRole('button', { name: 'LLM', exact: true }).last().click();
  await page.getByText('实际输出', { exact: true }).click();
  await page
    .locator('pre')
    .filter({ hasText: 'Controlled browser result', visible: true })
    .waitFor();
  const expectedPrefix = '/api/workspaces/' + owner.space.id + '/runs';
  assert(
    runRequests.every(({ path, method }) => path.startsWith(expectedPrefix) && method === 'GET'),
  );
  for (const suffix of ['', '/snapshot', '/nodes', '/events', '/stream'])
    assert(
      runRequests.some(({ path }) => path === expectedPrefix + '/' + second.runId + suffix),
      'Missing authorized read ' + suffix,
    );
  assert.equal(await db.workflowRun.count({ where: { workspaceId: owner.space.id } }), 1);
  assert.equal(await db.llmCall.count({ where: { runId: second.runId } }), 1);
  assert.equal(providerRequests, 1);
  console.log('SECONDARY_RUNNING_AND_TERMINAL_REFRESH=true; SCOPED_READS_ONLY=true');

  const other = await context.newPage();
  await other.goto(origin + firstPath);
  await other.getByRole('heading', { name: '执行时间线' }).waitFor();
  await other.reload();
  await other.getByRole('heading', { name: '执行时间线' }).waitFor();
  assert.equal(await selector(other).inputValue(), editor.space.id);
  assert.equal(await selector(page).inputValue(), owner.space.id);
  assert.equal(page.url(), origin + secondPath);

  await page.goto(origin + firstPath);
  await page.getByRole('heading', { name: '执行时间线' }).waitFor();
  await page.goBack();
  await llm.locator('[data-status=succeeded]').waitFor();
  assert.equal(await selector(page).inputValue(), owner.space.id);
  await page.goForward();
  await page.getByRole('heading', { name: '执行时间线' }).waitFor();
  assert.equal(await selector(page).inputValue(), editor.space.id);
  console.log('DEFAULT_REFRESH_AND_TAB_ISOLATION=true; BACK_FORWARD=true');

  await db.workspaceMember.update({
    where: { workspaceId_userId: { workspaceId: owner.space.id, userId: editor.id } },
    data: { role: 'viewer' },
  });
  await page.goto(origin + secondPath);
  await page.getByRole('heading', { name: '执行时间线' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '取消运行', exact: true }).count(), 0);
  const spare = await request(
    '/workspaces',
    'POST',
    { name: 'Browser fixture spare' },
    owner.token,
  );
  await db.workspaceMember.update({
    where: { workspaceId_userId: { workspaceId: owner.space.id, userId: editor.id } },
    data: { workspaceId: spare.id },
  });
  const afterReload = [];
  let reloaded = false;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) reloaded = true;
  });
  page.on('request', (outgoing) => {
    const path = new URL(outgoing.url()).pathname;
    if (reloaded && path.startsWith('/api/') && path.includes('/runs')) afterReload.push(path);
  });
  await page.reload();
  await page.getByText('当前无法访问链接指定的工作空间。', { exact: false }).waitFor();
  assert.equal(reloaded, true);
  assert.deepEqual(afterReload, []);
  assert.equal(await selector(page).inputValue(), '');
  assert.equal(page.url(), origin + secondPath);
  assert.equal(await page.getByRole('heading', { name: '执行时间线' }).count(), 0);
  assert.equal(providerRequests, 1);
  console.log('REVOKED_WORKSPACE_BLOCKS_ALL_RUN_READS=true; VIEWER_READS_HISTORY=true');
} finally {
  releaseProvider();
  if (browser) await browser.close();
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const exited = once(worker, 'exit');
    worker.kill('SIGTERM');
    await exited;
  }
  provider.closeAllConnections();
  provider.close();
  web.closeAllConnections();
  web.close();
  await app.close();
}
