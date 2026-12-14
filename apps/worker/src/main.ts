import { config as loadDotEnv } from 'dotenv';
import { runWorker } from './runtime.js';

loadDotEnv({ path: '../../.env' });

const workerName = process.env.WORKER_NAME?.trim() || 'agentflow-worker-local';
if (!/^[a-zA-Z0-9._-]{1,80}$/.test(workerName)) {
  throw new Error('WORKER_NAME must be 1–80 letters, numbers, dots, underscores, or hyphens.');
}

const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort('SIGINT'));
process.once('SIGTERM', () => shutdown.abort('SIGTERM'));

void runWorker(shutdown.signal, workerName).catch(() => {
  console.error(
    JSON.stringify({
      event: 'worker.failed',
      workerName,
      message: 'Worker failed to initialize or stopped unexpectedly.',
    }),
  );
  process.exitCode = 1;
});
