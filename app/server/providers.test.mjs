import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDb, initStore, mutate } from './store.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporaryDirs = [];
let appProcess;
let base;
let dataDir;
let sfwProvider;
let adultProvider;
let sfwCookie;
let adultCookie;
let sfwWorldId;
let adultWorldId;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function fakeProvider(reply) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ url: req.url, model: body.model, reasoningEffort: body.reasoning_effort });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/chat/completions') {
        res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
      } else if (req.url === '/v1/models') {
        res.end(JSON.stringify({ data: [{ id: 'sfw-spy-model' }] }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    calls,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function request(pathname, { cookie = sfwCookie, method = 'GET', body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, body: data, text, setCookie: response.headers.get('set-cookie') };
}

async function newSession(lane) {
  const result = await request('/api/session', {
    cookie: null,
    method: 'POST',
    body: { dob: '1990-01-01', lane },
  });
  assert.equal(result.status, 200);
  return result.setCookie.split(';', 1)[0];
}

/** Each chat run also reflects in the Soul Memory diary, then learns user facts (same provider, chained). */
async function waitForDiary(cookie, expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await request('/api/agent/diary', { cookie });
    assert.equal(result.status, 200);
    if (result.body.entries.length >= expected) return result.body;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`the diary did not reach ${expected} entries in time`);
}

/** Wait until the background diary and memory calls have both reached the fake provider. */
async function waitForBackgroundCalls(provider, expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (provider.calls.length >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`expected ${expected} provider calls, saw ${provider.calls.length}`);
}

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-providers-'));
  temporaryDirs.push(dataDir);
  sfwProvider = await fakeProvider('SFW route retained.');
  adultProvider = await fakeProvider('Adult local route selected.');

  await initStore(dataDir);
  const db = getDb();
  db.providers = [
    {
      id: 'sfw-spy',
      label: 'Synthetic SFW cloud spy',
      baseUrl: sfwProvider.baseUrl,
      model: 'sfw-spy-model',
      kind: 'openai',
      apiKey: 'synthetic-sfw-key',
      execution: 'hosted',
      allowedLanes: ['sfw'],
    },
    {
      id: 'adult-local',
      label: 'Synthetic adult local',
      baseUrl: adultProvider.baseUrl,
      model: 'hermes-local-nsfw',
      kind: 'openai',
      apiKey: 'synthetic-adult-key',
      execution: 'local',
      allowedLanes: ['sfw', 'nsfw'],
    },
    {
      id: 'adult-cloud',
      label: 'Synthetic forbidden adult cloud',
      baseUrl: 'https://cloud.example/v1',
      model: 'hosted-model',
      kind: 'openai',
      apiKey: 'synthetic-cloud-key',
      execution: 'hosted',
      allowedLanes: ['sfw'],
    },
  ];
  db.activeProviderId = 'sfw-spy';
  db.activeAdultProviderId = null;
  db.studio.judgePrimaryId = 'sfw-spy';
  db.studio.judgeMediatorId = 'sfw-spy';
  await mutate(() => {});

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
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
      HM_SECRET: 'provider-test-only-secret',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  appProcess.stdout.on('data', (chunk) => { logs += chunk.toString(); });
  appProcess.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/status`);
      if (response.ok) { ready = true; break; }
    } catch { /* server is still starting */ }
    if (appProcess.exitCode !== null) throw new Error(`Provider test server exited: ${logs}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, `provider test server starts: ${logs}`);

  sfwCookie = await newSession('sfw');
  adultCookie = await newSession('nsfw');
  const worlds = await request('/api/worlds', { cookie: adultCookie });
  sfwWorldId = worlds.body.worlds.find((world) => world.lane === 'sfw').id;
  adultWorldId = worlds.body.worlds.find((world) => world.lane === 'nsfw').id;
});

