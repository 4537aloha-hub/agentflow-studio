import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { config as loadDotEnv } from 'dotenv';

loadDotEnv({ path: resolve(process.cwd(), '../../.env') });

const args = process.argv.slice(2);
const command = args.join(' ');
if (command !== 'migrate deploy' && command !== 'migrate status') {
  throw new Error('Only local `migrate deploy` and `migrate status` are exposed by this script.');
}

if (process.env.NODE_ENV === 'production') {
  throw new Error('Local database scripts are disabled when NODE_ENV=production.');
}

const directUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!directUrl) {
  throw new Error('Set DIRECT_URL or DATABASE_URL in the root .env before running this command.');
}

const databaseUrl = new URL(directUrl);
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\//, ''));
if (!['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname)) {
  throw new Error('Local database scripts only accept loopback PostgreSQL URLs.');
}
if (
  command === 'migrate deploy' &&
  !['agentflow', 'agentflow_5a_test', 'agentflow_5a_manual'].includes(databaseName)
) {
  throw new Error('`db:migrate` only targets local agentflow or dedicated 5A databases.');
}
if (
  command === 'migrate status' &&
  !['agentflow', 'agentflow_test', 'agentflow_5a_test', 'agentflow_5a_manual'].includes(
    databaseName,
  )
) {
  throw new Error(
    '`db:status` only targets local agentflow, agentflow_test, or dedicated 5A databases.',
  );
}

const prismaCli = resolve(process.cwd(), 'node_modules/prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaCli, ...args], {
  cwd: process.cwd(),
  env: { ...process.env, DIRECT_URL: directUrl },
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
