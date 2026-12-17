import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initStore, getDb, mutate } from './store.mjs';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SERVER_DIR, '..');
const REPO = path.resolve(ROOT, '..');
const TOKEN = 'narration-test-token';
const originalNodeUrl = process.env.STUDIO_NODE_URL;
const originalStudioToken = process.env.STUDIO_TOKEN;
const originalFetch = globalThis.fetch;

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(() => resolve()));
}

async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

function jsonResponse(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch (error) { reject(error); }
    });
    request.on('error', reject);
  });
}

function fakeWav(voiceId) {
  const buffer = Buffer.alloc(44 + 4800);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(24000, 24);
  buffer.writeUInt32LE(48000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(4800, 40);
  const amplitude = voiceId === 'af_heart' ? 5000 : 11000;
  for (let offset = 44; offset < buffer.length; offset += 4) {
    buffer.writeInt16LE(amplitude, offset);
    buffer.writeInt16LE(-amplitude, offset + 2);
  }
  return buffer;
}

const voices = [
  { id: 'af_heart', label: 'af_heart', language: 'en-us', gender: 'female' },
  { id: 'af_bella', label: 'af_bella', language: 'en-us', gender: 'female' },
];

function makeFakeStudio() {
  const state = { synthesisRequests: 0, lastText: null, lastVoice: null, lastLane: null };
  const server = http.createServer(async (request, response) => {
    if (request.headers['x-studio-token'] !== TOKEN) {
      return jsonResponse(response, 401, { error: 'Unauthorized' });
    }
    if (request.url === '/tts/voices' && request.method === 'GET') {
      return jsonResponse(response, 200, { voices });
    }
    if (request.url === '/tts' && request.method === 'POST') {
      const body = await readBody(request);
      state.synthesisRequests += 1;
      state.lastText = body.text;
      state.lastVoice = body.voiceId;
      state.lastLane = request.headers['x-studio-lane'];
      if (!voices.some((voice) => voice.id === body.voiceId)) {
        return jsonResponse(response, 400, { error: 'Unknown narration voice.' });
      }
      const audio = fakeWav(body.voiceId);
      response.writeHead(200, { 'content-type': 'audio/wav', 'content-length': audio.length });
      return response.end(audio);
    }
    return jsonResponse(response, 404, { error: 'Unknown fake narration route' });
  });
  return { server, state };
}

async function request(port, route, { cookie, method = 'GET', body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, setCookie: response.headers.get('set-cookie') };
}

async function newSession(port, lane) {
  const response = await request(port, '/api/session', {
    method: 'POST',
    body: { dob: '1990-01-01', lane },
  });
  assert.equal(response.status, 200);
  return response.setCookie.split(';', 1)[0];
}

let dataDir;
let appProcess;
let appPort;
let studio;
let studioPort;
let hosted;
let hostedPort;
let hostedRequests = 0;
let adultCookie;
let sfwCookie;
let adultWorld;
let sfwWorld;
let adultLore;
let sfwLore;
let adultCharacter;
let adultQuest;
let node;

test.before(async () => {
  const scratchRoot = path.join(REPO, '.tmp');
  fs.mkdirSync(scratchRoot, { recursive: true });
  dataDir = fs.mkdtempSync(path.join(scratchRoot, 'hermes-narration-'));
  process.env.HM_DATA_DIR = dataDir;
  await initStore(dataDir);
  const db = getDb();
  adultWorld = db.worlds.find((world) => world.lane === 'nsfw');
  sfwWorld = db.worlds.find((world) => world.lane === 'sfw');
  adultLore = db.lore.find((entry) => entry.worldId === adultWorld.id);
  sfwLore = db.lore.find((entry) => entry.worldId === sfwWorld.id);
  adultCharacter = db.characters.find((entry) => entry.worldId === adultWorld.id);
  adultQuest = db.quests.find((entry) => entry.worldId === adultWorld.id);

  hosted = http.createServer((request, response) => {
    hostedRequests += 1;
    jsonResponse(response, 500, { error: 'Hosted provider must not be called.' });
  });
  hostedPort = await listen(hosted);
  db.providers.push({
    id: 'hosted-narration-trap',
    label: 'Hosted narration trap',
    baseUrl: `http://127.0.0.1:${hostedPort}/v1`,
    model: 'hosted-model',
    kind: 'openai',
    apiKey: '',
  });
  db.activeAdultProviderId = 'hosted-narration-trap';
  await mutate(() => {});

  studio = makeFakeStudio();
  studioPort = await listen(studio.server);
  process.env.STUDIO_NODE_URL = `http://127.0.0.1:${studioPort}`;
  process.env.STUDIO_TOKEN = TOKEN;
  node = await import(`./studioNode.mjs?narration-contract=${Date.now()}`);

  appPort = await freePort();
  appProcess = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HM_DATA_DIR: dataDir,
      PORT: String(appPort),
      HM_ADMIN: '1',
      HM_SECRET: 'narration-test-secret',
      STUDIO_NODE_URL: `http://127.0.0.1:${studioPort}`,
      STUDIO_TOKEN: TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  appProcess.stderr.on('data', (chunk) => { logs += chunk.toString(); });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${appPort}/api/health`);
      if (response.status === 401) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (appProcess.exitCode !== null) throw new Error(`App exited: ${logs}`);
  }
  adultCookie = await newSession(appPort, 'nsfw');
  sfwCookie = await newSession(appPort, 'sfw');
});

test.after(async () => {
  if (appProcess && appProcess.exitCode === null) {
    appProcess.kill();
    await new Promise((resolve) => appProcess.once('exit', resolve));
  }
  if (studio) await close(studio.server);
  if (hosted) await close(hosted);
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  if (originalNodeUrl === undefined) delete process.env.STUDIO_NODE_URL;
  else process.env.STUDIO_NODE_URL = originalNodeUrl;
  if (originalStudioToken === undefined) delete process.env.STUDIO_TOKEN;
  else process.env.STUDIO_TOKEN = originalStudioToken;
  globalThis.fetch = originalFetch;
});

test('node client advertises both voices and returns distinct in-memory WAV presets', async () => {
  assert.equal(typeof node.listNarrationVoices, 'function');
  assert.equal(typeof node.synthesizeNarration, 'function');
  assert.deepEqual(await node.listNarrationVoices('nsfw'), voices);
  const heart = await node.synthesizeNarration({ text: 'Public heart fixture.', voiceId: 'af_heart', lane: 'nsfw' });
  const bella = await node.synthesizeNarration({ text: 'Public bella fixture.', voiceId: 'af_bella', lane: 'nsfw' });
  assert.equal(heart.mime, 'audio/wav');
  assert.equal(heart.voiceId, 'af_heart');
  assert.equal(heart.buffer.subarray(0, 4).toString(), 'RIFF');
  assert.equal(heart.buffer.subarray(8, 12).toString(), 'WAVE');
  assert.notDeepEqual(heart.buffer, bella.buffer);
});

test('node client validates narration before fetch and enforces local inference in both lanes', async () => {
  assert.equal(typeof node.synthesizeNarration, 'function');
  const before = studio.state.synthesisRequests;
  await assert.rejects(node.synthesizeNarration({ text: ' ', voiceId: 'af_heart', lane: 'sfw' }));
  await assert.rejects(node.synthesizeNarration({ text: 'x'.repeat(12001), voiceId: 'af_heart', lane: 'sfw' }));
  await assert.rejects(node.synthesizeNarration({ text: 'Public fixture.', voiceId: 'unknown', lane: 'sfw' }));
  assert.equal(studio.state.synthesisRequests, before);

  process.env.STUDIO_NODE_URL = 'https://cloud.example';
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('Remote narration must not run.'); };
  const remoteNode = await import(`./studioNode.mjs?narration-remote=${Date.now()}`);
  for (const lane of ['sfw', 'nsfw']) {
    await assert.rejects(remoteNode.listNarrationVoices(lane), /loopback|local/i);
    await assert.rejects(
      remoteNode.synthesizeNarration({ text: 'Public fixture.', voiceId: 'af_heart', lane }),
      /loopback|local/i,
    );
  }
  assert.equal(calls, 0);
  globalThis.fetch = originalFetch;
  process.env.STUDIO_NODE_URL = `http://127.0.0.1:${studioPort}`;
});

test('node client rejects an oversized narration Content-Length before reading the body', async () => {
  let readerCalls = 0;
  let cancellations = 0;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-length': String(node.MAX_NARRATION_WAV_BYTES + 1) }),
    body: {
      cancel: async () => { cancellations += 1; },
      getReader: () => {
        readerCalls += 1;
        throw new Error('Oversized body must not be read.');
      },
    },
  });
  try {
    await assert.rejects(
      node.synthesizeNarration({ text: 'Public fixture.', voiceId: 'af_heart', lane: 'sfw' }),
      (error) => {
        assert.equal(error.status, 413);
        assert.equal(error.code, 'NARRATION_TOO_LARGE');
        assert.match(error.message, /64 MiB/);
        return true;
      },
    );
    assert.equal(readerCalls, 0);
    assert.equal(cancellations, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('node client enforces the narration byte ceiling across streamed chunks', async () => {
  const chunk = Buffer.alloc(1024 * 1024);
  let reads = 0;
  let cancellations = 0;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    body: {
      getReader: () => ({
        read: async () => {
          reads += 1;
          return reads <= 65 ? { done: false, value: chunk } : { done: true };
        },
        cancel: async () => { cancellations += 1; },
        releaseLock: () => {},
      }),
    },
  });
  try {
    await assert.rejects(
      node.synthesizeNarration({ text: 'Public fixture.', voiceId: 'af_heart', lane: 'sfw' }),
      (error) => {
        assert.equal(error.status, 413);
        assert.equal(error.code, 'NARRATION_TOO_LARGE');
        return true;
      },
    );
    assert.equal(reads, 65);
    assert.equal(cancellations, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('node client contains response-body failures without disclosing local error details', async () => {
  const privateSentinel = 'private-response-body-sentinel';
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    body: {
      getReader: () => ({
        read: async () => { throw new Error(privateSentinel); },
        cancel: async () => {},
        releaseLock: () => {},
      }),
    },
  });
  try {
    for (const lane of ['sfw', 'nsfw']) {
      await assert.rejects(
        node.synthesizeNarration({ text: 'Public fixture.', voiceId: 'af_heart', lane }),
        (error) => {
          assert.equal(error.status, 502);
          assert.equal(error.code, 'NODE_DOWN');
          assert.equal(error.message, 'The local narration response could not be read.');
          assert.ok(!error.message.includes(privateSentinel));
          return true;
        },
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('app voice endpoint is age-gated and returns both stock voices', async () => {
  const anonymous = await request(appPort, '/api/narration/voices');
  assert.equal(anonymous.status, 401);
  const response = await request(appPort, '/api/narration/voices', { cookie: adultCookie });
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { voices });
});

test('raw narration over 12000 code points is rejected before trimming or synthesis', async () => {
  const before = studio.state.synthesisRequests;
  const response = await request(appPort, '/api/narration', {
    cookie: adultCookie,
    method: 'POST',
    body: { worldId: adultWorld.id, text: `${'🙂'.repeat(12000)} `, voiceId: 'af_heart' },
  });
  assert.equal(response.status, 413, response.data?.code || 'synthesis succeeded');
  assert.equal(response.data.code, 'NARRATION_TOO_LONG');
  assert.equal(studio.state.synthesisRequests, before);
});

test('entity narration resolves server-side text and returns WAV base64', async () => {
  const response = await request(appPort, '/api/narration', {
    cookie: adultCookie,
    method: 'POST',
    body: { worldId: adultWorld.id, entityKind: 'lore', entityId: adultLore.id, voiceId: 'af_bella' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.mime, 'audio/wav');
  assert.equal(response.data.voiceId, 'af_bella');
  const audio = Buffer.from(response.data.audioBase64, 'base64');
  assert.deepEqual(audio, fakeWav('af_bella'));
  assert.equal(studio.state.lastText, `${adultLore.title}\n\n${adultLore.body}`);
  assert.equal(studio.state.lastLane, 'nsfw');
  assert.equal(hostedRequests, 0);
});

test('character and quest entities are supported', async () => {
  for (const [entityKind, entityId] of [['characters', adultCharacter.id], ['quests', adultQuest.id]]) {
    const response = await request(appPort, '/api/narration', {
      cookie: adultCookie,
      method: 'POST',
      body: { worldId: adultWorld.id, entityKind, entityId, voiceId: 'af_heart' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.voiceId, 'af_heart');
  }
});

test('adult direct text uses only the local node and never the active hosted provider', async () => {
  const response = await request(appPort, '/api/narration', {
    cookie: adultCookie,
    method: 'POST',
    body: { worldId: adultWorld.id, text: 'A non-private adult-lane narration fixture.', voiceId: 'af_heart' },
  });
  assert.equal(response.status, 200);
  assert.equal(studio.state.lastText, 'A non-private adult-lane narration fixture.');
  assert.equal(studio.state.lastLane, 'nsfw');
  assert.equal(hostedRequests, 0);
  const providers = await request(appPort, '/api/providers', { cookie: adultCookie });
  assert.equal(providers.data.activeAdultProviderId, null);
});

test('lane lock and cross-world entity references cannot reach synthesis', async () => {
  const before = studio.state.synthesisRequests;
  const locked = await request(appPort, '/api/narration', {
    cookie: sfwCookie,
    method: 'POST',
    body: { worldId: adultWorld.id, text: 'A public lane-lock fixture.', voiceId: 'af_heart' },
  });
  assert.equal(locked.status, 403);
  assert.equal(locked.data.code, 'LANE_LOCKED');
  const crossWorld = await request(appPort, '/api/narration', {
    cookie: adultCookie,
    method: 'POST',
    body: { worldId: adultWorld.id, entityKind: 'lore', entityId: sfwLore.id, voiceId: 'af_heart' },
  });
  assert.equal(crossWorld.status, 404);
  assert.equal(studio.state.synthesisRequests, before);
  assert.equal(hostedRequests, 0);
});

test('app rejects empty oversized and unknown-voice requests before synthesis', async () => {
  const before = studio.state.synthesisRequests;
  for (const [body, expected] of [
    [{ worldId: sfwWorld.id, text: ' ', voiceId: 'af_heart' }, 400],
    [{ worldId: sfwWorld.id, text: 'x'.repeat(12001), voiceId: 'af_heart' }, 413],
    [{ worldId: sfwWorld.id, text: 'Public fixture.', voiceId: 'unknown' }, 400],
  ]) {
    const response = await request(appPort, '/api/narration', { cookie: adultCookie, method: 'POST', body });
    assert.equal(response.status, expected);
  }
  assert.equal(studio.state.synthesisRequests, before);
});
