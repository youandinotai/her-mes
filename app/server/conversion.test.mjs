import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initStore, getDb, mutate } from './store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const TOKEN = 'conversion-test-token';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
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

function makeFakeStudio() {
  const state = {
    pending: new Map(),
    released: new Map(),
    judge: 'clear',
    conversion: 0,
    lastOutputs: [],
    lastConvertOptions: null,
    lanes: new Map(),
  };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    if (pathname === '/v1/chat/completions') {
      await readBody(request);
      const verdict = state.judge === 'clear'
        ? { verdict: 'clear', confidence: 0.99, reason: 'Approved by the local test judge.' }
        : { verdict: 'uncertain', confidence: 0.4, reason: 'Held by the local test judge.' };
      return jsonResponse(response, 200, { choices: [{ message: { content: JSON.stringify(verdict) } }] });
    }
    if (request.headers['x-studio-token'] !== TOKEN) {
      return jsonResponse(response, 401, { error: 'Unauthorized' });
    }
    if (pathname === '/convert' && request.method === 'POST') {
      const body = await readBody(request);
      state.lastConvertOptions = body.options;
      state.conversion += 1;
      const number = state.conversion;
      const extension = String(body.name).toLowerCase().split('.').pop();
      const isVideo = String(body.mime).startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi'].includes(extension);
      const isImage = String(body.mime).startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension);
      const outputs = isVideo
        ? [
            ...(String(body.name).startsWith('missing') ? [] : [{ name: `frame-${number}.png`, kind: 'image', mime: 'image/png', bytes: PNG }]),
            { name: `scene-${number}.glb`, kind: 'model', mime: 'model/gltf-binary', bytes: Buffer.from(`glTF-video-${number}`) },
            { name: `scene-${number}.svg`, kind: 'vector', mime: 'image/svg+xml', bytes: Buffer.from(`<svg data-video="${number}"/>`) },
          ]
        : [
            { name: `${isImage ? 'image' : 'text'}-${number}.glb`, kind: 'model', mime: 'model/gltf-binary', bytes: Buffer.from(`glTF-${number}`) },
          ];
      const lane = body.lane === 'nsfw' ? 'nsfw' : 'sfw';
      state.lastOutputs = outputs.map((output) => output.name);
      for (const output of outputs) {
        state.pending.set(output.name, output.bytes);
        state.lanes.set(output.name, lane);
      }
      return jsonResponse(response, 201, {
        input: { name: body.name, kind: isVideo ? 'video' : isImage ? 'image' : 'text' },
        outputs: outputs.map(({ bytes, ...output }) => ({ ...output, bytes: bytes.length, pending: true, url: `/files/${output.name}` })),
        world: { title: 'Conversion test' },
      });
    }
    const pendingMatch = pathname.match(/^\/pending\/([A-Za-z0-9._-]+)$/);
    if (pendingMatch && request.method === 'GET') {
      const bytes = state.pending.get(pendingMatch[1]);
      const requestLane = request.headers['x-studio-lane'] === 'nsfw' ? 'nsfw' : 'sfw';
      if (!bytes || state.lanes.get(pendingMatch[1]) !== requestLane) return jsonResponse(response, 404, { error: 'Not found' });
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length });
      return response.end(bytes);
    }
    if (pathname === '/release' && request.method === 'POST') {
      const body = await readBody(request);
      const requestLane = body.lane === 'nsfw' ? 'nsfw' : 'sfw';
      if (!Array.isArray(body.names) || body.names.some((name) => !state.pending.has(name) || state.lanes.get(name) !== requestLane)) {
        return jsonResponse(response, 404, { error: 'Pending artifact not found' });
      }
      for (const name of body.names) {
        state.released.set(name, state.pending.get(name));
        state.pending.delete(name);
      }
      return jsonResponse(response, 200, { released: body.names });
    }
    const fileMatch = pathname.match(/^\/files\/([A-Za-z0-9._-]+)$/);
    if (fileMatch && request.method === 'GET') {
      const bytes = state.released.get(fileMatch[1]);
      const requestLane = request.headers['x-studio-lane'] === 'nsfw' ? 'nsfw' : 'sfw';
      if (!bytes || state.lanes.get(fileMatch[1]) !== requestLane) return jsonResponse(response, 404, { error: 'Not found' });
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length });
      return response.end(bytes);
    }
    return jsonResponse(response, 404, { error: 'Unknown fake studio route' });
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
  return { status: response.status, data, text, setCookie: response.headers.get('set-cookie') };
}

async function newSession(port, lane) {
  const response = await request(port, '/api/session', { method: 'POST', body: { dob: '1990-01-01', lane } });
  assert.equal(response.status, 200);
  return response.setCookie.split(';', 1)[0];
}

function convertBody(name, mime, data) {
  return { name, mime, dataBase64: data.toString('base64'), title: 'Local conversion test' };
}

