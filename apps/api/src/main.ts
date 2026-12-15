import 'reflect-metadata';
import { bootstrapApi } from './app-factory.js';
import { sanitizeLogMessage } from './common/log-sanitizer.js';

bootstrapApi().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      event: 'api.start_failed',
      message: sanitizeLogMessage(
        error instanceof Error ? error.message : 'Unknown startup error.',
      ),
    }),
  );
  process.exitCode = 1;
});
