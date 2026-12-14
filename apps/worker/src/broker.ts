import { setTimeout as delay } from 'node:timers/promises';
import { createPrismaClient } from '@agentflow/database';
import {
  createDocumentIndexConsumer,
  createDocumentIndexProducer,
  createRunConsumer,
  createRunProducer,
  runQueueSettings,
} from '@agentflow/run-queue';
import type { PrismaClient } from '@agentflow/database';
import { processRun } from './process-run.js';
import { runEventChannel } from '@agentflow/event-protocol';
import { loadLlmProfile } from './llm/config.js';
import { SafeHttpClient, loadSafeHttpSettings } from './http/safe-http-client.js';
import { expirePendingApprovals } from './agent/approval-persistence.js';
import { describeDispatchScanError } from './dispatch-scan-diagnostics.js';
import { processDocumentIndex } from './ingestion/document-index-processor.js';

const scanDelayMs = 1_000;
const redispatchDelayMs = 5_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const documentIndexActiveStatuses = ['parsing', 'chunking', 'embedding', 'indexing'] as const;

async function recoverDispatch(
  db: PrismaClient,
  enqueue: (id: string) => Promise<void>,
  eventChannel: string,
  publish: (channel: string, message: string) => Promise<void>,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    let stage = 'database_clock';
    try {
      const clocks = await db.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
      const now = clocks[0]?.now;
      if (!now) throw new Error('Database clock query returned no row.');
      stage = 'approval_expiry_scan';
      await expirePendingApprovals(db, (runId) => {
        void publish(eventChannel, runId).catch(() => undefined);
      });
      stage = 'due_run_query';
      const rows = await db.workflowRun.findMany({
        where: {
          nextDispatchAt: { lte: now },
          OR: [{ status: 'queued' }, { status: 'running', leaseExpiresAt: { lte: now } }],
        },
        orderBy: [{ nextDispatchAt: 'asc' }, { id: 'asc' }],
        take: 32,
        select: { id: true, nextDispatchAt: true },
      });
      for (const row of rows) {
        if (signal.aborted) break;
        stage = 'dispatch_reservation';
        const reserved = await db.workflowRun.updateMany({
          where: { id: row.id, nextDispatchAt: row.nextDispatchAt },
          data: { nextDispatchAt: new Date(now.getTime() + redispatchDelayMs) },
        });
        if (reserved.count) {
          stage = 'queue_enqueue';
          await enqueue(row.id);
        }
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'worker.run_dispatch_scan_failed',
          stage,
          retryAfterMs: scanDelayMs,
          ...describeDispatchScanError(error),
        }),
      );
    }
    await delay(scanDelayMs, undefined, { signal }).catch(() => undefined);
  }
}

async function recoverIndexDispatch(
  db: PrismaClient,
  enqueue: (id: string) => Promise<void>,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    try {
      const clocks = await db.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
      const now = clocks[0]?.now;
      if (!now) throw new Error('Database clock query returned no row.');
      const rows = await db.documentIndexVersion.findMany({
        where: {
          nextDispatchAt: { lte: now },
          OR: [
            { status: 'queued' },
            { status: { in: [...documentIndexActiveStatuses] }, leaseExpiresAt: { lte: now } },
          ],
        },
        orderBy: [{ nextDispatchAt: 'asc' }, { id: 'asc' }],
        take: 32,
        select: { id: true, status: true, nextDispatchAt: true, leaseExpiresAt: true },
      });
      for (const row of rows) {
        if (signal.aborted || !row.nextDispatchAt) break;
        const reserved = await db.documentIndexVersion.updateMany({
          where: {
            id: row.id,
            status: row.status,
            nextDispatchAt: row.nextDispatchAt,
            ...(row.status === 'queued' ? {} : { leaseExpiresAt: row.leaseExpiresAt }),
          },
          data: { nextDispatchAt: new Date(now.getTime() + 5_000) },
        });
        if (reserved.count) await enqueue(row.id);
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'worker.document_index_dispatch_scan_failed',
          retryAfterMs: 1_000,
          ...describeDispatchScanError(error),
        }),
      );
    }
    await delay(1_000, undefined, { signal }).catch(() => undefined);
  }
}

