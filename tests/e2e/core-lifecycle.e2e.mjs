/**
 * Stage 7B Full-Stack End-to-End Verification Suite
 *
 * Exercises the real production-built stack without any paid external model:
 *   Isolated PostgreSQL (agentflow_e2e_test) + Isolated Redis (DB 14)
 *   + Real NestJS API (apps/api/dist/main.js)
 *   + Real Node Worker (apps/worker/dist/main.js, LLM_PROVIDER=mock)
 *   + Production Frontend Bundle (apps/web/dist)
 *   + Real Chrome/Chromium via CDP
 *
 * Covered lifecycle & high-risk branches:
 *   1. Isolated DB migrate deploy + idempotent seed (executed twice)
 *   2. Register user & workspace bootstrap
 *   3. Create Application & Workflow
 *   4. Save Start -> Template -> End draft, assert 409 stale-revision conflict, verify canvas UI in Chrome
 *   5. Execute real run via BullMQ/Worker and verify ordered SSE stream frames through run.completed
 *   6. Inspect run in Chrome RunDebugPage and verify rendered worker output
 *   7. Publish immutable version v1, configure default-private WebApp (verify unauthenticated denial),
 *      issue one-time API token, invoke via x-api-key through real Worker, verify audit log & WebApp UI
 */

import * as http from 'node:http';
import * as net from 'node:net';
import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const requireFromDb = createRequire(resolve(ROOT, 'packages/database/package.json'));
const { Client: PgClient } = requireFromDb('pg');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function parseArgs(argv) {
  const args = { out: '' };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i];
  }
  return args;
}

function loadDotEnvIfPresent() {
  const envPath = resolve(ROOT, '.env');
  if (!existsSync(envPath)) return {};
  const result = {};
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/u);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) result[key] = val;
  }
  return result;
}

