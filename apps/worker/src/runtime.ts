import { EVENT_PROTOCOL_VERSION } from '@agentflow/event-protocol';
import { WORKFLOW_SCHEMA_VERSION } from '@agentflow/workflow-schema';
import { openBroker } from './broker.js';

export interface WorkerLogEntry {
  event: 'worker.started' | 'worker.stopped';
  workerName: string;
  nodeVersion: string;
  workflowSchemaVersion: string;
  eventProtocolVersion: number;
  reason?: string;
}

export type WorkerLogger = (entry: WorkerLogEntry) => void;

export async function runWorker(
  signal: AbortSignal,
  workerName: string,
  logger: WorkerLogger = (entry) => console.info(JSON.stringify(entry)),
  connect: typeof openBroker = openBroker,
): Promise<void> {
  const broker = await connect();
  logger({
    event: 'worker.started',
    workerName,
    nodeVersion: process.version,
    workflowSchemaVersion: WORKFLOW_SCHEMA_VERSION,
    eventProtocolVersion: EVENT_PROTOCOL_VERSION,
  });

  let onAbort: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    onAbort = resolve;
  });
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (!signal.aborted) await Promise.race([broker.work(), stopped]);
  } finally {
    signal.removeEventListener('abort', onAbort);
    await broker.close();
  }

  logger({
    event: 'worker.stopped',
    workerName,
    nodeVersion: process.version,
    workflowSchemaVersion: WORKFLOW_SCHEMA_VERSION,
    eventProtocolVersion: EVENT_PROTOCOL_VERSION,
    reason: typeof signal.reason === 'string' ? signal.reason : 'shutdown requested',
  });
}
