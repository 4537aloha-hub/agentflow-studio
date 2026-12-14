import 'reflect-metadata';
import { bootstrapApi } from './app-factory.js';

bootstrapApi().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      event: 'api.start_failed',
      message: error instanceof Error ? error.message : 'Unknown startup error.',
    }),
  );
  process.exitCode = 1;
});
