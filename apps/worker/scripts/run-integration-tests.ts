import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { config as loadDotEnv } from 'dotenv';
import { resolve } from 'node:path';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

if (process.env.NODE_ENV === 'production') {
  throw new Error('Worker integration tests are disabled when NODE_ENV=production.');
}

const testDatabaseUrl = process.env.DB_TEST_URL;
const redisTestUrl = process.env.REDIS_TEST_URL;
if (!testDatabaseUrl) throw new Error('DB_TEST_URL is required for Worker integration tests.');
if (!redisTestUrl) throw new Error('REDIS_TEST_URL is required for Worker integration tests.');

const databaseUrl = new URL(testDatabaseUrl);
const redisUrl = new URL(redisTestUrl);
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\//u, ''));
const redisDatabase = redisUrl.pathname.replace(/^\//u, '');
const allowedTestDatabases = new Set([
  'agentflow_test',
  'agentflow_5a_test',
  'agentflow_5b_test',
  'agentflow_e2e_test',
]);
if (
  !['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname) ||
  !allowedTestDatabases.has(databaseName)
) {
  throw new Error(
    'Worker integration tests only accept isolated loopback test databases (agentflow_test, agentflow_5a_test, agentflow_5b_test, agentflow_e2e_test).',
  );
}
if (!['localhost', '127.0.0.1', '::1'].includes(redisUrl.hostname) || redisDatabase !== '15') {
  throw new Error('Worker integration tests only accept the loopback Redis DB 15 URL.');
}

const testEnvironment = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl,
  DIRECT_URL: testDatabaseUrl,
  REDIS_URL: redisTestUrl,
  RUN_QUEUE_PREFIX: `agentflow_5b_worker_${randomUUID().replaceAll('-', '')}`,
  DOCUMENT_EMBEDDING_PROVIDER: 'mock',
};
const vitestCli = resolve(process.cwd(), '../../node_modules/vitest/vitest.mjs');
const result = spawnSync(
  process.execPath,
  [
    vitestCli,
    'run',
    '--config',
    'vitest.integration.config.ts',
    ...process.argv.slice(2).filter((argument) => argument !== '--'),
  ],
  { cwd: process.cwd(), env: testEnvironment, stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
