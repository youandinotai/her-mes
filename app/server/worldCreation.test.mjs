import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function startFakeProvider({ reply }) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ url: req.url, model: body.model });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/chat/completions') {
        res.end(JSON.stringify({
          choices: [{ message: { content: reply } }],
        }));
      } else if (req.url === '/v1/models') {
        res.end(JSON.stringify({ data: [{ id: body.model || 'listed-model' }] }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    calls,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

let dataDir;
let appProcess;
let baseUrl;
let localA;
let localB;
let hosted;
let sfwCookie;
let nsfwCookie;
let store;
let getDb;

async function call(path, method, body, cookie) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function verify(lane) {
  const response = await fetch(`${baseUrl}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dob: '1990-01-01', lane }),
  });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Each successful chat also runs the diary and memory calls on the same provider (chained). */
async function waitForChatBackground(provider, before) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (provider.calls.length >= before + 3) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`the chat background calls did not reach ${before + 3} calls (saw ${provider.calls.length})`);
}

before(async () => {
  localA = await startFakeProvider({ reply: 'LOCAL-A' });
  localB = await startFakeProvider({ reply: 'LOCAL-B' });
  hosted = await startFakeProvider({ reply: 'HOSTED' });
  dataDir = mkdtempSync(join(process.cwd(), 'world-creation-'));
  store = await import('./store.mjs');
  getDb = store.getDb;
  await store.initStore(dataDir);
  getDb().providers = [
    {
      id: 'local-a',
      label: 'Local A',
      kind: 'openai',
      baseUrl: localA.baseUrl,
      model: 'active-local-a',
      apiKey: '',
      execution: 'local',
      allowedLanes: ['sfw', 'nsfw'],
    },
    {
      id: 'local-b',
      label: 'Local B',
      kind: 'openai',
      baseUrl: localB.baseUrl,
      model: 'configured-local-b',
      apiKey: '',
      execution: 'local',
      allowedLanes: ['sfw', 'nsfw'],
    },
    {
      id: 'hosted',
      label: 'Hosted clean lane',
      kind: 'openai',
      baseUrl: hosted.baseUrl,
      model: 'configured-hosted',
      apiKey: '',
      execution: 'hosted',
      allowedLanes: ['sfw'],
    },
  ];
  getDb().activeProviderId = 'local-a';
  getDb().activeAdultProviderId = 'local-a';
  getDb().worlds.push({
    id: 'stale-world',
    title: 'Stale Route',
    logline: '',
    genre: '',
    lane: 'nsfw',
    designDoc: '',
    providerId: 'deleted-provider',
    model: 'ghost-model',
    dynamics: [],
    vibes: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await store.mutate(() => {});
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  let logs = '';
  appProcess = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HM_HOST: '127.0.0.1',
      HM_DATA_DIR: dataDir,
      HM_HER_IMAGE_DIR: path.join(dataDir, 'her-images'),
      HM_ADMIN: '1',
      HM_SECRET: 'world-creation-test-only-secret',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  appProcess.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  appProcess.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/status`);
      if (response.ok) { ready = true; break; }
    } catch { /* server is still starting */ }
    if (appProcess.exitCode !== null) throw new Error(`World test server exited: ${logs}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, `world test server starts: ${logs}`);
  sfwCookie = await verify('sfw');
  nsfwCookie = await verify('nsfw');
});

after(async () => {
  if (appProcess && appProcess.exitCode === null) {
    appProcess.kill();
    await new Promise((resolve) => appProcess.once('exit', resolve));
  }
  await Promise.all([localA.close(), localB.close(), hosted.close()]);
  rmSync(dataDir, { recursive: true, force: true });
});

test('guided creation persists chips and an exact per-world local provider/model override', async () => {
  const created = await call('/api/worlds', 'POST', {
    title: 'Glass City',
    logline: 'A city of mirrors and hidden alliances.',
    genre: 'Dark fantasy · Mystery',
    lane: 'nsfw',
    providerId: 'local-b',
    model: 'world-local-b',
    dynamics: ['Slow burn', 'Power struggle'],
    vibes: ['Atmospheric', 'High tension'],
  }, nsfwCookie);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.world.providerId, 'local-b');
  assert.equal(created.body.world.model, 'world-local-b');
  assert.deepEqual(created.body.world.dynamics, ['Slow burn', 'Power struggle']);
  assert.deepEqual(created.body.world.vibes, ['Atmospheric', 'High tension']);

  const localACalls = localA.calls.length;
  const localBCalls = localB.calls.length;
  const chat = await call('/api/chat', 'POST', {
    worldId: created.body.world.id,
    messages: [{ role: 'user', content: 'Describe the mirrored council chamber.' }],
  }, nsfwCookie);
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply, 'LOCAL-B');
  assert.equal(chat.body.provider.model, 'world-local-b');
  await waitForChatBackground(localB, localBCalls);
  assert.equal(localA.calls.length, localACalls);
  assert.equal(localB.calls.at(-1).model, 'world-local-b');
  assert.equal(getDb().providers.find((provider) => provider.id === 'local-b').model, 'configured-local-b');
});

test('SFW worlds can explicitly select a hosted provider without substituting the active local model', async () => {
  const created = await call('/api/worlds', 'POST', {
    title: 'Solar Archive',
    logline: 'A hopeful expedition through a library in orbit.',
    genre: 'Space opera',
    lane: 'sfw',
    providerId: 'hosted',
    model: 'world-hosted-clean',
    dynamics: ['Found family'],
    vibes: ['Hopeful'],
  }, sfwCookie);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const localCalls = localA.calls.length;
  const hostedCalls = hosted.calls.length;
  const chat = await call('/api/chat', 'POST', {
    worldId: created.body.world.id,
    messages: [{ role: 'user', content: 'Show me the star charts.' }],
  }, sfwCookie);
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply, 'HOSTED');
  await waitForChatBackground(hosted, hostedCalls);
  assert.equal(hosted.calls.at(-1).model, 'world-hosted-clean');
  assert.equal(localA.calls.length, localCalls);
});

test('an SFW world cannot route through hosted infrastructure during an NSFW session', async () => {
  const created = await call('/api/worlds', 'POST', {
    title: 'Lane Boundary',
    lane: 'sfw',
    providerId: 'hosted',
    model: 'world-hosted-clean',
  }, sfwCookie);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const hostedCalls = hosted.calls.length;
  const chat = await call('/api/chat', 'POST', {
    worldId: created.body.world.id,
    messages: [{ role: 'user', content: 'Continue the scene.' }],
  }, nsfwCookie);
  assert.equal(chat.status, 400);
  assert.equal(chat.body.code, 'adult_local_only');
  assert.equal(hosted.calls.length, hostedCalls);
});

test('an explicit stale world provider fails closed instead of falling back to the active adult provider', async () => {
  const localACalls = localA.calls.length;
  const chat = await call('/api/chat', 'POST', {
    worldId: 'stale-world',
    messages: [{ role: 'user', content: 'Continue the scene.' }],
  }, nsfwCookie);
  assert.equal(chat.status, 409);
  assert.equal(chat.body.code, 'world_provider_not_found');
  assert.equal(localA.calls.length, localACalls);
});

test('hosted and incomplete explicit NSFW routes are rejected during creation', async () => {
  const hostedRoute = await call('/api/worlds', 'POST', {
    title: 'Unsafe Route',
    lane: 'nsfw',
    providerId: 'hosted',
    model: 'hosted-model',
  }, nsfwCookie);
  assert.equal(hostedRoute.status, 400);
  assert.equal(hostedRoute.body.code, 'adult_local_only');

  const missingModel = await call('/api/worlds', 'POST', {
    title: 'Missing Model',
    lane: 'nsfw',
    providerId: 'local-b',
    model: '',
  }, nsfwCookie);
  assert.equal(missingModel.status, 400);
  assert.equal(missingModel.body.code, 'world_model_required');
});

test('present malformed provider IDs return 400 instead of selecting the active provider', async () => {
  for (const providerId of [42, { id: 'local-b' }, ['local-b'], false, '', '   ', '\t\n']) {
    const created = await call('/api/worlds', 'POST', {
      title: 'Malformed Route',
      logline: 'A malformed selection must fail closed.',
      genre: 'Drama',
      lane: 'nsfw',
      providerId,
      model: 'world-local-b',
      dynamics: [],
      vibes: [],
    }, nsfwCookie);
    assert.equal(created.status, 400, `${JSON.stringify(providerId)}: ${JSON.stringify(created.body)}`);
    assert.equal(created.body.code, 'invalid_world_provider');
  }

  const legacyNull = await call('/api/worlds', 'POST', {
    title: 'Null Legacy Route',
    logline: 'An explicit null retains the legacy active-provider fallback.',
    genre: 'Drama',
    lane: 'nsfw',
    providerId: null,
    dynamics: [],
    vibes: [],
  }, nsfwCookie);
  assert.equal(legacyNull.status, 201, JSON.stringify(legacyNull.body));
  assert.equal(legacyNull.body.world.providerId, null);
});

test('guided dynamics and vibes remain inside world content guards', async () => {
  for (const field of ['dynamics', 'vibes']) {
    const created = await call('/api/worlds', 'POST', {
      title: `Guarded ${field}`,
      logline: 'Guided chips use the same content protections as other world fields.',
      genre: 'Drama',
      lane: 'sfw',
      [field]: ['under 21'],
    }, sfwCookie);
    assert.equal(created.status, 422, `${field}: ${JSON.stringify(created.body)}`);
    assert.equal(created.body.code, 'CONTENT_GUARD');
  }
});

test('legacy worlds without provider selection retain active-provider behavior', async () => {
  const created = await call('/api/worlds', 'POST', {
    title: 'Legacy Route',
    lane: 'nsfw',
    dynamics: [],
    vibes: [],
  }, nsfwCookie);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.world.providerId, null);
  assert.equal(created.body.world.model, '');
  const localACalls = localA.calls.length;
  const chat = await call('/api/chat', 'POST', {
    worldId: created.body.world.id,
    messages: [{ role: 'user', content: 'Continue the legacy scene.' }],
  }, nsfwCookie);
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  assert.equal(chat.body.reply, 'LOCAL-A');
  await waitForChatBackground(localA, localACalls);
  assert.equal(localA.calls.at(-1).model, 'active-local-a');
});