let dataDir;
let appProcess;
let appPort;
let studio;
let studioPort;
let cookie;
let sfwCookie;

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-conversion-'));
  process.env.HM_DATA_DIR = dataDir;
  await initStore(dataDir);
  const db = getDb();
  db.providers = [{ id: 'local-judge', name: 'Local judge', kind: 'openai', baseUrl: `http://127.0.0.1:4310/v1`, model: 'local-judge', apiKey: '' }];
  db.activeProviderId = 'local-judge';
  db.activeAdultProviderId = 'local-judge';
  db.studio.judgePrimaryId = 'local-judge';
  db.studio.judgeMediatorId = 'local-judge';
  await mutate(() => {});

  studio = makeFakeStudio();
  studioPort = await listen(studio.server);
  db.providers[0].baseUrl = `http://127.0.0.1:${studioPort}/v1`;
  await mutate(() => {});

  appPort = await freePort();
  appProcess = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HM_DATA_DIR: dataDir,
      PORT: String(appPort),
      HM_ADMIN: '1',
      HM_SECRET: 'conversion-test-secret',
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
  cookie = await newSession(appPort, 'nsfw');
  sfwCookie = await newSession(appPort, 'sfw');
});

test.after(async () => {
  if (appProcess && appProcess.exitCode === null) {
    appProcess.kill();
    await new Promise((resolve) => appProcess.once('exit', resolve));
  }
  if (studio) await close(studio.server);
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

test('conversion holds unreviewed outputs, releases cleared outputs, and isolates adult artifacts', async () => {
  studio.state.judge = 'uncertain';
  const held = await request(appPort, '/api/convert', {
    cookie,
    method: 'POST',
    body: convertBody('held.mp4', 'video/mp4', Buffer.from('video-held')),
  });
  assert.equal(held.status, 403);
  assert.equal(held.data.code, 'HELD');
  assert.equal(studio.state.lastOutputs.length, 3);
  for (const name of studio.state.lastOutputs) {
    const response = await request(appPort, `/api/studio/files/${name}`, { cookie });
    assert.equal(response.status, 404, `held ${name} must not be downloadable`);
  }

  studio.state.judge = 'clear';
  const cleared = await request(appPort, '/api/convert', {
    cookie,
    method: 'POST',
    body: convertBody('clear.mp4', 'video/mp4', Buffer.from('video-clear')),
  });
  assert.equal(cleared.status, 201);
  assert.equal(cleared.data.outputs.length, 3);
  assert.ok(cleared.data.outputs.every((output) => output.pending === false));
  for (const output of cleared.data.outputs) {
    const adultRead = await request(appPort, `/api/studio/files/${output.name}`, { cookie });
    assert.equal(adultRead.status, 200);
    const anonymousRead = await request(appPort, `/api/studio/files/${output.name}`);
    assert.equal(anonymousRead.status, 401);
    const sfwRead = await request(appPort, `/api/studio/files/${output.name}`, { cookie: sfwCookie });
    assert.equal(sfwRead.status, 404, `adult ${output.name} must not be visible to SFW sessions`);
  }

  const missingFrame = await request(appPort, '/api/convert', {
    cookie,
    method: 'POST',
    body: convertBody('missing.mp4', 'video/mp4', Buffer.from('video-missing')),
  });
  assert.equal(missingFrame.status, 422);
  assert.equal(missingFrame.data.code, 'FRAME_MISSING');
  for (const name of studio.state.lastOutputs) {
    const response = await request(appPort, `/api/studio/files/${name}`, { cookie });
    assert.equal(response.status, 404, `unreleased ${name} must remain unavailable`);
  }

  const image = await request(appPort, '/api/convert', {
    cookie,
    method: 'POST',
    body: convertBody('image.png', 'image/png', PNG),
  });
  assert.equal(image.status, 201);
  assert.equal(image.data.outputs[0].pending, false);

  const text = await request(appPort, '/api/convert', {
    cookie,
    method: 'POST',
    body: convertBody('notes.txt', 'text/plain', Buffer.from('local notes')),
  });
  assert.equal(text.status, 201);
  assert.equal(text.data.outputs[0].pending, false);
});

test('public conversion forwards only the archive metadata allowlist', async () => {
  const response = await request(appPort, '/api/convert', {
    cookie,
    method: 'POST',
    body: {
      ...convertBody('metadata.txt', 'text/plain', Buffer.from('local notes')),
      provenance: 'Owner supplied field notes',
      license: 'CC0-1.0',
      tags: ['lore', 'local'],
      negative_prompt: 'PRIVATE NODE NEGATIVE',
      options: { python: 'not forwarded' },
    },
  });
  assert.equal(response.status, 201);
  assert.deepEqual(studio.state.lastConvertOptions, {
    title: 'Local conversion test',
    provenance: 'Owner supplied field notes',
    license: 'CC0-1.0',
    tags: ['lore', 'local'],
  });
  assert.equal(JSON.stringify(studio.state.lastConvertOptions).includes('PRIVATE NODE NEGATIVE'), false);
  assert.equal(JSON.stringify(studio.state.lastConvertOptions).includes('not forwarded'), false);
});

test('converter-reported image and video kinds require review even with generic MIME', async () => {
  studio.state.judge = 'uncertain';
  for (const name of ['generic-video.mp4', 'generic-image.png']) {
    const response = await request(appPort, '/api/convert', {
      cookie,
      method: 'POST',
      body: convertBody(name, 'application/octet-stream', name.endsWith('.png') ? PNG : Buffer.from('generic-video')),
    });
    assert.equal(response.status, 403, `${name} must not bypass review`);
    assert.equal(response.data.code, 'HELD');
    for (const outputName of studio.state.lastOutputs) {
      const download = await request(appPort, `/api/studio/files/${outputName}`, { cookie });
      assert.equal(download.status, 404, `${outputName} must remain pending`);
    }
  }
});
