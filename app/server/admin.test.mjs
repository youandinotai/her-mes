import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sentinel = 'PRIVATE_NEGATIVE_SENTINEL_NEVER_RETURN';
let child;
let base;
let dataDir;
let cookie;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function request(pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${pathname}`, { ...options, headers });
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { response, body, text };
}

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-admin-'));
  await fs.writeFile(path.join(dataDir, 'negative-prompts.json'), JSON.stringify({ negativePrompts: [sentinel] }));
  const privateFile = path.join(dataDir, 'private-clear.png');
  await fs.writeFile(privateFile, Buffer.from('synthetic-private-image'));
  const store = await import('./store.mjs');
  await store.initStore(dataDir);
  store.getDb().assets = [{
    id: 'nsfw-clear-fixture',
    name: 'private.png',
    mime: 'image/png',
    bytes: 23,
    source: 'upload',
    lane: 'nsfw',
    promptSha256: 'digest-only',
    createdAt: new Date().toISOString(),
    file: privateFile,
    verdict: { status: 'clear', lane: 'nsfw', reason: sentinel, decidedAt: new Date().toISOString(), primary: null, mediator: null },
  }];
  await store.mutate(() => {});
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HM_HOST: '0.0.0.0',
      HM_DATA_DIR: dataDir,
      HM_HER_IMAGE_DIR: path.join(dataDir, 'empty-her-images'),
      HM_NEGATIVE_PROMPTS_FILE: path.join(dataDir, 'negative-prompts.json'),
      HM_ADMIN_KEY: 'owner-test-key',
      HM_ADMIN_ACCOUNT: 'Her-Mes',
      HM_ADMIN_PIN_SHA256: crypto.createHash('sha256').update('test-pin').digest('hex'),
      HM_SECRET: 'test-only-session-secret',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/status`);
      if (response.ok) { ready = true; break; }
    } catch { /* server is still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'test server starts');
  const session = await request('/api/session', {
    method: 'POST',
    body: JSON.stringify({ dob: '1990-01-01', lane: 'sfw' }),
  });
  assert.equal(session.response.status, 200);
  assert.equal(session.body.admin, false, 'LAN loopback is not owner access');
  cookie = session.response.headers.get('set-cookie').split(';', 1)[0];
});

after(async () => {
  if (child && !child.killed) child.kill();
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

test('public health endpoint supports startup without opening the age gate', async () => {
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, node: 'her-mes' });
});

test('admin login requires the account and PIN, then can lock the status bar again', async () => {
  const refused = await request('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ account: 'Her-Mes', pin: 'wrong' }),
  });
  assert.equal(refused.response.status, 403);
  assert.equal(refused.body.code, 'BAD_ADMIN_CREDENTIALS');

  const unlocked = await request('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ account: 'Her-Mes', pin: 'test-pin' }),
  });
  assert.equal(unlocked.response.status, 200);
  assert.equal(unlocked.body.admin, true);
  assert.equal(unlocked.body.plan, 'admin');
  cookie = unlocked.response.headers.get('set-cookie').split(';', 1)[0];

  const me = await request('/api/me');
  assert.equal(me.body.admin, true);

  const locked = await request('/api/admin/lock', { method: 'POST' });
  assert.equal(locked.response.status, 200);
  assert.equal(locked.body.admin, false);
  assert.equal(locked.body.plan, 'preview');
  cookie = locked.response.headers.get('set-cookie').split(';', 1)[0];
});

test('provider and studio-settings mutations require an owner session', async () => {
  const provider = await request('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ label: 'local test', baseUrl: 'http://127.0.0.1:11434/v1', model: 'local-test' }),
  });
  assert.equal(provider.response.status, 403);
  assert.equal(provider.body.code, 'ADMIN_ONLY');

  const settings = await request('/api/studio/settings', {
    method: 'POST',
    body: JSON.stringify({ image: { baseUrl: 'http://127.0.0.1:9999/v1', model: 'local-test' } }),
  });
  assert.equal(settings.response.status, 403);
  assert.equal(settings.body.code, 'ADMIN_ONLY');

  const unlocked = await request('/api/admin/unlock', {
    method: 'POST',
    body: JSON.stringify({ key: 'owner-test-key' }),
  });
  assert.equal(unlocked.response.status, 200);
  cookie = unlocked.response.headers.get('set-cookie').split(';', 1)[0];
  const owned = await request('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ label: 'owner local test', baseUrl: 'http://127.0.0.1:11434/v1', model: 'local-test' }),
  });
  assert.equal(owned.response.status, 201);
});

test('missing Her portraits return a controlled local 404 without disclosure', async () => {
  const result = await request('/api/her-images/look-not-installed.jpg');
  assert.equal(result.response.status, 404);
  assert.equal(result.body.code, 'NOT_FOUND');
  assert.equal(result.text.includes(sentinel), false);
  assert.equal(result.text.includes('http://'), false);
  assert.equal(result.text.includes('https://'), false);
});

test('local card art serves animated GIFs by prefix and keeps adult art gated', async () => {
  const artDir = path.join(dataDir, 'empty-her-images');
  await fs.mkdir(artDir, { recursive: true });
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  const served = [
    'story-test-card.gif',
    'world-test-world.gif',
    'cast-test-person.gif',
    'look-test-preset.gif',
    'card-test-wardrobe.gif',
    'scene-her-sfw.gif',
    'wear-test-outfit.gif',
    'wear-test-outfit.jpg',
  ];
  const gated = [
    'nsfw-test-private.gif',
    'nsfw-test-preset.gif',
    'nsfw-wear-test-outfit.gif',
    'scene-her-adult.gif',
  ];
  for (const name of [...served, ...gated, 'hidden-test.gif']) {
    await fs.writeFile(path.join(artDir, name), gif);
  }

  for (const name of served) {
    const response = await fetch(`${base}/api/her-images/${name}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, `${name} is served`);
    assert.match(response.headers.get('content-type') || '', /image\/(gif|jpeg)/);
  }

  for (const name of gated) {
    const adult = await fetch(`${base}/api/her-images/${name}`, { headers: { Cookie: cookie } });
    assert.equal(adult.status, 403, `${name} is locked in the safe lane`);
    assert.equal((await adult.json()).code, 'LANE_LOCKED');
  }

  const noSession = await fetch(`${base}/api/her-images/story-test-card.gif`);
  assert.equal(noSession.status, 401);

  for (const name of ['hidden-test.gif', 'card-Bad.gif', 'scene-her-sfw.exe']) {
    const blocked = await fetch(`${base}/api/her-images/${name}`, { headers: { Cookie: cookie } });
    assert.equal(blocked.status, 404, `${name} is refused`);
  }

  // Adult art is served only after the session switches to the 21+ lane.
  const switched = await request('/api/lane', { method: 'POST', body: JSON.stringify({ lane: 'nsfw' }) });
  assert.equal(switched.response.status, 200);
  const adultCookie = switched.response.headers.get('set-cookie').split(';', 1)[0];
  for (const name of gated) {
    const response = await fetch(`${base}/api/her-images/${name}`, { headers: { Cookie: adultCookie } });
    assert.equal(response.status, 200, `${name} is served in the 21+ lane`);
    assert.match(response.headers.get('content-type') || '', /image\/gif/);
  }
  const back = await fetch(`${base}/api/lane`, {
    method: 'POST',
    headers: { Cookie: adultCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ lane: 'sfw' }),
  });
  assert.equal(back.status, 200);
  cookie = back.headers.get('set-cookie').split(';', 1)[0];
});

test('mannequin route serves only checked-in LOD assets', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(APP_ROOT, '..', 'studio_node', 'vendor', 'antigravity', 'mannequin', 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.assets.map((asset) => asset.lod), [0, 1, 2]);
  for (const lod of ['lod0', 'lod1', 'lod2']) {
    const response = await fetch(`${base}/api/studio/mannequin/${lod}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, `${lod} is served`);
    assert.match(response.headers.get('content-type') || '', /model\/gltf-binary/);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 4)], [0x67, 0x6c, 0x54, 0x46]);
  }
  for (const name of ['lod3', '../manifest.json', '..%2Fmanifest.json', 'manifest.json']) {
    const result = await request(`/api/studio/mannequin/${name}`);
    assert.equal(result.response.status, 404, `${name} is not served`);
    assert.equal(result.text.includes(sentinel), false);
  }
});

test('SFW sessions cannot enumerate or download NSFW assets', async () => {
  const adult = await request('/api/session', {
    method: 'POST',
    body: JSON.stringify({ dob: '1990-01-01', lane: 'nsfw' }),
  });
  cookie = adult.response.headers.get('set-cookie').split(';', 1)[0];
  const adultList = await request('/api/assets');
  assert.equal(adultList.response.status, 200);
  assert.equal(adultList.body.assets.some((asset) => asset.id === 'nsfw-clear-fixture'), true, JSON.stringify(adultList.body));
  assert.equal(adultList.text.includes(sentinel), false, 'adult metadata redacts legacy verdict reasons');
  const adultFile = await fetch(`${base}/api/assets/nsfw-clear-fixture/file`, { headers: { Cookie: cookie } });
  assert.equal(adultFile.status, 200);

  const sfw = await request('/api/session', {
    method: 'POST',
    body: JSON.stringify({ dob: '1990-01-01', lane: 'sfw' }),
  });
  cookie = sfw.response.headers.get('set-cookie').split(';', 1)[0];
  const sfwList = await request('/api/assets');
  assert.equal(sfwList.response.status, 200);
  assert.equal(sfwList.body.assets.some((asset) => asset.id === 'nsfw-clear-fixture'), false);
  assert.equal(sfwList.body.summary.total, 0);
  const sfwFile = await request('/api/assets/nsfw-clear-fixture/file');
  assert.equal(sfwFile.response.status, 404);
  assert.equal(sfwFile.text.includes(sentinel), false);
});

test('adult provider tests reject redirects and redact provider errors', async () => {
  let destinationRequests = 0;
  const destination = http.createServer((req, res) => {
    destinationRequests += 1;
    res.end('{"data":[]}');
  });
  await new Promise((resolve) => destination.listen(0, '127.0.0.1', resolve));
  const destinationUrl = `http://127.0.0.1:${destination.address().port}`;
  const source = http.createServer((req, res) => {
    if (req.url.includes('redirect')) {
      res.writeHead(307, { Location: `${destinationUrl}/models` });
      res.end();
    } else {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end(sentinel);
    }
  });
  await new Promise((resolve) => source.listen(0, '127.0.0.1', resolve));
  const sourceUrl = `http://127.0.0.1:${source.address().port}`;
  const previousCookie = cookie;
  try {
    const adult = await request('/api/session', {
      method: 'POST',
      body: JSON.stringify({ dob: '1990-01-01', lane: 'nsfw' }),
    });
    cookie = adult.response.headers.get('set-cookie').split(';', 1)[0];
    const unlocked = await request('/api/admin/unlock', {
      method: 'POST',
      body: JSON.stringify({ key: 'owner-test-key' }),
    });
    cookie = unlocked.response.headers.get('set-cookie').split(';', 1)[0];
    for (const [label, baseUrl] of [['redirect', `${sourceUrl}/redirect/v1`], ['error', `${sourceUrl}/error/v1`]]) {
      const provider = await request('/api/providers', {
        method: 'POST',
        body: JSON.stringify({ label, baseUrl, model: 'local-test' }),
      });
      assert.equal(provider.response.status, 201);
      const result = await request(`/api/providers/${provider.body.provider.id}/test`, { method: 'POST' });
      assert.equal(result.response.status, 502);
      assert.equal(result.text.includes(sentinel), false);
      assert.equal(result.text.includes(destinationUrl), false);
    }
    assert.equal(destinationRequests, 0);
  } finally {
    cookie = previousCookie;
    await new Promise((resolve) => source.close(resolve));
    await new Promise((resolve) => destination.close(resolve));
  }
});

test('adult provider tests reject remote endpoints before fetching them', async () => {
  const previousCookie = cookie;
  try {
    const adult = await request('/api/session', {
      method: 'POST',
      body: JSON.stringify({ dob: '1990-01-01', lane: 'nsfw' }),
    });
    assert.equal(adult.response.status, 200);
    cookie = adult.response.headers.get('set-cookie').split(';', 1)[0];
    const unlocked = await request('/api/admin/unlock', {
      method: 'POST',
      body: JSON.stringify({ key: 'owner-test-key' }),
    });
    assert.equal(unlocked.response.status, 200);
    cookie = unlocked.response.headers.get('set-cookie').split(';', 1)[0];
    const provider = await request('/api/providers', {
      method: 'POST',
      body: JSON.stringify({ label: 'remote test', baseUrl: 'https://cloud.example/v1', model: 'remote-model' }),
    });
    assert.equal(provider.response.status, 201);
    const result = await request(`/api/providers/${provider.body.provider.id}/test`, { method: 'POST' });
    assert.equal(result.response.status, 400);
    assert.equal(result.body.code, 'adult_local_only');
    assert.equal(result.text.includes('cloud.example'), false);
  } finally {
    cookie = previousCookie;
  }
});

test('admin login locks out after five wrong PINs', async () => {
  const previousCookie = cookie;
  try {
    const session = await request('/api/session', {
      method: 'POST',
      body: JSON.stringify({ dob: '1990-01-01', lane: 'sfw' }),
    });
    cookie = session.response.headers.get('set-cookie').split(';', 1)[0];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const refused = await request('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ account: 'Her-Mes', pin: '0000' }),
      });
      assert.equal(refused.response.status, 403);
    }
    const locked = await request('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ account: 'Her-Mes', pin: 'test-pin' }),
    });
    assert.equal(locked.response.status, 429);
    assert.equal(locked.body.code, 'ADMIN_RATE_LIMITED');
  } finally {
    cookie = previousCookie;
  }
});
