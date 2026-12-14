/**
 * Deterministic Stage 7A benchmark fixtures:
 * - 100 nodes + 150 edges layered DAG workflow (valid WorkflowDefinition + layout)
 * - 1,000 sequential RunEvents (protocolVersion: 1)
 * - Long structured log payload (~240 KB, 5,000 log lines)
 */

export const BENCH_WORKSPACE_ID = '7a000000-0000-4000-8000-000000000001';
export const BENCH_WORKFLOW_ID = '7a000000-0000-4000-8000-000000000002';
export const BENCH_APP_ID = '7a000000-0000-4000-8000-000000000003';
export const BENCH_RUN_ID = '7a000000-0000-4000-8000-000000000004';
export const BENCH_USER_ID = '7a000000-0000-4000-8000-000000000005';

export function buildLargeWorkflowFixture(nodeCount = 100, edgeCount = 150) {
  if (nodeCount < 10) throw new Error('nodeCount must be >= 10');
  const nodes = [];
  const positions = {};

  // Node 0: Start
  nodes.push({
    id: 'start',
    type: 'core.start',
    definitionVersion: 1,
    config: { name: 'Start' },
  });
  positions.start = { x: 40, y: 360 };

  // Middle nodes: 98 Template nodes laid out in 10 columns x ~10 rows
  const middleCount = nodeCount - 2;
  const cols = 10;
  for (let i = 1; i <= middleCount; i += 1) {
    const id = `tpl-${String(i).padStart(3, '0')}`;
    const col = Math.floor((i - 1) / 10);
    const row = (i - 1) % 10;
    nodes.push({
      id,
      type: 'core.template',
      definitionVersion: 1,
      config: {
        name: `处理节点 ${i}`,
        template:
          i <= 10
            ? `批次 ${i}: {{start.output.message}}`
            : `汇总 ${i}: {{tpl-${String(i - 10).padStart(3, '0')}.output.text}}`,
      },
    });
    positions[id] = { x: 340 + col * 290, y: 40 + row * 120 };
  }

  // Final node: End
  const lastMidId = `tpl-${String(middleCount).padStart(3, '0')}`;
  nodes.push({
    id: 'end',
    type: 'core.end',
    definitionVersion: 1,
    config: {
      name: 'End',
      resultTemplate: `{{${lastMidId}.output.text}}`,
    },
  });
  positions.end = { x: 340 + cols * 290, y: 360 };

  // Build acyclic directed edges deterministically up to exact edgeCount (150)
  const edges = [];
  const edgeKeys = new Set();
  const addEdge = (source, target) => {
    const key = `${source}->${target}`;
    if (edgeKeys.has(key) || source === target) return false;
    edgeKeys.add(key);
    edges.push({
      id: `edge-${String(edges.length + 1).padStart(3, '0')}`,
      source,
      sourcePort: 'output',
      target,
      targetPort: 'input',
    });
    return true;
  };

  // Spine: start -> first column (10 edges)
  for (let i = 1; i <= Math.min(10, middleCount); i += 1) {
    addEdge('start', `tpl-${String(i).padStart(3, '0')}`);
  }
  // Forward column-to-column links (88 edges)
  for (let i = 11; i <= middleCount; i += 1) {
    addEdge(`tpl-${String(i - 10).padStart(3, '0')}`, `tpl-${String(i).padStart(3, '0')}`);
  }
  // Connect last column to end (up to 10 edges -> total ~108)
  for (let i = Math.max(1, middleCount - 9); i <= middleCount; i += 1) {
    addEdge(`tpl-${String(i).padStart(3, '0')}`, 'end');
  }
  // Add deterministic forward cross-links (strictly increasing index -> guaranteed DAG) until edgeCount
  for (let i = 1; i <= middleCount - 11 && edges.length < edgeCount; i += 1) {
    const targetIdx = i + 11;
    if (targetIdx <= middleCount) {
      addEdge(`tpl-${String(i).padStart(3, '0')}`, `tpl-${String(targetIdx).padStart(3, '0')}`);
    }
  }
  for (let i = 1; i <= middleCount - 12 && edges.length < edgeCount; i += 1) {
    const targetIdx = i + 12;
    if (targetIdx <= middleCount) {
      addEdge(`tpl-${String(i).padStart(3, '0')}`, `tpl-${String(targetIdx).padStart(3, '0')}`);
    }
  }

  return {
    definition: {
      schemaVersion: '1.0',
      workflowId: BENCH_WORKFLOW_ID,
      inputs: {
        type: 'object',
        required: ['message'],
        properties: { message: { type: 'string' } },
        additionalProperties: false,
      },
      outputs: { type: 'object', properties: {}, additionalProperties: true },
      nodes,
      edges,
      settings: { timeoutMs: 30_000, maxSteps: 100 },
    },
    layout: {
      layoutVersion: 1,
      positions,
      viewport: { x: 0, y: 0, zoom: 0.75 },
    },
  };
}

export function buildStreamEventsFixture(eventCount = 1000, nodeIds = []) {
  const baseTs = Date.UTC(2026, 11, 15, 0, 0, 0);
  const pool =
    nodeIds.length > 0
      ? nodeIds
      : Array.from({ length: 100 }, (_, i) =>
          i === 0 ? 'start' : i === 99 ? 'end' : `tpl-${String(i).padStart(3, '0')}`,
        );

  const events = [];
  events.push({
    runId: BENCH_RUN_ID,
    seq: 1,
    protocolVersion: 1,
    type: 'run.queued',
    timestamp: new Date(baseTs).toISOString(),
    payload: { attempt: 0 },
  });
  events.push({
    runId: BENCH_RUN_ID,
    seq: 2,
    protocolVersion: 1,
    type: 'run.started',
    timestamp: new Date(baseTs + 10).toISOString(),
    payload: { attempt: 1 },
  });

  const bodyCount = Math.max(0, eventCount - 3);
  for (let i = 0; i < bodyCount; i += 1) {
    const seq = i + 3;
    const nodeId = pool[Math.floor(i / 2) % pool.length];
    const isStart = i % 2 === 0;
    events.push({
      runId: BENCH_RUN_ID,
      seq,
      protocolVersion: 1,
      type: isStart ? 'node.started' : 'node.completed',
      timestamp: new Date(baseTs + 20 + i * 5).toISOString(),
      payload: { attempt: 1, nodeId },
    });
  }

  events.push({
    runId: BENCH_RUN_ID,
    seq: eventCount,
    protocolVersion: 1,
    type: 'run.completed',
    timestamp: new Date(baseTs + 20 + bodyCount * 5 + 10).toISOString(),
    payload: { attempt: 1 },
  });
  return events;
}

export function buildLongLogPayloadFixture(lineCount = 5000) {
  const entries = [];
  for (let i = 1; i <= lineCount; i += 1) {
    entries.push({
      line: i,
      level: i % 50 === 0 ? 'warn' : 'info',
      step: `node-exec-${String((i % 100) + 1).padStart(3, '0')}`,
      message: `Execution trace entry #${i}: verified variable binding and downstream output propagation.`,
      durationMs: (i % 37) + 1,
    });
  }
  return {
    summary: `Long execution trace with ${lineCount} structured log records`,
    lineCount,
    entries,
  };
}
