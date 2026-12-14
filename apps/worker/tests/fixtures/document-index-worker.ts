import { createInterface } from 'node:readline';
import { createPrismaClient } from '@agentflow/database';
import { createDocumentIndexConsumer, runQueueSettings } from '@agentflow/run-queue';
import { processDocumentIndex } from '../../src/ingestion/document-index-processor.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const db = createPrismaClient();
const settings = runQueueSettings();
const consumer = createDocumentIndexConsumer(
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
    await processDocumentIndex(db, job.data, { environment: process.env });
  },
  1,
);

let closing: Promise<void> | undefined;
async function close() {
  closing ??= (async () => {
    await consumer.close();
    await db.$disconnect();
  })();
  await closing;
}

const input = createInterface({ input: process.stdin });
input.on('line', (line) => {
  if (line === 'shutdown') {
    void close().then(() => {
      input.close();
      process.exitCode = 0;
    });
  }
});

try {
  await db.$queryRaw`SELECT 1`;
  await consumer.worker.waitUntilReady();
  console.log('document-index-worker-ready');
  void consumer.worker.run().catch(() => {
    process.exitCode = 1;
    void close();
  });
} catch {
  process.exitCode = 1;
  await close();
}