function assert(condition, message) {
  if (!condition) throw new Error(`E2E Assertion Failed: ${message}`);
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

function resolveIsolatedUrls(baseEnv) {
  const rawDb =
    process.env.E2E_DATABASE_URL ||
    process.env.DB_TEST_URL ||
    baseEnv.DB_TEST_URL ||
    process.env.DATABASE_URL ||
    baseEnv.DATABASE_URL;
  if (!rawDb) {
    throw new Error('E2E_DATABASE_URL or DB_TEST_URL (or .env) is required.');
  }
  const dbUrl = new URL(rawDb);
  if (!['localhost', '127.0.0.1', '::1'].includes(dbUrl.hostname)) {
    throw new Error(`Refusing non-loopback E2E database host: ${dbUrl.hostname}`);
  }
  dbUrl.pathname = '/agentflow_e2e_test';

  const rawRedis =
    process.env.E2E_REDIS_URL ||
    process.env.REDIS_TEST_URL ||
    baseEnv.REDIS_TEST_URL ||
    process.env.REDIS_URL ||
    baseEnv.REDIS_URL;
  if (!rawRedis) {
    throw new Error('E2E_REDIS_URL or REDIS_TEST_URL (or .env) is required.');
  }
  const redisUrl = new URL(rawRedis);
  if (!['localhost', '127.0.0.1', '::1'].includes(redisUrl.hostname)) {
    throw new Error(`Refusing non-loopback E2E Redis host: ${redisUrl.hostname}`);
  }
  redisUrl.pathname = '/14';

  const jwtSecret =
    process.env.AUTH_JWT_SECRET ||
    baseEnv.AUTH_JWT_SECRET ||
    'agentflow-e2e-local-jwt-secret-minimum-32-bytes';

  return {
    databaseUrl: dbUrl.toString(),
    redisUrl: redisUrl.toString(),
    jwtSecret,
  };
}

async function ensureIsolatedDatabase(databaseUrl) {
  const target = new URL(databaseUrl);
  const dbName = decodeURIComponent(target.pathname.replace(/^\//u, ''));
  assert(dbName === 'agentflow_e2e_test', `Unexpected E2E database name: ${dbName}`);
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';
  adminUrl.searchParams.delete('schema');
  const client = new PgClient({
    connectionString: adminUrl.toString(),
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  try {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (existing.rowCount === 0) {
      await client.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

function runSyncOrThrow(cmd, args, options, label) {
  const res = spawnSync(cmd, args, { stdio: 'pipe', encoding: 'utf8', ...options });
  if (res.error) throw new Error(`${label} failed to spawn: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(
      `${label} exited with code ${res.status}\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`,
    );
  }
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_EXECUTABLE,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    'Chrome/Chromium executable not found. Set CHROME_EXECUTABLE to a valid browser binary.',
  );
}

class CdpSession {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolveOpen, rejectOpen) => {
      this.ws.addEventListener('open', resolveOpen, { once: true });
      this.ws.addEventListener('error', rejectOpen, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        `Browser eval exception: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`,
      );
    }
    return result.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function launchChrome(chromePath) {
  const userDataDir = resolve(os.tmpdir(), `agentflow-7b-e2e-chrome-${Date.now()}`);
  mkdirSync(userDataDir, { recursive: true });
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1440,900',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
  ];
  if (process.platform === 'linux') {
    args.push('--no-sandbox', '--disable-dev-shm-usage');
  }
  args.push('about:blank');

  const proc = spawn(chromePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const wsBrowserUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(
      () => rejectUrl(new Error('Timed out waiting for Chrome DevTools')),
      20_000,
    );
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/u);
      if (match?.[1]) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });

  const port = new URL(wsBrowserUrl).port;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page');
  if (!pageTarget?.webSocketDebuggerUrl) throw new Error('Chrome page target not found.');
  return { proc, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

async function waitForCondition(fn, description, timeoutMs = 20_000, intervalMs = 120) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? ` (last error: ${lastError.message})` : ''}`,
  );
}

function startWebProxyServer(distDir, apiPort, webPort) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${webPort}`);
    if (url.pathname.startsWith('/api/')) {
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: apiPort,
          path: req.url,
          method: req.method,
          headers: {
            ...req.headers,
            host: `127.0.0.1:${apiPort}`,
          },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on('error', (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'E2E_PROXY_ERROR', message: err.message }));
        }
      });
      req.pipe(proxyReq);
      return;
    }

    const relPath = url.pathname === '/' ? '/index.html' : url.pathname;
    let filePath = resolve(distDir, `.${relPath}`);
    if (!filePath.startsWith(distDir) || !existsSync(filePath)) {
      filePath = join(distDir, 'index.html');
    }
    const content = readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
    });
    res.end(content);
  });

  return new Promise((resolveServer) => {
    server.listen(webPort, '127.0.0.1', () => resolveServer(server));
  });
}

async function apiJson(origin, path, options = {}) {
  const headers = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.origin !== false ? { Origin: origin } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
  };
  const response = await fetch(`${origin}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, headers: response.headers, body: json };
}

async function consumeSseUntilTerminal(origin, path, token, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events = [];
  try {
    const response = await fetch(`${origin}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'text/event-stream',
      },
      signal: controller.signal,
    });
    assert(response.status === 200, `SSE stream returned HTTP ${response.status}`);
    assert(
      /^text\/event-stream/i.test(response.headers.get('content-type') ?? ''),
      `Unexpected SSE content-type: ${response.headers.get('content-type')}`,
    );
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx = buffer.indexOf('\n\n');
      while (idx !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        idx = buffer.indexOf('\n\n');
        let id = '';
        let eventName = '';
        let data = '';
        for (const line of block.split(/\r?\n/u)) {
          if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (data) {
          const parsed = JSON.parse(data);
          events.push({ id, event: eventName, data: parsed });
          if (['run.completed', 'run.failed', 'run.canceled'].includes(parsed.type)) {
            controller.abort();
            return events;
          }
        }
      }
    }
    return events;
  } catch (err) {
    if (err?.name === 'AbortError' && events.some((e) => e.data?.type === 'run.completed')) {
      return events;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const startedAt = Date.now();
  const dotEnv = loadDotEnvIfPresent();
  const { databaseUrl, redisUrl, jwtSecret } = resolveIsolatedUrls(dotEnv);
  const queuePrefix = `agentflow_e2e_${randomUUID().replaceAll('-', '').slice(0, 12)}`;

  const apiDistEntry = resolve(ROOT, 'apps/api/dist/main.js');
  const workerDistEntry = resolve(ROOT, 'apps/worker/dist/main.js');
  const webDistDir = resolve(ROOT, 'apps/web/dist');
  assert(existsSync(apiDistEntry), 'apps/api/dist/main.js missing. Run `pnpm build` first.');
  assert(existsSync(workerDistEntry), 'apps/worker/dist/main.js missing. Run `pnpm build` first.');
  assert(
    existsSync(join(webDistDir, 'index.html')),
    'apps/web/dist missing. Run `pnpm build` first.',
  );

  const steps = [];
  const recordStep = async (name, fn) => {
    const t0 = Date.now();
    const detail = await fn();
    const durationMs = Date.now() - t0;
    steps.push({ name, status: 'PASS', durationMs, ...(detail ? { detail } : {}) });
    console.log(`[E2E PASS] ${name} (${durationMs} ms)`);
    return detail;
  };

  let apiProc = null;
  let workerProc = null;
  let chromeProc = null;
  let webServer = null;
  let cdp = null;
  const apiLogs = [];
  const workerLogs = [];

  try {
    // 1. Isolated DB creation, migration and idempotent seed
    await recordStep('isolated-db-migrate-and-idempotent-seed', async () => {
      await ensureIsolatedDatabase(databaseUrl);
      const dbDir = resolve(ROOT, 'packages/database');
      const prismaCli = resolve(dbDir, 'node_modules/prisma/build/index.js');
      const tsxCli = resolve(ROOT, 'node_modules/tsx/dist/cli.mjs');
      const dbEnv = {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: databaseUrl,
        DIRECT_URL: databaseUrl,
      };
      runSyncOrThrow(
        process.execPath,
        [prismaCli, 'migrate', 'deploy'],
        { cwd: dbDir, env: dbEnv },
        'prisma migrate deploy',
      );
      runSyncOrThrow(
        process.execPath,
        [tsxCli, 'scripts/seed.ts'],
        { cwd: dbDir, env: dbEnv },
        'seed #1',
      );
      runSyncOrThrow(
        process.execPath,
        [tsxCli, 'scripts/seed.ts'],
        { cwd: dbDir, env: dbEnv },
        'seed #2 (idempotency)',
      );
      return { database: 'agentflow_e2e_test', seedRuns: 2 };
    });

    // 2. Boot real API, Worker, Web static proxy and Chrome
    const apiPort = await getFreePort();
    const webPort = await getFreePort();
    const origin = `http://127.0.0.1:${webPort}`;

    const serviceEnv = {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(apiPort),
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      REDIS_URL: redisUrl,
      AUTH_JWT_SECRET: jwtSecret,
      WEB_ORIGIN: origin,
      RUN_QUEUE_PREFIX: queuePrefix,
      LLM_PROVIDER: 'mock',
      LLM_API_KEY: '',
      LLM_PROFILE_ID: 'default',
      LLM_DEFAULT_MODEL: 'mock-e2e-v1',
      DOCUMENT_EMBEDDING_PROVIDER: 'mock',
      WORKER_NAME: 'e2e-worker',
    };

    await recordStep('boot-real-api-worker-web-chrome', async () => {
      webServer = await startWebProxyServer(webDistDir, apiPort, webPort);
      apiProc = spawn(process.execPath, [apiDistEntry], {
        cwd: resolve(ROOT, 'apps/api'),
        env: serviceEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      apiProc.stdout.on('data', (c) => apiLogs.push(c.toString('utf8')));
      apiProc.stderr.on('data', (c) => apiLogs.push(c.toString('utf8')));

      workerProc = spawn(process.execPath, [workerDistEntry], {
        cwd: resolve(ROOT, 'apps/worker'),
        env: serviceEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      workerProc.stdout.on('data', (c) => workerLogs.push(c.toString('utf8')));
      workerProc.stderr.on('data', (c) => workerLogs.push(c.toString('utf8')));

      await waitForCondition(
        async () => {
          const res = await fetch(`${origin}/api/health/ready`);
          if (!res.ok) return false;
          const body = await res.json();
          return body?.status === 'ok';
        },
        'API readiness',
        25_000,
      );

      const chromePath = findChromeBinary();
      const chrome = await launchChrome(chromePath);
      chromeProc = chrome.proc;
      cdp = new CdpSession(chrome.pageWsUrl);
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      return { apiPort, webPort, queuePrefix };
    });

    // 3. Register fresh E2E user via real browser UI so refresh cookie is bound in Chrome
    const suffix = randomUUID().slice(0, 8);
    const email = `e2e-${suffix}@example.test`;
    const password = `E2ePass!${suffix}`;
    const displayName = `E2E User ${suffix}`;

    let accessToken = '';
    let workspaceId = '';
    await recordStep('browser-register-and-workspace-bootstrap', async () => {
      await cdp.send('Page.navigate', { url: `${origin}/register` });
      await waitForCondition(
        () => cdp.eval(`Boolean(document.querySelector('form button[type="submit"]'))`),
        'register page form',
      );
      const authResult = await cdp.eval(`(async () => {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: ${JSON.stringify(email)},
            password: ${JSON.stringify(password)},
            confirmPassword: ${JSON.stringify(password)},
            displayName: ${JSON.stringify(displayName)}
          })
        });
        const body = await res.json();
        if (res.status === 201 && body?.accessToken && body?.user) {
          window.localStorage.setItem(
            'agentflow.auth.session',
            JSON.stringify({
              token: body.accessToken,
              expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
              user: body.user,
            }),
          );
        }
        return { status: res.status, body };
      })()`);
      assert(
        authResult.status === 201,
        `Register expected 201, got ${authResult.status}: ${JSON.stringify(authResult.body)}`,
      );
      accessToken = authResult.body.accessToken;
      assert(typeof accessToken === 'string' && accessToken.length > 20, 'Missing accessToken');

      const wsRes = await apiJson(origin, '/api/workspaces', { token: accessToken });
      assert(
        wsRes.status === 200 && Array.isArray(wsRes.body) && wsRes.body.length >= 1,
        'Workspace list empty',
      );
      workspaceId = wsRes.body[0].id;
      return { email, workspaceId };
    });

    // 4. Create Application & Workflow
    let applicationId = '';
    let workflowId = '';
    const workflowName = `E2E 全链路流程 ${suffix}`;
    await recordStep('create-application-and-workflow', async () => {
      const appRes = await apiJson(origin, `/api/workspaces/${workspaceId}/applications`, {
        method: 'POST',
        token: accessToken,
        body: { name: `E2E 应用 ${suffix}`, description: 'Stage 7B automated lifecycle' },
      });
      assert(appRes.status === 201, `Create app failed: ${appRes.status}`);
      applicationId = appRes.body.id;

      const wfRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/applications/${applicationId}/workflows`,
        {
          method: 'POST',
          token: accessToken,
          body: { name: workflowName, description: 'Start -> Template -> End' },
        },
      );
      assert(wfRes.status === 201, `Create workflow failed: ${wfRes.status}`);
      workflowId = wfRes.body.id;
      assert(
        wfRes.body.draftRevision === 1,
        `Expected initial draftRevision 1, got ${wfRes.body.draftRevision}`,
      );
      return { applicationId, workflowId };
    });

    // 5. Edit workflow draft, verify 409 optimistic-lock rejection, verify real Chrome canvas rendering
    const definition = {
      schemaVersion: '1.0',
      workflowId,
      inputs: {
        type: 'object',
        properties: {
          subject: { type: 'string', title: '主题' },
        },
        required: ['subject'],
        additionalProperties: false,
      },
      outputs: { type: 'object', properties: {}, required: [], additionalProperties: true },
      nodes: [
        {
          id: 'start',
          type: 'core.start',
          definitionVersion: 1,
          config: { name: '开始', summary: '工作流入口' },
        },
        {
          id: 'tpl',
          type: 'core.template',
          definitionVersion: 1,
          config: {
            name: '模板渲染',
            summary: '渲染问候',
            template: 'Hello, {{start.output.subject}}!',
          },
        },
        {
          id: 'end',
          type: 'core.end',
          definitionVersion: 1,
          config: {
            name: '结束',
            summary: '工作流结果出口',
            resultTemplate: '{{tpl.output.text}}',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', sourcePort: 'output', target: 'tpl', targetPort: 'input' },
        { id: 'e2', source: 'tpl', sourcePort: 'output', target: 'end', targetPort: 'input' },
      ],
      settings: { timeoutMs: 30_000, maxSteps: 20 },
    };
    const layout = {
      layoutVersion: 1,
      viewport: { x: 40, y: 40, zoom: 1 },
      positions: {
        start: { x: 80, y: 120 },
        tpl: { x: 360, y: 120 },
        end: { x: 640, y: 120 },
      },
    };

    await recordStep('edit-draft-optimistic-lock-and-verify-canvas-ui', async () => {
      const saveRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/draft`,
        {
          method: 'PUT',
          token: accessToken,
          body: { expectedRevision: 1, definition, layout },
        },
      );
      assert(
        saveRes.status === 200 && saveRes.body.revision === 2,
        `Save draft failed: ${saveRes.status}`,
      );

      // High-risk branch: stale revision must return 409 Conflict
      const conflictRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/draft`,
        {
          method: 'PUT',
          token: accessToken,
          body: { expectedRevision: 1, definition, layout },
        },
      );
      assert(
        conflictRes.status === 409,
        `Expected 409 stale revision conflict, got ${conflictRes.status}`,
      );

      // Open real Vue Flow editor in Chrome and verify all 3 nodes rendered
      await cdp.send('Page.navigate', {
        url: `${origin}/workflows/${workflowId}/editor?workspaceId=${workspaceId}`,
      });
      await waitForCondition(
        () => cdp.eval(`document.querySelectorAll('.vue-flow__node').length === 3`),
        '3 rendered Vue Flow nodes on editor page',
      );
      const editorSummary = await cdp.eval(`({
        nodeCount: document.querySelectorAll('.vue-flow__node').length,
        hasWorkflowName: document.body.innerText.includes(${JSON.stringify(workflowName)}),
        hasSavedState: document.body.innerText.includes('已保存') || document.body.innerText.includes('修订 2')
      })`);
      assert(editorSummary.hasWorkflowName, 'Editor page missing workflow name');
      assert(editorSummary.hasSavedState, 'Editor page missing saved status badge');
      return { revision: 2, conflictStatus: conflictRes.status, ...editorSummary };
    });

    // 6. Trigger real Run -> Worker execution -> SSE stream verification
    let runId = '';
    const expectedOutputText = 'Hello, AgentFlow E2E!';
    await recordStep('run-workflow-via-worker-and-verify-sse-stream', async () => {
      const runRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/runs`,
        {
          method: 'POST',
          token: accessToken,
          headers: { 'Idempotency-Key': `e2e-run-${suffix}` },
          body: { draftRevision: 2, input: { subject: 'AgentFlow E2E' } },
        },
      );
      assert(
        runRes.status === 202,
        `Create run expected 202, got ${runRes.status}: ${JSON.stringify(runRes.body)}`,
      );
      runId = runRes.body.runId;

      const sseEvents = await consumeSseUntilTerminal(
        origin,
        `/api/workspaces/${workspaceId}/runs/${runId}/stream?cursorRunId=${runId}`,
        accessToken,
      );
      const types = sseEvents.map((e) => e.data?.type);
      assert(
        types.includes('run.completed'),
        `SSE did not reach run.completed; got ${types.join(', ')}`,
      );
      assert(types.includes('node.completed'), 'SSE missing node.completed event');
      for (let i = 1; i < sseEvents.length; i += 1) {
        assert(
          sseEvents[i].data.seq > sseEvents[i - 1].data.seq,
          `Non-monotonic SSE seq: ${sseEvents[i - 1].data.seq} -> ${sseEvents[i].data.seq}`,
        );
      }
      return { runId, sseEventCount: sseEvents.length, finalEvent: types.at(-1) };
    });

    // 7. Verify RunDebugPage in Chrome (snapshot, timeline, lazy DebugJson output)
    await recordStep('verify-run-debug-page-in-chrome', async () => {
      await cdp.send('Page.navigate', {
        url: `${origin}/runs?workspaceId=${workspaceId}&runId=${runId}`,
      });
      await waitForCondition(
        () =>
          cdp.eval(
            `Boolean(document.querySelector('.run-debug')) && document.body.innerText.includes('成功') && document.querySelectorAll('.timeline li, .virtual-timeline-item').length > 0`,
          ),
        'RunDebugPage succeeded state and timeline',
      );
      // Expand the final output DebugJson panel and assert real worker-rendered output
      await cdp.eval(`(() => {
        const summaries = [...document.querySelectorAll('details.debug-json summary')];
        for (const s of summaries) s.click();
      })()`);
      await waitForCondition(
        () => cdp.eval(`document.body.innerText.includes(${JSON.stringify(expectedOutputText)})`),
        'rendered final output text in DebugJson',
      );
      const timelineItems = await cdp.eval(
        `document.querySelectorAll('.timeline li, .virtual-timeline-item').length`,
      );
      return { runId, timelineItems, matchedOutput: expectedOutputText };
    });

    // 8. Publish immutable version v1, configure default-private WebApp, verify access denial,
    //    issue one-time API token, invoke via x-api-key through real Worker, verify audit log & UI
    await recordStep('publish-version-private-webapp-api-token-and-audit', async () => {
      const pubRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/publish`,
        {
          method: 'POST',
          token: accessToken,
          body: { expectedRevision: 2 },
        },
      );
      assert(
        pubRes.status === 201 && pubRes.body.versionNumber === 1,
        `Publish failed: ${pubRes.status}`,
      );
      const versionId = pubRes.body.id;

      const slug = `e2e-app-${suffix}`;
      const upsertRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/published-app`,
        {
          method: 'PUT',
          token: accessToken,
          body: {
            workflowVersionId: versionId,
            name: `E2E 已发布应用 ${suffix}`,
            slug,
            uiMode: 'form',
            accessMode: 'private',
            inputConfig: [{ name: 'subject', label: '主题', type: 'string', required: true }],
          },
        },
      );
      assert(
        upsertRes.status === 200,
        `Upsert published app failed: ${upsertRes.status}: ${JSON.stringify(upsertRes.body)}`,
      );

      // High-risk negative branch: unauthenticated access to private WebApp must hide input config and deny invocation (401/403)
      const anonDescribe = await apiJson(origin, `/api/published-apps/${slug}`, { origin: false });
      assert(
        anonDescribe.status === 200 &&
          anonDescribe.body?.accessMode === 'private' &&
          Array.isArray(anonDescribe.body?.inputConfig) &&
          anonDescribe.body.inputConfig.length === 0,
        `Expected private WebApp descriptor to hide inputConfig when unauthenticated, got ${anonDescribe.status}: ${JSON.stringify(anonDescribe.body)}`,
      );
      const anonInvoke = await apiJson(origin, `/api/published-apps/${slug}/runs`, {
        method: 'POST',
        body: { input: { subject: 'Unauthorized' } },
      });
      assert(
        [401, 403].includes(anonInvoke.status),
        `Expected 401/403 for unauthenticated private WebApp invoke, got ${anonInvoke.status}`,
      );

      // Issue one-time API token
      const tokenRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/published-app/tokens`,
        {
          method: 'POST',
          token: accessToken,
          body: { name: 'e2e-ci-token' },
        },
      );
      assert(tokenRes.status === 201, `Create API token failed: ${tokenRes.status}`);
      const apiToken = tokenRes.body.plainToken;
      assert(
        typeof apiToken === 'string' && apiToken.startsWith('af_app_'),
        `Invalid plaintext API token: ${JSON.stringify(tokenRes.body)}`,
      );

      // Invoke published app via x-api-key without Origin (server-to-server @AllowApiTokenOrigin)
      const invokeRes = await apiJson(origin, `/api/published-apps/${slug}/runs`, {
        method: 'POST',
        origin: false,
        headers: {
          'x-api-key': apiToken,
          'Idempotency-Key': `e2e-pub-${suffix}`,
        },
        body: { input: { subject: 'Published WebApp' } },
      });
      assert(
        invokeRes.status === 202,
        `Published app invoke expected 202, got ${invokeRes.status}: ${JSON.stringify(invokeRes.body)}`,
      );
      const publishedRunId = invokeRes.body.runId;

      // Poll published run status until real Worker completes it
      const finalPubRun = await waitForCondition(async () => {
        const statusRes = await apiJson(
          origin,
          `/api/published-apps/${slug}/runs/${publishedRunId}`,
          { origin: false, headers: { 'x-api-key': apiToken } },
        );
        if (statusRes.status !== 200) return false;
        return statusRes.body?.status === 'succeeded' ? statusRes.body : false;
      }, 'published WebApp run completion via Worker');

      // Verify invocation audit log persisted
      const auditRes = await apiJson(
        origin,
        `/api/workspaces/${workspaceId}/workflows/${workflowId}/published-app/audit-logs`,
        { token: accessToken },
      );
      assert(
        auditRes.status === 200 &&
          Array.isArray(auditRes.body.items) &&
          auditRes.body.items.length >= 1,
        'Published app audit log missing invocation entry',
      );

      // Verify standalone published WebApp page loads in Chrome for authenticated workspace member
      await cdp.send('Page.navigate', { url: `${origin}/apps/${slug}` });
      await waitForCondition(
        () =>
          cdp.eval(
            `document.body.innerText.includes(${JSON.stringify(`E2E 已发布应用 ${suffix}`)})`,
          ),
        'Published WebApp UI rendering',
      );

      return {
        versionNumber: 1,
        slug,
        anonDescribeStatus: anonDescribe.status,
        anonInvokeStatus: anonInvoke.status,
        publishedRunId,
        publishedRunStatus: finalPubRun.status,
        auditEntries: auditRes.body.items.length,
      };
    });

    const summary = {
      status: 'PASS',
      totalDurationMs: Date.now() - startedAt,
      measuredAt: new Date().toISOString(),
      steps,
    };
    const jsonText = JSON.stringify(summary, null, 2);
    if (args.out) {
      const outPath = resolve(ROOT, args.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${jsonText}\n`, 'utf8');
    }
    console.log('\n=== Stage 7B E2E Summary ===');
    console.log(jsonText);
  } catch (error) {
    console.error('\n[E2E FAIL]', error instanceof Error ? error.stack || error.message : error);
    if (apiLogs.length) {
      console.error('\n--- Recent API Logs ---\n' + apiLogs.join('').slice(-3000));
    }
    if (workerLogs.length) {
      console.error('\n--- Recent Worker Logs ---\n' + workerLogs.join('').slice(-3000));
    }
    console.error('\nReproduce command: pnpm test:e2e');
    process.exitCode = 1;
  } finally {
    cdp?.close();
    chromeProc?.kill();
    apiProc?.kill();
    workerProc?.kill();
    if (webServer) {
      await new Promise((r) => webServer.close(r));
    }
  }
}

main();
