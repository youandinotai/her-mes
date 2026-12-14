#!/usr/bin/env node
/**
 * Start the whole studio on the studio node: the Python compute service and the
 * Node web server. Ctrl+C stops both.
 *
 * Usage:  npm run studio
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(appRoot, '..');
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

if (!fs.existsSync(path.join(appRoot, 'dist', 'index.html'))) {
  console.error('No build found. Run "npm run build" in app/ first.');
  process.exit(1);
}

const children = [];

function start(label, command, args, env) {
  const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`${label} stopped with exit code ${code}`);
  });
  children.push(child);
  return child;
}

const stop = () => {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

console.log('Starting the studio node…');
start('studio-node', python, [path.join(repoRoot, 'studio_node', 'server.py')], {});
start('web', process.execPath, [path.join(appRoot, 'server', 'index.mjs')], {
  PORT: process.env.PORT || '3000',
});

console.log('Studio: http://localhost:' + (process.env.PORT || '3000'));
console.log('Node:   http://127.0.0.1:' + (process.env.STUDIO_PORT || '4310'));
