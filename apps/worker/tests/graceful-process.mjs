import { runWorker } from '../dist/runtime.js';

const controller = new AbortController();
process.once('message', () => controller.abort('integration shutdown'));
try {
  await runWorker(controller.signal, 'integration-graceful', (entry) => process.send?.(entry));
} finally {
  process.disconnect?.();
}
