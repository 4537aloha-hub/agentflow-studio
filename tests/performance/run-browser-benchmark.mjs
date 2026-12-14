/**
 * Stage 7A Reproducible Real-Chrome Performance Benchmark
 *
 * Serves the production-built `apps/web/dist` alongside an in-process mock API
 * that feeds fixed deterministic fixtures:
 *  - 100 nodes + 150 edges WorkflowEditorPage benchmark (load, node select, 60-step drag, 30-step pan/zoom)
 *  - 1,000 SSE RunEvents + 1,000-row Timeline + 5,000-line Long Log RunDebugPage benchmark
 *
 * Usage:
 *   node tests/performance/run-browser-benchmark.mjs --label baseline --out docs/testing/perf-7a/baseline.json
 */

import * as http from 'node:http';
import * as os from 'node:os';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import {
  BENCH_APP_ID,
  BENCH_RUN_ID,
  BENCH_USER_ID,
  BENCH_WORKFLOW_ID,
  BENCH_WORKSPACE_ID,
  buildLargeWorkflowFixture,
  buildLongLogPayloadFixture,
  buildStreamEventsFixture,
} from './benchmark-fixtures.mjs';

function parseArgs(argv) {
  const args = { label: 'run', out: '' };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--label' && argv[i + 1]) args.label = argv[++i];
    else if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i];
  }
  return args;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(values) {
  if (!values.length) return { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    count: values.length,
    avgMs: Number(avg.toFixed(2)),
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_EXECUTABLE,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('Chrome/Edge executable not found.');
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function startBenchmarkServer(distDir, fixture, events1000, longLog) {
  const nowIso = '2026-12-15T00:00:00.000Z';
  const nodeIds = fixture.definition.nodes.map((n) => n.id);
  const nodeRunSummaries = fixture.definition.nodes.map((n, index) => ({
    id: `nr-${String(index + 1).padStart(3, '0')}`,
    nodeId: n.id,
    nodeType: n.type,
    attempt: 1,
    status: 'succeeded',
    startedAt: nowIso,
    finishedAt: nowIso,
    durationMs: (index % 25) + 5,
    errorCode: null,
    safeErrorMessage: null,
  }));

  let sseDeliveredCount = 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;

    if (path.startsWith('/api/')) {
      const json = (status, body) => {
        const text = JSON.stringify(body);
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(text),
        });
        res.end(text);
      };

      if (path === '/api/health/ready' || path === '/api/health') {
        return json(200, { status: 'ok', dependencies: { postgres: true, redis: true } });
      }
      if (path === '/api/auth/refresh' || path === '/api/auth/login') {
        return json(200, {
          accessToken: 'bench-access-token',
          user: { id: BENCH_USER_ID, email: 'bench@example.test', displayName: 'Perf Bench' },
        });
      }
      if (path === '/api/workspaces') {
        return json(200, [
          {
            id: BENCH_WORKSPACE_ID,
            name: '7A 性能压测空间',
            slug: 'perf-7a',
            createdAt: nowIso,
            role: 'owner',
          },
        ]);
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/workflows/${BENCH_WORKFLOW_ID}`) {
        return json(200, {
          id: BENCH_WORKFLOW_ID,
          workspaceId: BENCH_WORKSPACE_ID,
          applicationId: BENCH_APP_ID,
          name: '7A 100节点150边压测流',
          description: '100 nodes / 150 edges benchmark',
          status: 'draft',
          draftRevision: 1,
          draftSchemaVersion: '1.0',
          createdAt: nowIso,
          updatedAt: nowIso,
          application: { id: BENCH_APP_ID, name: '7A 压测应用', archivedAt: null },
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/workflows/${BENCH_WORKFLOW_ID}/draft`) {
        if (req.method === 'PUT') {
          return json(200, {
            workflowId: BENCH_WORKFLOW_ID,
            revision: 2,
            schemaVersion: '1.0',
            definition: fixture.definition,
            layout: fixture.layout,
            updatedAt: nowIso,
            updatedBy: BENCH_USER_ID,
          });
        }
        return json(200, {
          workflowId: BENCH_WORKFLOW_ID,
          revision: 1,
          schemaVersion: '1.0',
          definition: fixture.definition,
          layout: fixture.layout,
          updatedAt: nowIso,
          updatedBy: BENCH_USER_ID,
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/datasets`) {
        return json(200, { items: [], page: 1, pageSize: 20, total: 0 });
      }
      if (
        path === `/api/workspaces/${BENCH_WORKSPACE_ID}/workflows/${BENCH_WORKFLOW_ID}/versions`
      ) {
        return json(200, { items: [], page: 1, pageSize: 20, total: 0 });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/runs`) {
        return json(200, {
          items: [
            {
              runId: BENCH_RUN_ID,
              workspaceId: BENCH_WORKSPACE_ID,
              workflowId: BENCH_WORKFLOW_ID,
              workflowVersionId: null,
              snapshotRevision: 1,
              executionAttempt: 1,
              status: 'succeeded',
              createdAt: nowIso,
              startedAt: nowIso,
              finishedAt: nowIso,
              cancelRequestedAt: null,
              snapshotId: BENCH_RUN_ID,
              workflow: { name: '7A 100节点150边压测流' },
              createdBy: { id: BENCH_USER_ID, displayName: 'Perf Bench' },
              result: [{ nodeId: 'end', value: 'benchmark-ok' }],
              error: null,
            },
          ],
          page: 1,
          pageSize: 10,
          total: 1,
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/runs/${BENCH_RUN_ID}`) {
        const isStreamingPhase =
          url.searchParams.get('streamMode') === '1' || sseDeliveredCount === 0;
        return json(200, {
          runId: BENCH_RUN_ID,
          workspaceId: BENCH_WORKSPACE_ID,
          workflowId: BENCH_WORKFLOW_ID,
          workflowVersionId: null,
          snapshotRevision: 1,
          executionAttempt: 1,
          status: isStreamingPhase ? 'running' : 'succeeded',
          createdAt: nowIso,
          startedAt: nowIso,
          finishedAt: isStreamingPhase ? null : nowIso,
          cancelRequestedAt: null,
          snapshotId: BENCH_RUN_ID,
          workflow: { name: '7A 100节点150边压测流' },
          createdBy: { id: BENCH_USER_ID, displayName: 'Perf Bench' },
          result: [{ nodeId: 'end', value: 'benchmark-ok' }],
          error: null,
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/runs/${BENCH_RUN_ID}/snapshot`) {
        return json(200, {
          runId: BENCH_RUN_ID,
          workflowId: BENCH_WORKFLOW_ID,
          snapshotSchemaVersion: '1.0',
          snapshotRevision: 1,
          snapshotHash: '7a'.repeat(32),
          definition: fixture.definition,
          layout: fixture.layout,
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/runs/${BENCH_RUN_ID}/stream`) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        // Burst 1,000 real SSE events in 10 chunks of 100 events (5ms apart) to stress stream handling.
        let cursor = 0;
        const chunkSize = 100;
        const sendChunk = () => {
          if (res.writableEnded) return;
          let frame = '';
          const end = Math.min(events1000.length, cursor + chunkSize);
          for (let i = cursor; i < end; i += 1) {
            const ev = events1000[i];
            frame += `id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
          }
          res.write(frame);
          cursor = end;
          if (cursor >= events1000.length) {
            sseDeliveredCount += 1;
            res.end();
          } else {
            setTimeout(sendChunk, 5);
          }
        };
        sendChunk();
        return;
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/runs/${BENCH_RUN_ID}/events`) {
        const afterSeq = Number(url.searchParams.get('afterSeq') ?? '0');
        // Return the full 1,000-event batch on initial cursor to stress timeline DOM & scrolling.
        const slice = events1000.filter((ev) => ev.seq > afterSeq);
        const nextAfterSeq = slice.length ? slice[slice.length - 1].seq : afterSeq;
        return json(200, {
          items: slice,
          nextAfterSeq,
          hasMore: false,
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/runs/${BENCH_RUN_ID}/nodes`) {
        const nodeIdParam = url.searchParams.get('nodeId');
        if (nodeIdParam) {
          const matched = nodeRunSummaries.find((item) => item.nodeId === nodeIdParam);
          return json(200, {
            items: [
              {
                id: matched?.id ?? 'nr-inspect',
                nodeId: nodeIdParam,
                nodeType: matched?.nodeType ?? 'core.template',
                attempt: 1,
                status: 'succeeded',
                startedAt: nowIso,
                finishedAt: nowIso,
                durationMs: matched?.durationMs ?? 18,
                errorCode: null,
                safeErrorMessage: null,
                hasInput: true,
                hasOutput: true,
                input: longLog,
                output: longLog,
                llmCall: null,
                agentSteps: [],
              },
            ],
            page: 1,
            pageSize: 1,
            total: 1,
          });
        }
        const page = Number(url.searchParams.get('page') ?? '1');
        const pageSize = Number(url.searchParams.get('pageSize') ?? '50');
        const start = (page - 1) * pageSize;
        return json(200, {
          items: nodeRunSummaries.slice(start, start + pageSize),
          page,
          pageSize,
          total: nodeRunSummaries.length,
        });
      }
      if (path.startsWith(`/api/workspaces/${BENCH_WORKSPACE_ID}/runs/${BENCH_RUN_ID}/nodes/`)) {
        const nodeId = decodeURIComponent(path.split('/').pop() ?? 'start');
        return json(200, {
          id: 'nr-inspect',
          nodeId,
          nodeType: nodeIds.includes(nodeId) ? 'core.template' : 'core.start',
          attempt: 1,
          status: 'succeeded',
          startedAt: nowIso,
          finishedAt: nowIso,
          durationMs: 18,
          errorCode: null,
          safeErrorMessage: null,
          hasInput: true,
          hasOutput: true,
          input: longLog,
          output: longLog,
          llmCall: null,
          agentSteps: [],
        });
      }
      if (path === `/api/workspaces/${BENCH_WORKSPACE_ID}/approvals`) {
        return json(200, { items: [], page: 1, pageSize: 20, total: 0 });
      }
      return json(200, { items: [], total: 0 });
    }

    // Serve built static assets with SPA fallback
    const safePath = path === '/' ? '/index.html' : path;
    let filePath = resolve(distDir, `.${safePath}`);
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
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveServer({
        server,
        origin: `http://127.0.0.1:${addr.port}`,
        resetSse: () => {
          sseDeliveredCount = 0;
        },
      });
    });
  });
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
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Evaluation failed');
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function launchChrome(chromePath) {
  const userDataDir = resolve(os.tmpdir(), `agentflow-7a-chrome-${Date.now()}`);
  mkdirSync(userDataDir, { recursive: true });
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--enable-precise-memory-info',
      '--window-size=1440,900',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const wsBrowserUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timeout = setTimeout(
      () => rejectUrl(new Error('Timed out waiting for Chrome DevTools')),
      15_000,
    );
    let stderrBuf = '';
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match?.[1]) {
        clearTimeout(timeout);
        resolveUrl(match[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timeout);
      rejectUrl(new Error(`Chrome exited early (${code}): ${stderrBuf}`));
    });
  });

  const debugPort = new URL(wsBrowserUrl).port;
  const versionInfo = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page');
  if (!pageTarget?.webSocketDebuggerUrl) throw new Error('No page target found.');
  return { proc, versionInfo, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

async function waitForSelector(cdp, selector, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await cdp.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for selector: ${selector}`);
}

async function main() {
  const args = parseArgs(process.argv);
  const root = process.cwd();
  const distDir = resolve(root, 'apps/web/dist');
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error('apps/web/dist not found. Run pnpm --filter @agentflow/web build first.');
  }

  const fixture = buildLargeWorkflowFixture(100, 150);
  const events1000 = buildStreamEventsFixture(
    1000,
    fixture.definition.nodes.map((n) => n.id),
  );
  const longLog = buildLongLogPayloadFixture(5000);
  const longLogBytes = Buffer.byteLength(JSON.stringify(longLog), 'utf8');

  const { server, origin, resetSse } = await startBenchmarkServer(
    distDir,
    fixture,
    events1000,
    longLog,
  );
  const chromePath = findChromeBinary();
  const { proc: chromeProc, versionInfo, pageWsUrl } = await launchChrome(chromePath);
  const cdp = new CdpSession(pageWsUrl);

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Install LongTask + rAF observer on every document load
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__perf7a = {
          longTasks: [],
          frames: [],
          recordingFrames: false,
          lastFrameTs: 0,
          startFrames() {
            this.frames = [];
            this.longTasks = [];
            this.recordingFrames = true;
            this.lastFrameTs = performance.now();
            const tick = (now) => {
              if (!this.recordingFrames) return;
              this.frames.push(now - this.lastFrameTs);
              this.lastFrameTs = now;
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          },
          stopFrames() {
            this.recordingFrames = false;
            return {
              frames: this.frames.slice(),
              longTaskCount: this.longTasks.length,
              longTaskTotalMs: Number(this.longTasks.reduce((s, t) => s + t, 0).toFixed(2)),
              longTaskMaxMs: this.longTasks.length ? Number(Math.max(...this.longTasks).toFixed(2)) : 0,
            };
          }
        };
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              window.__perf7a.longTasks.push(entry.duration);
            }
          }).observe({ type: 'longtask', buffered: true });
        } catch {}
      `,
    });

    // =========================================================================
    // SCENARIO 1: 100 nodes + 150 edges Canvas Editor (load, select, drag, zoom)
    // =========================================================================
    const editorUrl = `${origin}/workflows/${BENCH_WORKFLOW_ID}/editor?workspaceId=${BENCH_WORKSPACE_ID}`;
    const editorNavStart = Date.now();
    await cdp.send('Page.navigate', { url: editorUrl });
    await waitForSelector(cdp, '.vue-flow__node');
    await new Promise((r) => setTimeout(r, 800));
    const editorLoadMs = Date.now() - editorNavStart;

    const editorInitialStats = await cdp.eval(`({
      totalDomNodes: document.querySelectorAll('*').length,
      renderedFlowNodes: document.querySelectorAll('.vue-flow__node').length,
      renderedFlowEdges: document.querySelectorAll('.vue-flow__edge').length,
      usedHeapMB: performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null
    })`);

    // Measure interactive node click latency (10 selections)
    const selectLatencies = [];
    for (let i = 0; i < 10; i += 1) {
      const box = await cdp.eval(`(() => {
        const nodes = [...document.querySelectorAll('.vue-flow__node')];
        const target = nodes[${i} % nodes.length];
        if (!target) return null;
        const r = target.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (box && box.x > 0 && box.y > 0 && box.x < 1440 && box.y < 900) {
        const t0 = performance.now();
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: box.x,
          y: box.y,
          button: 'left',
          clickCount: 1,
        });
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: box.x,
          y: box.y,
          button: 'left',
          clickCount: 1,
        });
        await cdp.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
        selectLatencies.push(performance.now() - t0);
      }
    }

    // Measure 60-step node drag + 30-step wheel zoom/pan frame times & long tasks
    const dragBox = await cdp.eval(`(() => {
      const nodes = [...document.querySelectorAll('.vue-flow__node')];
      const target = nodes.find((el) => {
        const r = el.getBoundingClientRect();
        return r.left > 150 && r.right < 1200 && r.top > 120 && r.bottom < 780;
      });
      if (!target) return null;
      const r = target.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);

    await cdp.eval(`window.__perf7a.startFrames()`);
    const dragStepLatencies = [];
    if (dragBox) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: dragBox.x,
        y: dragBox.y,
        button: 'left',
        clickCount: 1,
      });
      for (let step = 1; step <= 60; step += 1) {
        const nx = dragBox.x + Math.sin(step / 6) * 80;
        const ny = dragBox.y + Math.cos(step / 6) * 50;
        const t0 = performance.now();
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: nx,
          y: ny,
          button: 'left',
          buttons: 1,
        });
        await cdp.eval(`new Promise((r) => requestAnimationFrame(r))`);
        dragStepLatencies.push(performance.now() - t0);
      }
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: dragBox.x,
        y: dragBox.y,
        button: 'left',
        clickCount: 1,
      });
    }

    for (let z = 0; z < 30; z += 1) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 700,
        y: 450,
        deltaX: 0,
        deltaY: z % 2 === 0 ? -90 : 90,
      });
      await cdp.eval(`new Promise((r) => requestAnimationFrame(r))`);
    }

    const dragFrameReport = await cdp.eval(`window.__perf7a.stopFrames()`);
    const editorPostHeap = await cdp.eval(
      `performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null`,
    );

    // =========================================================================
    // SCENARIO 2: 1,000 SSE RunEvents + 1,000-row Timeline + 5,000-line Long Log
    // =========================================================================
    resetSse();
    const debugUrl = `${origin}/runs?workspaceId=${BENCH_WORKSPACE_ID}&runId=${BENCH_RUN_ID}`;
    const debugNavStart = Date.now();
    await cdp.send('Page.navigate', { url: debugUrl });
    await waitForSelector(cdp, '.run-debug');
    await cdp.eval(`window.__perf7a.startFrames()`);
    // Wait until SSE burst of 1,000 events completes & terminal timeline renders
    await waitForSelector(cdp, '.timeline li, .virtual-timeline-item', 20_000);
    await new Promise((r) => setTimeout(r, 1200));
    const debugStreamReport = await cdp.eval(`window.__perf7a.stopFrames()`);
    const debugLoadMs = Date.now() - debugNavStart;

    const debugStats = await cdp.eval(`({
      totalDomNodes: document.querySelectorAll('*').length,
      timelineItemDomCount: document.querySelectorAll('.timeline li, .virtual-timeline-item').length,
      usedHeapMB: performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null
    })`);

    // Inspect a node to mount two 240 KB (5,000-line) DebugJson panels (collapsed first, then expanded)
    const inspectStart = performance.now();
    await cdp.eval(`(() => {
      const btn = document.querySelector('.timeline-node');
      if (btn) btn.click();
    })()`);
    await waitForSelector(cdp, '.debug-json');
    await cdp.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const inspectCollapsedMs = Number((performance.now() - inspectStart).toFixed(2));

    const preExpandDom = await cdp.eval(`document.querySelectorAll('.debug-json pre').length`);
    const expandStart = performance.now();
    await cdp.eval(`(() => {
      const summaries = [...document.querySelectorAll('.debug-json summary')];
      const target = summaries.find((el) => el.textContent?.includes('实际输出')) ?? summaries[0];
      if (target) target.click();
    })()`);
    await cdp.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const expandLongLogMs = Number((performance.now() - expandStart).toFixed(2));

    // Scroll timeline container 25 steps and measure frame times
    await cdp.eval(`window.__perf7a.startFrames()`);
    for (let s = 1; s <= 25; s += 1) {
      await cdp.eval(`(() => {
        const scroller = document.querySelector('.virtual-list, .timeline');
        if (scroller) scroller.scrollTop = ${s * 320};
      })()`);
      await cdp.eval(`new Promise((r) => requestAnimationFrame(r))`);
    }
    const timelineScrollReport = await cdp.eval(`window.__perf7a.stopFrames()`);
    const debugPostHeap = await cdp.eval(
      `performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null`,
    );

    const output = {
      label: args.label,
      measuredAt: new Date().toISOString(),
      environment: {
        platform: `${os.platform()} ${os.release()}`,
        cpu: os.cpus()[0]?.model?.trim() ?? 'unknown',
        cpuCores: os.cpus().length,
        totalRamGB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
        nodeVersion: process.version,
        browser: versionInfo.Browser,
        userAgent: versionInfo['User-Agent'],
        viewport: '1440x900',
      },
      fixtures: {
        nodes: fixture.definition.nodes.length,
        edges: fixture.definition.edges.length,
        streamEvents: events1000.length,
        longLogLines: longLog.lineCount,
        longLogBytes,
      },
      canvasEditor100x150: {
        loadMs: editorLoadMs,
        initialDomNodes: editorInitialStats.totalDomNodes,
        renderedFlowNodes: editorInitialStats.renderedFlowNodes,
        renderedFlowEdges: editorInitialStats.renderedFlowEdges,
        selectLatency: summarize(selectLatencies),
        dragStepLatency: summarize(dragStepLatencies),
        dragAndZoomFrames: {
          ...summarize(dragFrameReport.frames),
          over16msCount: dragFrameReport.frames.filter((f) => f > 16.7).length,
          over33msCount: dragFrameReport.frames.filter((f) => f > 33.3).length,
        },
        longTasks: {
          count: dragFrameReport.longTaskCount,
          totalMs: dragFrameReport.longTaskTotalMs,
          maxMs: dragFrameReport.longTaskMaxMs,
        },
        heapMB: {
          initial: editorInitialStats.usedHeapMB,
          afterInteraction: editorPostHeap,
        },
      },
      runDebug1000EventsLongLog: {
        loadAndSseBurstMs: debugLoadMs,
        streamFrames: {
          ...summarize(debugStreamReport.frames),
          over16msCount: debugStreamReport.frames.filter((f) => f > 16.7).length,
          over33msCount: debugStreamReport.frames.filter((f) => f > 33.3).length,
        },
        streamLongTasks: {
          count: debugStreamReport.longTaskCount,
          totalMs: debugStreamReport.longTaskTotalMs,
          maxMs: debugStreamReport.longTaskMaxMs,
        },
        domNodes: debugStats.totalDomNodes,
        timelineItemDomCount: debugStats.timelineItemDomCount,
        inspectCollapsedLongLogMs: inspectCollapsedMs,
        preRenderedLogPresWhileCollapsed: preExpandDom,
        expandLongLogMs,
        timelineScrollFrames: summarize(timelineScrollReport.frames),
        heapMB: {
          initial: debugStats.usedHeapMB,
          afterLogAndScroll: debugPostHeap,
        },
      },
    };

    const text = JSON.stringify(output, null, 2);
    if (args.out) {
      const outPath = resolve(root, args.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${text}\n`, 'utf8');
    }
    console.log(text);
  } finally {
    cdp.close();
    chromeProc.kill();
    await new Promise((r) => server.close(r));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
