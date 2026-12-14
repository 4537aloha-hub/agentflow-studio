import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const tscCli = require.resolve('typescript/bin/tsc');
const apiRoot = resolve(import.meta.dirname, '..');
const children = [];
let shuttingDown = false;

function start(command, args) {
  const child = spawn(command, args, { cwd: apiRoot, stdio: 'inherit' });
  children.push(child);
  child.on('error', (error) => {
    process.stderr.write(`Unable to start API development process: ${error.message}\n`);
    shutdown(1);
  });
  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0) shutdown(code ?? 1);
  });
  return child;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill();
  }
  process.exitCode = exitCode;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

start(process.execPath, [tscCli, '--watch', '--preserveWatchOutput', '-p', 'tsconfig.json']);
start(process.execPath, ['--watch', 'dist/main.js']);
