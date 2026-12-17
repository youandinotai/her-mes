import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

import { runAgent } from './agent.mjs';
import { generateImage, judgeImage, publicAsset, saveStudioSettings } from './assets.mjs';
import { getDb, initStore, mutate } from './store.mjs';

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

test('loopback validation accepts only literal 127.0.0.1 HTTP hosts', async () => {
  const { isLoopbackUrl } = await import('./localPolicy.mjs');
  for (const value of ['http://127.0.0.1:11434/v1', 'https://127.0.0.1/v1']) {
    assert.equal(isLoopbackUrl(value), true, value);
  }
  for (const value of [
    'http://localhost:11434/v1',
    'https://localhost:11434/v1',
    'http://[::1]:4310',
    'https://[::1]:4310',
    'http://127.1:11434/v1',
    'https://127.1/v1',
    'http://2130706433:11434/v1',
    'https://2130706433/v1',
    'http://0x7f000001:11434/v1',
    'https://0x7f000001/v1',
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
  db.studio.image = { baseUrl: 'https://cloud.example/v1', model: 'cloud-image', apiKey: 'secret', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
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

test('image settings require valid explicit execution and lane capabilities', async () => {
  await setupStore();
  const local = await saveStudioSettings({
    imageBaseUrl: 'http://127.0.0.1:8188/v1',
    imageModel: 'local-image',
    imageExecution: 'local',
    imageAllowedLanes: ['sfw', 'nsfw', 'nsfw'],
  });
  assert.equal(local.image.execution, 'local');
  assert.deepEqual(local.image.allowedLanes, ['sfw', 'nsfw']);

  const hosted = await saveStudioSettings({ imageExecution: 'hosted', imageAllowedLanes: ['sfw', 'nsfw'] });
  assert.equal(hosted.image.execution, 'hosted');
  assert.deepEqual(hosted.image.allowedLanes, ['sfw']);
  await assert.rejects(saveStudioSettings({ imageExecution: 'remote' }), /local or hosted/i);
  await assert.rejects(saveStudioSettings({ imageAllowedLanes: ['sfw', 'unknown'] }), /SFW and NSFW/i);
});

test('adult image generation rejects a hosted provider behind loopback before any request', async () => {
  const { db } = await setupStore();
  let hostedCalls = 0;
  const server = await fakeServer((req, res) => {
    hostedCalls += 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
  });
  try {
    db.studio.image = {
      baseUrl: server.baseUrl,
      model: 'hosted-image',
      apiKey: 'secret',
      execution: 'hosted',
      allowedLanes: ['sfw'],
    };
    await assert.rejects(
      generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' }),
      /explicitly local|NSFW enabled|local/i,
    );
    assert.equal(hostedCalls, 0);
  } finally {
    await server.close();
  }
});

test('metadata-less hosted image settings retain SFW generation', async () => {
  const { db } = await setupStore();
  db.studio.image = { baseUrl: 'https://images.example/v1', model: 'hosted-image', apiKey: 'secret' };
  db.providers = [{
    id: 'hosted-judge',
    label: 'Hosted SFW judge',
    baseUrl: 'https://judge.example/v1',
    model: 'hosted-vision',
    apiKey: 'secret',
    execution: 'hosted',
    allowedLanes: ['sfw'],
  }];
  db.studio.judgePrimaryId = 'hosted-judge';
  db.studio.judgeMediatorId = 'hosted-judge';
  const requests = [];
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    if (String(input) === 'https://images.example/v1/images/generations') {
      return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (String(input) === 'https://judge.example/v1/chat/completions') {
      return new Response(JSON.stringify(chatPayload({ ...clearVerdict(), sexual_content: 'none' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error('Unexpected test request');
  };
  const asset = await generateImage({ prompt: 'A public mountain landscape.', lane: 'sfw' });
  assert.equal(asset.status, 'clear');
  assert.deepEqual(requests.sort(), [
    'https://images.example/v1/images/generations',
    'https://judge.example/v1/chat/completions',
  ]);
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

test('adult judging holds without an adult selection even when a local SFW judge exists', async () => {
  const { db } = await setupStore();
  let localCalls = 0;
  const server = await fakeServer((req, res) => {
    localCalls += 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(chatPayload()));
  });
  try {
    db.providers = [{ id: 'local', label: 'Local SFW judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '' }];
    db.activeProviderId = 'local';
    db.activeAdultProviderId = null;
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    const result = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: 'private adult prompt', lane: 'nsfw' });
    assert.equal(result.status, 'held');
    assert.equal(localCalls, 0);
  } finally {
    await server.close();
  }
});

test('adult judging and mediation hold for a hosted provider behind loopback', async () => {
  const { db } = await setupStore();
  let hostedCalls = 0;
  const server = await fakeServer((req, res) => {
    hostedCalls += 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(chatPayload(clearVerdict())));
  });
  try {
    db.providers = [{
      id: 'hosted-loopback',
      label: 'Hosted loopback judge',
      baseUrl: server.baseUrl,
      model: 'hosted-vision',
      apiKey: '',
      execution: 'hosted',
      allowedLanes: ['sfw', 'nsfw'],
    }];
    db.activeAdultProviderId = 'hosted-loopback';
    await mutate(() => {});
    const result = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: 'private adult prompt', lane: 'nsfw' });
    assert.equal(result.status, 'held');
    assert.equal(hostedCalls, 0);
  } finally {
    await server.close();
  }
});

test('adult judging uses only the selected local provider when cloud judges are configured', async () => {
  const { db } = await setupStore();
  let localCalls = 0;
  let cloudCalls = 0;
  const server = await fakeServer((req, res) => {
    localCalls += 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(chatPayload()));
  });
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith('https://cloud.example')) {
      cloudCalls += 1;
      throw new Error('cloud judge must not be called');
    }
    return originalFetch(input, init);
  };
  try {
    db.providers = [
      { id: 'cloud', label: 'Cloud judge', baseUrl: 'https://cloud.example/v1', model: 'vision', apiKey: 'secret' },
      { id: 'local', label: 'Local adult judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '' },
    ];
    db.activeProviderId = 'cloud';
    db.activeAdultProviderId = 'local';
    db.studio.judgePrimaryId = 'cloud';
    db.studio.judgeMediatorId = 'cloud';
    const result = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: 'private adult prompt', lane: 'nsfw' });
    assert.equal(result.status, 'clear');
    assert.equal(localCalls, 1);
    assert.equal(cloudCalls, 0);
  } finally {
    await server.close();
  }
});

test('adult judging uses the selected provider again to mediate a non-clear verdict', async () => {
  const { db } = await setupStore();
  let judgeCalls = 0;
  const server = await fakeServer((req, res) => {
    judgeCalls += 1;
    const verdict = judgeCalls === 1
      ? { ...clearVerdict(), verdict: 'flag', reason: 'Primary review flagged the image.' }
      : clearVerdict();
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(chatPayload(verdict)));
  });
  try {
    db.providers = [{ id: 'local', label: 'Local adult judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '' }];
    db.activeAdultProviderId = 'local';
    const result = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: 'private adult prompt', lane: 'nsfw' });
    assert.equal(judgeCalls, 2);
    assert.equal(result.status, 'clear');
    assert.equal(result.primary.verdict.verdict, 'flag');
    assert.equal(result.mediator.verdict.verdict, 'clear');
  } finally {
    await server.close();
  }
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
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '', execution: 'local', allowedLanes: ['sfw', 'nsfw'] }];
    db.activeAdultProviderId = 'local';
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
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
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
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '', execution: 'local', allowedLanes: ['sfw', 'nsfw'] }];
    db.activeAdultProviderId = 'local';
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

test('local base64 and data URL image results are decoded and reviewed', async () => {
  const { db } = await setupStore();
  let imageCalls = 0;
  const server = await fakeServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/images/generations') {
      imageCalls += 1;
      const result = imageCalls === 1
        ? { data: `data:image/png;base64,${PNG.toString('base64')}` }
        : { base64: PNG.toString('base64') };
      res.end(JSON.stringify({ data: [result] }));
    } else {
      res.end(JSON.stringify(chatPayload()));
    }
  });
  try {
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '', execution: 'local', allowedLanes: ['sfw', 'nsfw'] }];
    db.activeAdultProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    for (let index = 0; index < 2; index += 1) {
      const asset = await generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' });
      assert.equal(asset.status, 'clear');
      assert.equal(asset.mime, 'image/png');
    }
  } finally {
    await server.close();
  }
});

