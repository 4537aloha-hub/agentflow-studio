import { spawnSync } from 'node:child_process';
import { config as loadDotEnv } from 'dotenv';
import { resolve } from 'node:path';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

if (process.env.NODE_ENV === 'production') {
  throw new Error('API integration tests are disabled when NODE_ENV=production.');
}

const testDatabaseUrl = process.env.DB_TEST_URL;
const redisTestUrl = process.env.REDIS_TEST_URL;
const jwtSecret = process.env.AUTH_JWT_SECRET;
if (!testDatabaseUrl) throw new Error('DB_TEST_URL is required for API integration tests.');
if (!redisTestUrl) throw new Error('REDIS_TEST_URL is required for API integration tests.');
if (!jwtSecret || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
  throw new Error('AUTH_JWT_SECRET must contain at least 32 bytes for API integration tests.');
}

const databaseUrl = new URL(testDatabaseUrl);
const redisUrl = new URL(redisTestUrl);
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\//, ''));
const redisDatabase = redisUrl.pathname.replace(/^\//, '');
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
    'API integration tests only accept loopback agentflow_test, agentflow_5a_test, or agentflow_5b_test.',
  );
}
if (!['localhost', '127.0.0.1', '::1'].includes(redisUrl.hostname) || redisDatabase !== '15') {
  throw new Error('API integration tests only accept the loopback Redis DB 15 URL.');
}

const testEnvironment = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl,
  DIRECT_URL: testDatabaseUrl,
  REDIS_URL: redisTestUrl,
  REDIS_TEST_URL: redisTestUrl,
  LLM_PROVIDER: 'disabled',
  LLM_API_KEY: '',
  LLM_TEST_LOOPBACK: '0',
  LLM_PROFILE_ID: 'default',
  LLM_DEFAULT_MODEL: '',
  LLM_TOKEN_PARAMETER: 'max_completion_tokens',
  LLM_TEMPERATURE_MODE: 'send',
  LLM_REQUEST_TIMEOUT_MS: '15000',
};
const databaseRoot = resolve(process.cwd(), '../../packages/database');
const prismaCli = resolve(databaseRoot, 'node_modules/prisma/build/index.js');
const migrate = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
  cwd: databaseRoot,
  env: testEnvironment,
  stdio: 'inherit',
});
if (migrate.error) throw migrate.error;
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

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
