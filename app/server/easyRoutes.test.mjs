import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const children = [];

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startServer(extraEnv = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-easy-routes-'));
  const dataDir = path.join(root, 'data');
  const images = path.join(dataDir, 'her-images');
  await fs.mkdir(images, { recursive: true });
  await fs.writeFile(path.join(images, 'look-solar.gif'), 'GIF89a');
  await fs.writeFile(path.join(images, 'wear-evening-gowns.gif'), 'GIF89a');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HM_HOST: '127.0.0.1',
      HM_DATA_DIR: dataDir,
      HM_HER_IMAGE_DIR: images,
      HM_ADMIN: '',
      HM_ADMIN_KEY: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let log = '';
  child.stdout.on('data', (chunk) => {
    log += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    log += String(chunk);
  });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) break;
    } catch {
      /* not up yet */
    }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return { base, port, child, root };
}

async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { ...options, headers });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { response, body, text };
}

let main;

before(async () => {
  main = await startServer();
});

after(() => {
  for (const child of children) child.kill();
});

test('GET /easy serves the Easy Button page on loopback', async () => {
  const { response, text } = await request(`${main.base}/easy`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/html/);
  assert.match(text, /Buffy/);
  assert.match(text, /id="ship-btn"/);
  assert.match(text, /\/api\/easy\/ship/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('GET /api/easy/status reports the light, checks and URLs', async () => {
  const { response, body } = await request(`${main.base}/api/easy/status`);
  assert.equal(response.status, 200);
  assert.ok(['green', 'yellow', 'red'].includes(body.light));
  assert.notEqual(body.light, 'red', 'the spawned server must see itself up');
  assert.equal(body.checks.server.ok, true);
  assert.equal(body.checks.media.count, 2);
  assert.equal(body.checks.media.chatArt, true);
  assert.equal(body.urls.app, `${main.base}/`);
  assert.equal(body.urls.easy, `${main.base}/easy`);
  assert.equal(typeof body.checks.git.branch, 'string');
  assert.ok(body.label);
});

test('the Easy Button refuses tunneled requests and ship requests without its confirmation header or origin', async () => {
  const tunneled = await request(`${main.base}/api/easy/status`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
  assert.equal(tunneled.response.status, 403);
  assert.equal(tunneled.body.code, 'EASY_LOCAL_ONLY');
  const tunneledPage = await request(`${main.base}/easy`, { headers: { Forwarded: 'for=203.0.113.9' } });
  assert.equal(tunneledPage.response.status, 403);

  const noHeader = await request(`${main.base}/api/easy/ship`, { method: 'POST', body: '{}' });
  assert.equal(noHeader.response.status, 400);
  assert.equal(noHeader.body.code, 'EASY_CONFIRM');

  const badOrigin = await request(`${main.base}/api/easy/ship`, {
    method: 'POST',
    headers: { 'X-Easy-Button': 'ship', Origin: 'http://evil.example' },
    body: '{}',
  });
  assert.equal(badOrigin.response.status, 403);
  assert.equal(badOrigin.body.code, 'EASY_ORIGIN');
});

test('HM_EASY_DISABLED=1 turns the Easy Button off everywhere, even on loopback', async () => {
  const off = await startServer({ HM_EASY_DISABLED: '1' });
  const page = await request(`${off.base}/easy`);
  assert.equal(page.response.status, 403);
  assert.equal(page.body.code, 'EASY_DISABLED');
  const status = await request(`${off.base}/api/easy/status`);
  assert.equal(status.response.status, 403);
  const ship = await request(`${off.base}/api/easy/ship`, {
    method: 'POST',
    headers: { 'X-Easy-Button': 'ship', Origin: off.base },
    body: '{}',
  });
  assert.equal(ship.response.status, 403);
  assert.equal(ship.body.code, 'EASY_DISABLED');
});