test('owner-authorized agent image tools reach the local image pipeline', async () => {
  const { db } = await setupStore();
  const server = await fakeServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/images/generations') {
      res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
    } else {
      res.end(JSON.stringify(chatPayload()));
    }
  });
  try {
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '', execution: 'local', allowedLanes: ['sfw', 'nsfw'] }];
    db.activeAdultProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    const { executeTool } = await import('./agent.mjs');
    const result = await executeTool('generate_image', { prompt: 'A consensual 30-year-old adult portrait.' }, {
      worldId: db.worlds.find((world) => world.lane === 'nsfw').id,
      lane: 'nsfw',
      owner: true,
    });
    assert.equal(result.ok, true);
    assert.match(result.summary, /passed both judges/);
  } finally {
    await server.close();
  }
});

test('runAgent propagates owner authorization through a model tool call', async () => {
  const { db } = await setupStore();
  let imageCalls = 0;
  let agentCalls = 0;
  const server = await fakeServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/images/generations') {
        imageCalls += 1;
        res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
        return;
      }
      if (Array.isArray(body.tools)) {
        agentCalls += 1;
        if (agentCalls === 1) {
          res.end(JSON.stringify({ choices: [{ message: {
            content: '',
            tool_calls: [{ id: 'owner-image-call', type: 'function', function: {
              name: 'generate_image',
              arguments: JSON.stringify({ prompt: 'A consensual 30-year-old adult portrait.' }),
            } }],
          } }] }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: 'The local portrait is ready.' } }] }));
        }
        return;
      }
      res.end(JSON.stringify(chatPayload()));
    });
  });
  try {
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'local-only', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    db.providers = [{ id: 'local', label: 'Local judge', baseUrl: server.baseUrl, model: 'local-vision', apiKey: '', execution: 'local', allowedLanes: ['sfw', 'nsfw'] }];
    db.activeAdultProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    const steps = [];
    const result = await runAgent({
      provider: { label: 'Local agent', baseUrl: server.baseUrl, model: 'local-agent', apiKey: '' },
      world: db.worlds.find((world) => world.lane === 'nsfw'),
      lane: 'nsfw',
      owner: true,
      messages: [{ role: 'user', content: 'Create a portrait of a consenting 30-year-old adult.' }],
      onStep: (step) => steps.push(step),
    });
    assert.equal(result.reply, 'The local portrait is ready.');
    assert.equal(imageCalls, 1);
    assert.equal(agentCalls, 2);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].tool, 'generate_image');
    assert.equal(steps[0].ok, true);
  } finally {
    await server.close();
  }
});

