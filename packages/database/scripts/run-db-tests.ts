import { spawnSync } from 'node:child_process';
import { config as loadDotEnv } from 'dotenv';
import { resolve } from 'node:path';
import { Client } from 'pg';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

if (process.env.NODE_ENV === 'production') {
  throw new Error('Database integration tests are disabled when NODE_ENV=production.');
}

const testUrl = process.env.DB_TEST_URL;
if (!testUrl) {
  throw new Error(
    'DB_TEST_URL is required; point it at the isolated local agentflow_test database.',
  );
}

const databaseUrl = new URL(testUrl);
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\//, ''));
const allowedTestDatabases = new Set([
  'agentflow_test',
  'agentflow_5a_test',
  'agentflow_5b_test',
  'agentflow_e2e_test',
]);
if (!['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname)) {
  throw new Error('Database integration tests only accept a loopback PostgreSQL URL.');
}
if (!allowedTestDatabases.has(databaseName)) {
  throw new Error(
    'DB_TEST_URL must target agentflow_test, agentflow_5a_test, or isolated agentflow_5b_test.',
  );
}

const adminUrl = new URL(testUrl);
adminUrl.pathname = '/postgres';
adminUrl.searchParams.delete('schema');
const admin = new Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 3_000 });
try {
  await admin.connect();
  const result = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
  if (result.rowCount === 0) {
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    console.info(`Created isolated PostgreSQL database ${databaseName}.`);
  }
} finally {
  await admin.end().catch(() => undefined);
}

const env = { ...process.env, DATABASE_URL: testUrl, DIRECT_URL: testUrl };
const prismaCli = resolve(process.cwd(), 'node_modules/prisma/build/index.js');
const vitestCli = resolve(process.cwd(), 'node_modules/vitest/vitest.mjs');
const migrate = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
  cwd: process.cwd(),
  env,
  stdio: 'inherit',
});
if (migrate.error) throw migrate.error;
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

const integration = spawnSync(
  process.execPath,
  [vitestCli, 'run', '--config', 'vitest.integration.config.ts'],
  { cwd: process.cwd(), env, stdio: 'inherit' },
);
if (integration.error) throw integration.error;
process.exitCode = integration.status ?? 1;