export async function openBroker(options: { httpClient?: SafeHttpClient } = {}) {
  const settings = runQueueSettings();
  const concurrency = Number(process.env.RUN_WORKER_CONCURRENCY ?? '1');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new Error('RUN_WORKER_CONCURRENCY must be an integer from 1 through 8.');
  }
  const indexConcurrency = Number(process.env.DOCUMENT_INDEX_WORKER_CONCURRENCY ?? '1');
  if (!Number.isInteger(indexConcurrency) || indexConcurrency < 1 || indexConcurrency > 4) {
    throw new Error('DOCUMENT_INDEX_WORKER_CONCURRENCY must be an integer from 1 through 4.');
  }
  const db = createPrismaClient();
  try {
    await db.$queryRaw`SELECT 1`;
  } catch (error) {
    await db.$disconnect();
    throw error;
  }
  const llmProfile = loadLlmProfile();
  const indexProducer = createDocumentIndexProducer(settings, () =>
    console.warn('Document index queue connection error.'),
  );
  const indexConsumer = createDocumentIndexConsumer(
    settings,
    async (job) => {
      if (
        job.name !== 'index' ||
        job.data?.version !== 1 ||
        typeof job.data.indexVersionId !== 'string' ||
        job.id !== job.data.indexVersionId ||
        !uuid.test(job.data.indexVersionId)
      ) {
        throw new Error('Invalid document index job.');
      }
      try {
        await processDocumentIndex(db, job.data, { environment: process.env });
      } catch (error) {
        // BullMQ stores the thrown message in Redis, so never pass database errors through.
        console.error(
          JSON.stringify({
            event: 'worker.document_index_processing_failed',
            indexVersionId: job.data.indexVersionId,
            ...describeDispatchScanError(error),
          }),
        );
        throw new Error('Document index processing infrastructure failure.', { cause: error });
      }
    },
    indexConcurrency,
  );
  indexConsumer.worker.on('error', () =>
    console.warn('Document index worker encountered a broker error.'),
  );
  indexConsumer.worker.on('failed', (job) =>
    console.warn(
      JSON.stringify({
        event: 'worker.document_index_job_failed',
        indexVersionId: job && uuid.test(job.id ?? '') ? job.id : undefined,
      }),
    ),
  );
  indexConsumer.worker.on('stalled', (id) =>
    console.warn(
      JSON.stringify({
        event: 'worker.document_index_job_stalled',
        indexVersionId: uuid.test(id) ? id : undefined,
      }),
    ),
  );
  const httpClient = options.httpClient ?? new SafeHttpClient(loadSafeHttpSettings());
  const producer = createRunProducer(settings, () =>
    console.warn('Run dispatch Redis connection error.'),
  );
  const consumer = createRunConsumer(
    settings,
    async (job) => {
      if (
        job.name !== 'execute' ||
        job.data?.version !== 1 ||
        typeof job.data.runId !== 'string' ||
        job.id !== job.data.runId ||
        !uuid.test(job.data.runId)
      ) {
        throw new Error('Invalid workflow run job.');
      }
      try {
        await processRun(
          db,
          job.data.runId,
          llmProfile,
          () => {
            void producer
              .publish(runEventChannel(settings.prefix), job.data.runId)
              .catch(() => undefined);
          },
          httpClient,
        );
      } catch (error) {
        // BullMQ stores the thrown message in Redis, so never pass database errors through.
        const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
        const issue =
          record.issue && typeof record.issue === 'object'
            ? (record.issue as Record<string, unknown>)
            : {};
        const rawCode =
          typeof issue.code === 'string'
            ? issue.code
            : typeof record.code === 'string'
              ? record.code
              : undefined;
        const safeCode = rawCode && /^[A-Z0-9_]{1,100}$/.test(rawCode) ? rawCode : undefined;
        console.error(
          JSON.stringify({
            event: 'worker.run_processing_failed',
            runId: job.data.runId,
            errorName:
              error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(error.name)
                ? error.name
                : 'UnknownError',
            ...(safeCode ? { code: safeCode } : {}),
          }),
        );
        throw new Error('Run processing infrastructure failure.', {
          // BullMQ persists only the public message; retain the error locally for diagnostics.
          cause: error,
        });
      }
    },
    concurrency,
  );
  consumer.worker.on('error', () => console.warn('Run worker encountered a broker error.'));
  consumer.worker.on('failed', (job) =>
    console.warn(
      JSON.stringify({
        event: 'worker.job_failed',
        runId: job && uuid.test(job.id ?? '') ? job.id : undefined,
      }),
    ),
  );
  consumer.worker.on('stalled', (id) =>
    console.warn(
      JSON.stringify({ event: 'worker.job_stalled', runId: uuid.test(id) ? id : undefined }),
    ),
  );
  const shutdown = new AbortController();
  let scan: Promise<void> | undefined;
  let indexScan: Promise<void> | undefined;
  return {
    async work() {
      scan = recoverDispatch(
        db,
        producer.enqueue,
        runEventChannel(settings.prefix),
        (channel, message) => producer.publish(channel, message),
        shutdown.signal,
      );
      indexScan = recoverIndexDispatch(db, indexProducer.enqueue, shutdown.signal);
      await Promise.all([consumer.worker.run(), indexConsumer.worker.run()]);
    },
    async close() {
      shutdown.abort();
      try {
        await Promise.allSettled([consumer.close(), indexConsumer.close()]);
      } finally {
        await Promise.all([scan, indexScan]);
        try {
          await Promise.allSettled([producer.close(), indexProducer.close()]);
        } finally {
          await db.$disconnect();
        }
      }
    },
  };
}