test('agent system prompt routes guided dynamics and vibes with the world context', async () => {
  const { db } = await setupStore();
  const world = db.worlds.find((entry) => entry.lane === 'sfw');
  world.dynamics = ['Slow burn', 'Found family'];
  world.vibes = ['Dreamlike', 'Playful'];
  let requestBody;
  const server = await fakeServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      requestBody = JSON.parse(raw);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'Guided context received.' } }] }));
    });
  });
  try {
    const result = await runAgent({
      provider: { label: 'Local agent', baseUrl: server.baseUrl, model: 'local-agent', apiKey: '' },
      world,
      lane: 'sfw',
      messages: [{ role: 'user', content: 'Continue the story.' }],
    });
    assert.equal(result.reply, 'Guided context received.');
    const system = requestBody.messages.find((message) => message.role === 'system');
    assert.ok(system);
    assert.ok(system.content.includes('"dynamics":["Slow burn","Found family"]'));
    assert.ok(system.content.includes('"vibes":["Dreamlike","Playful"]'));
  } finally {
    await server.close();
  }
});

test('adult image generation rejects cloud-tagged models before any request', async () => {
  const { db } = await setupStore();
  db.studio.image = { baseUrl: 'http://127.0.0.1:11434/v1', model: 'image-model:cloud', apiKey: 'private', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error('a cloud-tagged image model must not be called');
  };
  await assert.rejects(
    generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' }),
    /local model|cloud/i,
  );
  assert.equal(calls, 0);
});

