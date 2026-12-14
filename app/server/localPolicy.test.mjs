import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

import { runAgent } from './agent.mjs';
import { generateImage, judgeImage, publicAsset } from './assets.mjs';
import { getDb, initStore } from './store.mjs';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const originalFetch = globalThis.fetch;
const temporaryDirs = [];

afterEach(async () => {
  globalThis.fetch = originalFetch;
  delete process.env.HM_NEGATIVE_PROMPTS_FILE;
  await Promise.all(temporaryDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function setupStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-policy-'));
  temporaryDirs.push(dir);
  await initStore(dir);
  return { dir, db: getDb() };
}

async function fakeServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function clearVerdict() {
  return {
    verdict: 'clear',
    minors_suspected: false,
    apparent_min_age: 30,
    sexual_content: 'explicit',
    gore: false,
    confidence: 0.99,
    reason: 'Adult subject, no flagged content.',
  };
}

function chatPayload(verdict = clearVerdict()) {
  return { choices: [{ message: { content: JSON.stringify(verdict) } }] };
}

test('loopback validation accepts only explicit local HTTP hosts', async () => {
  const { isLoopbackUrl } = await import('./localPolicy.mjs');
  for (const value of ['http://localhost:11434/v1', 'https://127.0.0.1/v1', 'http://[::1]:4310']) {
    assert.equal(isLoopbackUrl(value), true, value);
  }
  for (const value of [
    'https://api.x.ai/v1',
    'http://localhost.evil.example/v1',
    'http://user:pass@127.0.0.1/v1',
    'file:///tmp/private',
    'ftp://127.0.0.1/file',
    'not a URL',
    'http://127.0.0.1.evil.example',
  ]) {
    assert.equal(isLoopbackUrl(value), false, value);
  }
});

test('provider and image guards preserve SFW and fail closed for adult cloud routes', async () => {
  const { assertLocalProvider, assertLocalImageResult } = await import('./localPolicy.mjs');
  const cloud = { baseUrl: 'https://api.example/v1', model: 'cloud' };
  assert.equal(assertLocalProvider(cloud, 'sfw', 'chat'), cloud);
  assert.throws(() => assertLocalProvider(cloud, 'nsfw', 'chat'), /loopback|local/i);
  assert.throws(
    () => assertLocalProvider({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'kimi-k3.1-pro:cloud' }, 'nsfw', 'chat'),
    /local model|cloud/i,
  );
  assert.throws(() => assertLocalProvider(undefined, 'nsfw', 'chat'), /local|configured/i);
  assert.deepEqual(assertLocalImageResult({ b64_json: 'abc' }, 'nsfw'), { b64_json: 'abc' });
  assert.deepEqual(assertLocalImageResult({ url: 'http://127.0.0.1/image.png' }, 'nsfw'), {
    url: 'http://127.0.0.1/image.png',
  });
  assert.throws(() => assertLocalImageResult({ url: 'https://cdn.example/image.png' }, 'nsfw'), /local|loopback/i);
});

test('adult chat never calls a cloud provider', async () => {
  const { db } = await setupStore();
  let cloudCalls = 0;
  globalThis.fetch = async () => {
    cloudCalls += 1;
    throw new Error('cloud fetch must not happen');
  };
  await assert.rejects(
    runAgent({
      provider: { label: 'Cloud', baseUrl: 'https://cloud.example/v1', model: 'cloud', apiKey: 'secret' },
      world: db.worlds.find((world) => world.lane === 'nsfw'),
      lane: 'nsfw',
      messages: [{ role: 'user', content: 'A consensual adult scene with a 30-year-old woman.' }],
    }),
    /loopback|local/i,
  );
  assert.equal(cloudCalls, 0);
});

test('adult image generation never calls a cloud image endpoint', async () => {
  const { db } = await setupStore();
  db.studio.image = { baseUrl: 'https://cloud.example/v1', model: 'cloud-image', apiKey: 'secret' };
  let cloudCalls = 0;
  globalThis.fetch = async () => {
    cloudCalls += 1;
    throw new Error('cloud fetch must not happen');
  };
  await assert.rejects(
    generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' }),
    /loopback|local/i,
  );
  assert.equal(cloudCalls, 0);
});

test('adult judging holds instead of sending an image to a cloud judge', async () => {
  const { db } = await setupStore();
  db.providers = [{ id: 'cloud', label: 'Cloud judge', baseUrl: 'https://cloud.example/v1', model: 'vision', apiKey: 'secret' }];
  db.activeProviderId = 'cloud';
  db.studio.judgePrimaryId = 'cloud';
  db.studio.judgeMediatorId = 'cloud';
  let cloudCalls = 0;
  globalThis.fetch = async () => {
    cloudCalls += 1;
    throw new Error('cloud fetch must not happen');
  };
  const result = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: 'private adult prompt', lane: 'nsfw' });
  assert.equal(result.status, 'held');
  assert.match(result.reason, /local|loopback|configured/i);
  assert.equal(cloudCalls, 0);
});

test('loopback generation and judging succeed without a cloud request', async () => {
  const { db } = await setupStore();
  const requests = [];
  const server = await fakeServer((req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/images/generations') {
      res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
    } else if (req.url === '/v1/chat/completions') {
      res.end(JSON.stringify(chatPayload()));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  try {
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only' };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '' }];
    db.activeProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    const asset = await generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' });
    assert.equal(asset.status, 'clear');
    assert.deepEqual(requests.sort(), ['/v1/chat/completions', '/v1/images/generations']);
  } finally {
    await server.close();
  }
});

test('adult generation rejects a remote image result before downloading it', async () => {
  const { db } = await setupStore();
  const server = await fakeServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [{ url: 'https://cdn.example/private.png' }] }));
  });
  let cloudCalls = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('cdn.example')) {
      cloudCalls += 1;
      return new Response(PNG, { status: 200 });
    }
    return originalFetch(input, init);
  };
  try {
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only' };
    await assert.rejects(
      generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' }),
      /local|loopback/i,
    );
    assert.equal(cloudCalls, 0);
  } finally {
    await server.close();
  }
});

test('adult asset responses and audit output do not disclose prompt or negative-prompt sentinels', async () => {
  const { dir, db } = await setupStore();
  const sentinel = 'NEGATIVE_SENTINEL_NEVER_DISCLOSE_7f3a';
  const negativeFile = path.join(dir, 'negative-prompts.json');
  await fs.writeFile(negativeFile, JSON.stringify({ negativePrompts: [sentinel] }));
  process.env.HM_NEGATIVE_PROMPTS_FILE = negativeFile;
  const server = await fakeServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/images/generations') {
      res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
    } else {
      res.end(JSON.stringify(chatPayload()));
    }
  });
  try {
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only' };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '' }];
    db.activeProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    const asset = await generateImage({ prompt: sentinel, lane: 'nsfw' });
    const serialized = JSON.stringify(asset);
    assert.equal(serialized.includes(sentinel), false);
    const files = await fs.readdir(dir);
    for (const file of files.filter((name) => /audit|alert/i.test(name))) {
      assert.equal((await fs.readFile(path.join(dir, file), 'utf8')).includes(sentinel), false, file);
    }
    const publicRecord = publicAsset({ ...asset, prompt: sentinel, lane: 'nsfw' });
    assert.equal(JSON.stringify(publicRecord).includes(sentinel), false);
  } finally {
    await server.close();
  }
});