after(async () => {
  if (appProcess && appProcess.exitCode === null) {
    appProcess.kill();
    await new Promise((resolve) => appProcess.once('exit', resolve));
  }
  if (sfwProvider) await sfwProvider.close();
  if (adultProvider) await adultProvider.close();
  await Promise.all(temporaryDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

test('missing adult selection fails closed without calling the SFW route', async () => {
  const sfwCalls = sfwProvider.calls.length;
  const adultCalls = adultProvider.calls.length;
  const result = await request('/api/chat', {
    cookie: adultCookie,
    method: 'POST',
    body: {
      worldId: adultWorldId,
      messages: [{ role: 'user', content: 'Give a short greeting to a consenting 30-year-old adult.' }],
    },
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'NO_ADULT_PROVIDER');
  assert.equal(sfwProvider.calls.length, sfwCalls);
  assert.equal(adultProvider.calls.length, adultCalls);
});

test('provider responses expose adult selection separately from SFW selection', async () => {
  const result = await request('/api/providers');
  assert.equal(result.status, 200);
  assert.equal(result.body.activeProviderId, 'sfw-spy');
  assert.equal(result.body.activeAdultProviderId, null);
  const sfw = result.body.providers.find((provider) => provider.id === 'sfw-spy');
  const adult = result.body.providers.find((provider) => provider.id === 'adult-local');
  assert.equal(sfw.active, true);
  assert.equal(sfw.activeAdult, false);
  assert.equal(adult.active, false);
  assert.equal(adult.activeAdult, false);
  assert.equal(sfw.execution, 'hosted');
  assert.deepEqual(sfw.allowedLanes, ['sfw']);
  assert.equal(adult.execution, 'local');
  assert.deepEqual(adult.allowedLanes, ['sfw', 'nsfw']);
  assert.equal(sfw.apiKey, undefined);
});

test('adult activation isolates chat routes and omitted lane preserves SFW activation', async () => {
  const activated = await request('/api/providers/adult-local/activate', {
    method: 'POST',
    body: { lane: 'nsfw' },
  });
  assert.equal(activated.status, 200);
  assert.equal(activated.body.activeProviderId, 'sfw-spy');
  assert.equal(activated.body.activeAdultProviderId, 'adult-local');

  const invalidLane = await request('/api/providers/adult-local/activate', {
    method: 'POST',
    body: { lane: 'sideways' },
  });
  assert.equal(invalidLane.status, 400);
  assert.equal(invalidLane.body.code, 'invalid_lane');

  const sfwActivated = await request('/api/providers/sfw-spy/activate', { method: 'POST' });
  assert.equal(sfwActivated.status, 200);
  assert.equal(sfwActivated.body.activeProviderId, 'sfw-spy');
  assert.equal(sfwActivated.body.activeAdultProviderId, 'adult-local');

  const listed = await request('/api/providers');
  assert.equal(listed.body.providers.find((provider) => provider.id === 'adult-local').activeAdult, true);
  assert.equal(listed.body.providers.find((provider) => provider.id === 'sfw-spy').active, true);

  const sfwCalls = sfwProvider.calls.length;
  const adultCalls = adultProvider.calls.length;
  const adultChat = await request('/api/chat', {
    cookie: adultCookie,
    method: 'POST',
    body: {
      worldId: adultWorldId,
      messages: [{ role: 'user', content: 'Give a short greeting to a consenting 30-year-old adult.' }],
    },
  });
  assert.equal(adultChat.status, 200, adultChat.text);
  assert.equal(adultChat.body.reply, 'Adult local route selected.');
  assert.equal(adultChat.body.provider.model, 'hermes-local-nsfw');
  const adultDiary = await waitForDiary(adultCookie, 1);
  await waitForBackgroundCalls(adultProvider, adultCalls + 3);
  assert.equal(adultDiary.entries[0].model, 'hermes-local-nsfw');
  assert.equal(adultDiary.entries[0].lane, 'nsfw');
  // One chat call, one diary reflection and one memory call, all on the adult local provider.
  assert.equal(adultProvider.calls.length, adultCalls + 3);
  assert.equal(sfwProvider.calls.length, sfwCalls, 'the safe cloud provider is never called for adult work');

  const sfwChat = await request('/api/chat', {
    method: 'POST',
    body: {
      worldId: sfwWorldId,
      messages: [{ role: 'user', content: 'Give a short greeting.' }],
    },
  });
  assert.equal(sfwChat.status, 200, sfwChat.text);
  assert.equal(sfwChat.body.reply, 'SFW route retained.');
  assert.equal(sfwChat.body.provider.model, 'sfw-spy-model');
  const sfwDiary = await waitForDiary(sfwCookie, 1);
  await waitForBackgroundCalls(sfwProvider, sfwCalls + 3);
  assert.equal(sfwDiary.entries[0].model, 'sfw-spy-model');
  assert.equal(sfwDiary.entries[0].lane, 'sfw');
  assert.equal(sfwProvider.calls.length, sfwCalls + 3);
  assert.equal(adultProvider.calls.length, adultCalls + 3);
});

test('reasoning effort is validated, stored, exposed and sent to the model', async () => {
  const invalid = await request('/api/providers/adult-local', {
    method: 'PATCH',
    body: { reasoningEffort: 'extreme' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, 'invalid_reasoning_effort');

  const patched = await request('/api/providers/adult-local', {
    method: 'PATCH',
    body: { reasoningEffort: 'none' },
  });
  assert.equal(patched.status, 200, patched.text);
  assert.equal(patched.body.provider.reasoningEffort, 'none');
  const listed = await request('/api/providers');
  assert.equal(listed.body.providers.find((provider) => provider.id === 'adult-local').reasoningEffort, 'none');
  assert.equal(listed.body.providers.find((provider) => provider.id === 'sfw-spy').reasoningEffort, '');

  const callsBefore = adultProvider.calls.length;
  const chat = await request('/api/chat', {
    cookie: adultCookie,
    method: 'POST',
    body: {
      worldId: adultWorldId,
      messages: [{ role: 'user', content: 'Give a short greeting to a consenting 30-year-old adult.' }],
    },
  });
  assert.equal(chat.status, 200, chat.text);
  await waitForBackgroundCalls(adultProvider, callsBefore + 3);
  const chatCall = adultProvider.calls[callsBefore];
  assert.equal(chatCall.url, '/v1/chat/completions');
  assert.equal(chatCall.reasoningEffort, 'none');
  // One chat call, one diary reflection and one memory call all carry the setting.
  assert.deepEqual(
    adultProvider.calls.slice(callsBefore, callsBefore + 3).map((call) => call.reasoningEffort),
    ['none', 'none', 'none'],
  );

  const cleared = await request('/api/providers/adult-local', {
    method: 'PATCH',
    body: { reasoningEffort: '' },
  });
  assert.equal(cleared.status, 200, cleared.text);
  assert.equal(cleared.body.provider.reasoningEffort, '');
});

test('cloud adult activation is rejected without changing either selection', async () => {
  const result = await request('/api/providers/adult-cloud/activate', {
    method: 'POST',
    body: { lane: 'nsfw' },
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.code, 'adult_local_only');
  const listed = await request('/api/providers');
  assert.equal(listed.body.activeProviderId, 'sfw-spy');
  assert.equal(listed.body.activeAdultProviderId, 'adult-local');
});

test('hosted loopback cannot activate or test in NSFW even if its lanes claim adult support', async () => {
  const created = await request('/api/providers', {
    method: 'POST',
    body: {
      label: 'Hosted behind loopback',
      baseUrl: sfwProvider.baseUrl,
      model: 'hosted-loopback-model',
      kind: 'openai',
      execution: 'hosted',
      allowedLanes: ['sfw', 'nsfw'],
    },
  });
  assert.equal(created.status, 201, created.text);
  const callsBefore = sfwProvider.calls.length;
  const activated = await request(`/api/providers/${created.body.provider.id}/activate`, {
    cookie: adultCookie,
    method: 'POST',
    body: { lane: 'nsfw' },
  });
  assert.equal(activated.status, 400);
  assert.equal(activated.body.code, 'adult_local_only');
  const tested = await request(`/api/providers/${created.body.provider.id}/test`, {
    cookie: adultCookie,
    method: 'POST',
    body: { lane: 'nsfw' },
  });
  assert.equal(tested.status, 400);
  assert.equal(tested.body.code, 'adult_local_only');
  assert.equal(sfwProvider.calls.length, callsBefore);
  const sfwModels = await request(`/api/providers/${created.body.provider.id}/test`, {
    cookie: adultCookie,
    method: 'POST',
    body: { lane: 'sfw' },
  });
  assert.equal(sfwModels.status, 200, sfwModels.text);
  assert.ok(sfwModels.body.models.includes('sfw-spy-model'));
  assert.equal(sfwProvider.calls.length, callsBefore + 1);
  const listed = await request('/api/providers');
  assert.equal(listed.body.activeAdultProviderId, 'adult-local');
});

test('explicit local metadata does not make a remote route eligible for NSFW', async () => {
  const created = await request('/api/providers', {
    method: 'POST',
    body: {
      label: 'Remote route marked local',
      baseUrl: 'https://remote.example/v1',
      model: 'local-model',
      kind: 'openai',
      execution: 'local',
      allowedLanes: ['sfw', 'nsfw'],
    },
  });
  assert.equal(created.status, 201, created.text);
  const activated = await request(`/api/providers/${created.body.provider.id}/activate`, {
    cookie: adultCookie,
    method: 'POST',
    body: { lane: 'nsfw' },
  });
  assert.equal(activated.status, 400);
  assert.equal(activated.body.code, 'adult_local_only');
});

test('NSFW provider tests reject non-literal loopback hosts before inference', async () => {
  for (const hostname of ['localhost', '[::1]', '127.1', '2130706433', '0x7f000001']) {
    const baseUrl = sfwProvider.baseUrl.replace('127.0.0.1', hostname);
    const created = await request('/api/providers', {
      method: 'POST',
      body: {
        label: `Non-literal ${hostname}`,
        baseUrl,
        model: 'local-model',
        kind: 'openai',
        execution: 'local',
        allowedLanes: ['sfw', 'nsfw'],
      },
    });
    assert.equal(created.status, 201, created.text);
    const callsBefore = sfwProvider.calls.length;
    const tested = await request(`/api/providers/${created.body.provider.id}/test`, {
      cookie: adultCookie,
      method: 'POST',
      body: { lane: 'nsfw' },
    });
    assert.equal(tested.status, 400, `${baseUrl}: ${tested.text}`);
    assert.equal(tested.body.code, 'adult_local_only');
    assert.equal(sfwProvider.calls.length, callsBefore);
  }
});

test('deleting the adult provider clears only adult selection and fails closed', async () => {
  const removed = await request('/api/providers/adult-local', { method: 'DELETE' });
  assert.equal(removed.status, 200);
  const listed = await request('/api/providers');
  assert.equal(listed.body.activeProviderId, 'sfw-spy');
  assert.equal(listed.body.activeAdultProviderId, null);
  assert.equal(listed.body.providers.some((provider) => provider.id === 'adult-local'), false);

  const sfwCalls = sfwProvider.calls.length;
  const chat = await request('/api/chat', {
    cookie: adultCookie,
    method: 'POST',
    body: {
      worldId: adultWorldId,
      messages: [{ role: 'user', content: 'Give a short greeting to a consenting 30-year-old adult.' }],
    },
  });
  assert.equal(chat.status, 409);
  assert.equal(chat.body.code, 'NO_ADULT_PROVIDER');
  assert.equal(sfwProvider.calls.length, sfwCalls);
});

test('store migration clears a legacy adult selection and defaults providers to hosted SFW', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-provider-migration-'));
  temporaryDirs.push(dir);
  await initStore(dir);
  const legacy = JSON.parse(JSON.stringify(getDb()));
  legacy.activeProviderId = legacy.providers[0].id;
  legacy.activeAdultProviderId = legacy.providers[0].id;
  for (const provider of legacy.providers) {
    delete provider.execution;
    delete provider.allowedLanes;
  }
  await fs.writeFile(path.join(dir, 'studio.json'), JSON.stringify(legacy), 'utf8');

  await initStore(dir);
  assert.equal(getDb().activeProviderId, legacy.activeProviderId);
  assert.equal(getDb().activeAdultProviderId, null);
  const persisted = JSON.parse(await fs.readFile(path.join(dir, 'studio.json'), 'utf8'));
  assert.equal(persisted.activeProviderId, legacy.activeProviderId);
  assert.equal(persisted.activeAdultProviderId, null);
  for (const provider of persisted.providers) {
    assert.equal(provider.execution, 'hosted');
    assert.deepEqual(provider.allowedLanes, ['sfw']);
  }
});

test('store migration makes legacy image settings hosted and SFW-only', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-image-migration-'));
  temporaryDirs.push(dir);
  await initStore(dir);
  const legacy = JSON.parse(JSON.stringify(getDb()));
  legacy.studio.image = {
    baseUrl: 'http://127.0.0.1:20128/v1',
    model: 'legacy-image',
    apiKey: 'legacy-secret',
  };
  await fs.writeFile(path.join(dir, 'studio.json'), JSON.stringify(legacy), 'utf8');

  await initStore(dir);
  assert.equal(getDb().studio.image.execution, 'hosted');
  assert.deepEqual(getDb().studio.image.allowedLanes, ['sfw']);
  const persisted = JSON.parse(await fs.readFile(path.join(dir, 'studio.json'), 'utf8'));
  assert.equal(persisted.studio.image.execution, 'hosted');
  assert.deepEqual(persisted.studio.image.allowedLanes, ['sfw']);
});