test('adult chat, generation, and judging never follow redirects to another host', async () => {
  const { db } = await setupStore();
  let destinationCalls = 0;
  const destination = await fakeServer((req, res) => {
    destinationCalls += 1;
    res.end('{}');
  });
  const source = await fakeServer((req, res) => {
    res.statusCode = 307;
    res.setHeader('Location', `${destination.baseUrl}/landing`);
    res.end();
  });
  try {
    db.providers = [{ id: 'local', label: 'Local', baseUrl: source.baseUrl, model: 'local-vision', apiKey: 'secret' }];
    db.activeAdultProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    db.studio.image = { baseUrl: source.baseUrl, model: 'local-image', apiKey: 'secret', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    await assert.rejects(runAgent({
      provider: db.providers[0],
      world: db.worlds.find((world) => world.lane === 'nsfw'),
      lane: 'nsfw',
      messages: [{ role: 'user', content: 'A consensual adult scene with a 30-year-old woman.' }],
    }));
    await assert.rejects(generateImage({ prompt: 'A consensual 30-year-old adult portrait.', lane: 'nsfw' }));
    const verdict = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: 'private adult prompt', lane: 'nsfw' });
    assert.equal(verdict.status, 'held');
    assert.equal(destinationCalls, 0);
  } finally {
    await source.close();
    await destination.close();
  }
});

test('adult provider and judge errors never echo a private sentinel', async () => {
  const { db } = await setupStore();
  const sentinel = 'PRIVATE_ECHO_NEVER_DISCLOSE_91c2';
  const server = await fakeServer((req, res) => {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: sentinel }));
  });
  try {
    db.providers = [{ id: 'local', label: 'Local', baseUrl: server.baseUrl, model: 'local-vision', apiKey: 'secret' }];
    db.activeAdultProviderId = 'local';
    db.studio.judgePrimaryId = 'local';
    db.studio.judgeMediatorId = 'local';
    db.studio.image = { baseUrl: server.baseUrl, model: 'local-image', apiKey: 'secret', execution: 'local', allowedLanes: ['sfw', 'nsfw'] };
    await assert.rejects(
      runAgent({
        provider: db.providers[0],
        world: db.worlds.find((world) => world.lane === 'nsfw'),
        lane: 'nsfw',
        messages: [{ role: 'user', content: 'A consensual adult scene with a 30-year-old woman.' }],
      }),
      (error) => {
        assert.equal(error.message.includes(sentinel), false);
        return true;
      },
    );
    await assert.rejects(
      generateImage({ prompt: sentinel, lane: 'nsfw' }),
      (error) => {
        assert.equal(error.message.includes(sentinel), false);
        return true;
      },
    );
    const verdict = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: sentinel, lane: 'nsfw' });
    assert.equal(verdict.status, 'held');
    assert.equal(JSON.stringify(verdict).includes(sentinel), false);
  } finally {
    await server.close();
  }
});
