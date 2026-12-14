import { Queue, Worker } from 'bullmq';
import { setTimeout as delay } from 'node:timers/promises';
import { Redis } from 'ioredis';
import type { Job } from 'bullmq';

const queueName = 'workflow-runs-v1';
const jobName = 'execute';
export const RUN_MAX_ATTEMPTS = 3;
export const RUN_MAX_TIMEOUT_MS = 60_000;
export const RUN_LEASE_MS = 120_000;
const documentIndexQueueName = 'document-index-v1';
const documentIndexJobName = 'index';
export const DOCUMENT_INDEX_MAX_ATTEMPTS = 3;
export const DOCUMENT_INDEX_LEASE_MS = 180_000;

export interface RunJob {
  version: 1;
  runId: string;
}

export interface DocumentIndexJob {
  version: 1;
  indexVersionId: string;
}

export function runQueueSettings(environment: NodeJS.ProcessEnv = process.env) {
  const redisUrl = environment.REDIS_URL;
  const prefix = environment.RUN_QUEUE_PREFIX ?? 'agentflow';
  if (!redisUrl || !/^rediss?:\/\//.test(redisUrl))
    throw new Error('REDIS_URL must be a Redis URL.');
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(prefix)) throw new Error('Invalid RUN_QUEUE_PREFIX.');
  return { redisUrl, prefix };
}

export function createRunProducer(settings: ReturnType<typeof runQueueSettings>, warn: () => void) {
  const redis = new Redis(settings.redisUrl, {
    enableOfflineQueue: false,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    maxRetriesPerRequest: 1,
  });
  redis.on('error', () => {
    /* Queue operations surface connection failures to the caller. */
  });
  const queue = new Queue<RunJob>(queueName, { connection: redis, prefix: settings.prefix });
  queue.on('error', warn);
  return {
    async publish(channel: string, message: string) {
      await redis.publish(channel, message);
    },
    async enqueue(runId: string) {
      const timer = new AbortController();
      try {
        await Promise.race([
          queue.waitUntilReady(),
          delay(2_000, undefined, { signal: timer.signal }).then(() => {
            throw new Error('Run queue connection timed out.');
          }),
        ]);
      } finally {
        timer.abort();
      }
      await queue.add(
        jobName,
        { version: 1, runId },
        {
          jobId: runId,
          attempts: RUN_MAX_ATTEMPTS,
          backoff: { type: 'exponential', delay: 1_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    },
    async close() {
      try {
        await queue.close();
      } finally {
        redis.disconnect();
      }
    },
  };
}

export function createRunConsumer(
  settings: ReturnType<typeof runQueueSettings>,
  processRun: (job: Job<RunJob>) => Promise<void>,
  concurrency: number,
) {
  const redis = new Redis(settings.redisUrl, { maxRetriesPerRequest: null });
  redis.on('error', () => {
    /* Worker emits connection errors through its own lifecycle. */
  });
  const worker = new Worker<RunJob>(queueName, processRun, {
    connection: redis,
    prefix: settings.prefix,
    concurrency,
    autorun: false,
    lockDuration: RUN_LEASE_MS,
    stalledInterval: 10_000,
    maxStalledCount: 1,
  });
  return {
    worker,
    async close() {
      try {
        await worker.close();
      } finally {
        redis.disconnect();
      }
    },
  };
}

export function createDocumentIndexProducer(
  settings: ReturnType<typeof runQueueSettings>,
  warn: () => void,
) {
  const redis = new Redis(settings.redisUrl, {
    enableOfflineQueue: false,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    maxRetriesPerRequest: 1,
  });
  redis.on('error', () => {
    /* Queue operations surface connection failures to the caller. */
  });
  const queue = new Queue<DocumentIndexJob>(documentIndexQueueName, {
    connection: redis,
    prefix: settings.prefix,
  });
  queue.on('error', warn);
  return {
    async enqueue(indexVersionId: string) {
      const timer = new AbortController();
      try {
        await Promise.race([
          queue.waitUntilReady(),
          delay(2_000, undefined, { signal: timer.signal }).then(() => {
            throw new Error('Document index queue connection timed out.');
          }),
        ]);
      } finally {
        timer.abort();
      }
      await queue.add(
        documentIndexJobName,
        { version: 1, indexVersionId },
        {
          jobId: indexVersionId,
          attempts: DOCUMENT_INDEX_MAX_ATTEMPTS,
          backoff: { type: 'exponential', delay: 1_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    },
    async close() {
      try {
        await queue.close();
      } finally {
        redis.disconnect();
      }
    },
  };
}

export function createDocumentIndexConsumer(
  settings: ReturnType<typeof runQueueSettings>,
  processIndex: (job: Job<DocumentIndexJob>) => Promise<void>,
  concurrency: number,
) {
  const redis = new Redis(settings.redisUrl, { maxRetriesPerRequest: null });
  redis.on('error', () => {
    /* Worker emits connection errors through its own lifecycle. */
  });
  const worker = new Worker<DocumentIndexJob>(documentIndexQueueName, processIndex, {
    connection: redis,
    prefix: settings.prefix,
    concurrency,
    autorun: false,
    lockDuration: DOCUMENT_INDEX_LEASE_MS,
    stalledInterval: 10_000,
    maxStalledCount: 1,
  });
  return {
    worker,
    async close() {
      try {
        await worker.close();
      } finally {
        redis.disconnect();
      }
    },
  };
}
