import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

import { judgeImage, setLocalVisionJudge, studioSettings } from './assets.mjs';
import { isLocalModelName, listLocalOllamaModels } from './localModels.mjs';
import { getDb, initStore } from './store.mjs';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const temporaryDirs = [];

afterEach(async () => {
  await Promise.all(temporaryDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function setupStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-vision-'));
  temporaryDirs.push(dir);
  await initStore(dir);
  return { dir, db: getDb() };
}

async function fakeOllama() {
  let judgeCalls = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') {
        res.end(JSON.stringify({
          models: [
            { name: 'vision-local:latest', size: 6_000_000 },
            { name: 'text-tools:latest', size: 5_000_000 },
            { name: 'minimax-m3:cloud', size: 9_000_000 },
            { name: 'broken:latest', size: 1986 },
          ],
        }));
        return;
      }
      if (req.url === '/api/show') {
        const name = JSON.parse(raw || '{}').name || '';
        const capabilities = name.startsWith('vision') ? ['completion', 'vision'] : ['completion', 'tools'];
        res.end(JSON.stringify({ capabilities, details: { family: 'qwen35', parameter_size: '9B' } }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        judgeCalls += 1;
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                verdict: 'clear',
                minors_suspected: false,
                apparent_min_age: 30,
                sexual_content: 'explicit',
                gore: false,
                confidence: 0.9,
                reason: 'Adult subject, no flagged content.',
              }),
            },
          }],
        }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, calls: () => judgeCalls, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('isLocalModelName rejects cloud tags and unsafe names', () => {
  assert.equal(isLocalModelName('robit/ornith-1.5-obliterated:9b'), true);
  for (const bad of ['minimax-m3:cloud', 'her-mes-m3.1-uncensored:cloud', '', 'has space', 'tag:cloud-fast', '../escape']) {
    assert.equal(isLocalModelName(bad), false, bad);
  }
});

test('listLocalOllamaModels returns usable local models with capability flags and skips cloud or broken entries', async () => {
  const ollama = await fakeOllama();
  try {
    const result = await listLocalOllamaModels({ baseUrl: ollama.base, force: true });
    assert.equal(result.reachable, true);
    assert.deepEqual(result.models.map((m) => m.name), ['vision-local:latest', 'text-tools:latest']);
    assert.equal(result.models[0].vision, true);
    assert.equal(result.models[0].tools, false);
    assert.equal(result.models[0].parameterSize, '9B');
    assert.equal(result.models[1].tools, true);
    assert.equal(result.models[1].vision, false);
    assert.deepEqual(result.skipped, { cloud: 1, unusable: 1 });
  } finally {
    await ollama.close();
  }
});

test('listLocalOllamaModels refuses non-loopback URLs and reports an unreachable service', async () => {
  const remote = await listLocalOllamaModels({ baseUrl: 'https://ollama.example' });
  assert.equal(remote.reachable, false);
  assert.deepEqual(remote.models, []);
  const down = await listLocalOllamaModels({ baseUrl: 'http://127.0.0.1:9', force: true });
  assert.equal(down.reachable, false);
  assert.match(down.error, /not reachable/i);
});

test('setLocalVisionJudge stores an explicit local adult provider and clears the adult hold', async () => {
  const { db } = await setupStore();
  const ollama = await fakeOllama();
  try {
    const sfwPrimary = db.studio.judgePrimaryId;
    await assert.rejects(() => setLocalVisionJudge('minimax-m3:cloud', { baseUrl: ollama.base }), /local model name/i);
    await assert.rejects(() => setLocalVisionJudge('vision-local:latest', { baseUrl: 'https://api.example' }), /loopback/i);
    // Text-only, unknown and unreachable picks are refused before anything is stored.
    await assert.rejects(() => setLocalVisionJudge('text-tools:latest', { baseUrl: ollama.base }), /vision/i);
    await assert.rejects(() => setLocalVisionJudge('totally-fake:latest', { baseUrl: ollama.base }), /vision/i);
    await assert.rejects(() => setLocalVisionJudge('vision-local:latest', { baseUrl: 'http://127.0.0.1:9' }), /not reachable/i);
    assert.equal(db.activeAdultProviderId, null);
    // Fresh store: the cloud defaults cannot judge adult media, so it holds.
    const held = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: '', lane: 'nsfw' });
    assert.equal(held.status, 'held');
    assert.equal(db.activeAdultProviderId, null);

    const result = await setLocalVisionJudge('vision-local:latest', { baseUrl: ollama.base });
    assert.equal(result.ok, true);
    assert.equal(result.provider.execution, 'local');
    assert.deepEqual(result.provider.allowedLanes, ['sfw', 'nsfw']);
    assert.equal(result.provider.baseUrl, `${ollama.base}/v1`);
    assert.equal(db.activeAdultProviderId, result.provider.id);
    assert.equal(result.settings.adultProvider.model, 'vision-local:latest');
    // The SFW judge pair stays as seeded; cloud SFW judges are untouched.
    assert.equal(db.studio.judgePrimaryId, sfwPrimary);

    const cleared = await judgeImage({ buffer: PNG, mime: 'image/png', prompt: '', lane: 'nsfw' });
    assert.equal(cleared.status, 'clear');
    assert.equal(cleared.reason, 'Local safety review cleared this asset.');
    assert.equal(ollama.calls(), 1);

    // Asking again reuses the same local provider instead of duplicating it.
    const again = await setLocalVisionJudge('vision-local:latest', { baseUrl: ollama.base });
    assert.equal(again.provider.id, result.provider.id);
    assert.equal(db.providers.filter((p) => p.model === 'vision-local:latest').length, 1);
    assert.equal(studioSettings().adultProviderId, result.provider.id);
  } finally {
    await ollama.close();
  }
});
