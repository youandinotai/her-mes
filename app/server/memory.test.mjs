import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';

import {
  FACT_KINDS,
  MAX_FACTS_PER_RUN,
  forgetFact,
  learnFromRun,
  parseFactsReply,
  storyState,
} from './memory.mjs';
import { getDb, initStore, mutate } from './store.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporaryDirs = [];
const servers = [];
let child = null;

afterEach(async () => {
  if (child) {
    const running = child;
    child = null;
    running.kill();
    await new Promise((resolve) => {
      running.once('exit', resolve);
      setTimeout(resolve, 1500);
    });
  }
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(temporaryDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function setupStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-memory-'));
  temporaryDirs.push(dir);
  await initStore(dir);
  const db = getDb();
  return {
    dir,
    db,
    sfwWorld: db.worlds.find((world) => world.lane === 'sfw'),
    nsfwWorld: db.worlds.find((world) => world.lane === 'nsfw'),
  };
}

/** A tiny OpenAI-compatible chat server. `handler(body, callIndex)` returns text, {content} or {status}. */
async function fakeModel(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }
      calls.push({ url: req.url, body });
      const out = handler(body, calls.length);
      if (out && typeof out === 'object' && out.status) {
        res.statusCode = out.status;
        res.end(JSON.stringify({ error: 'mock failure' }));
        return;
      }
      const content = typeof out === 'string' ? out : out?.content ?? '';
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  servers.push({ close: () => new Promise((resolve) => server.close(resolve)) });
  return { base, calls };
}

function cloudProvider(base, extra = {}) {
  return {
    id: 'memory-mock-cloud',
    label: 'Mock Ollama cloud',
    baseUrl: `${base}/v1`,
    model: 'mock-cloud:cloud',
    kind: 'ollama',
    apiKey: '',
    execution: 'hosted',
    allowedLanes: ['sfw'],
    ...extra,
  };
}

const RUN = {
  messages: [
    { role: 'user', content: 'I love quiet mornings. Please remember I do not like loud bars.' },
    { role: 'assistant', content: 'Noted. Quiet mornings it is.' },
  ],
  reply: 'Noted. Quiet mornings it is.',
};

test('fresh store has an empty memory and a story timeline with first day and today', async () => {
  await setupStore();
  assert.ok(FACT_KINDS.includes('preference'));
  const state = storyState('sfw');
  assert.deepEqual(state.facts, []);
  assert.equal(state.daysTogether, 1);
  assert.equal(typeof state.togetherSince, 'string');
  const kinds = state.milestones.map((milestone) => milestone.kind);
  assert.deepEqual(kinds, ['first-day', 'today']);
  assert.equal(state.milestones[0].label, 'Your first day');
  assert.equal(state.milestones[1].label, 'Today · day 1 together');
  assert.equal(state.milestones[1].current, true);
});

test('parseFactsReply accepts fenced JSON, drops blanks, clamps the count and fixes unknown kinds', () => {
  assert.equal(parseFactsReply('no json here'), null);
  assert.equal(parseFactsReply('{"facts": "nope"}'), null);
  assert.equal(parseFactsReply(''), null);
  const parsed = parseFactsReply(
    '```json\n{"facts":[{"text":"  He likes   tea. ","kind":"preference"},{"text":"x"},{"text":"They set a boundary.","kind":"weird"},{"text":"He prefers rain.","kind":"memory"},{"text":"He plays chess.","kind":"other"},{"text":"He reads novels.","kind":"other"}]}\n```',
  );
  assert.equal(parsed.length, MAX_FACTS_PER_RUN);
  assert.deepEqual(parsed[0], { text: 'He likes tea.', kind: 'preference' });
  assert.deepEqual(parsed[1], { text: 'They set a boundary.', kind: 'other' });
  assert.equal(parsed[2].kind, 'memory');
});

test('learnFromRun stores readable facts with the main model, dedupes on the next run and skips empty answers', async () => {
  const { sfwWorld } = await setupStore();
  const model = await fakeModel((body) => {
    const system = body.messages?.[0]?.content || '';
    if (/what you remember about the user/i.test(system)) {
      return '```json\n{"facts":[{"text":"He loves quiet mornings.","kind":"preference"},{"text":"He asked her to remind him about the gym.","kind":"promise"}]}\n```';
    }
    return '{}';
  });
  const first = await learnFromRun({ provider: cloudProvider(model.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(first.learned, 2);
  assert.equal(first.facts[0].text, 'He loves quiet mornings.');
  assert.equal(first.facts[0].lane, 'sfw');
  assert.equal(first.facts[0].worldTitle, sfwWorld.title);
  assert.equal(first.facts[1].kind, 'promise');

  // The request carries the chat model, no tools, and the list of known facts.
  const call = model.calls[0];
  assert.equal(call.url, '/v1/chat/completions');
  assert.equal(call.body.model, 'mock-cloud:cloud');
  assert.equal(call.body.tool_choice, undefined);
  assert.equal(call.body.tools, undefined);
  assert.match(call.body.messages[1].content, /Already remembered:\n\(none yet\)/);

  const state = storyState('sfw');
  assert.equal(state.facts.length, 2);
  assert.equal(state.facts[0].text, 'He asked her to remind him about the gym.');

  // Same answer again: nothing new is stored, and the next prompt lists the known facts.
  const second = await learnFromRun({ provider: cloudProvider(model.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(second.learned, 0);
  assert.equal(storyState('sfw').facts.length, 2);
  assert.match(model.calls[1].body.messages[1].content, /- He loves quiet mornings\./);
  assert.match(model.calls[1].body.messages[1].content, /- He asked her to remind him about the gym\./);

  // An empty list stores nothing and is not an error.
  const emptyModel = await fakeModel(() => '{"facts": []}');
  const empty = await learnFromRun({ provider: cloudProvider(emptyModel.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(empty.learned, 0);
  assert.equal(empty.error, undefined);
  assert.equal(storyState('sfw').facts.length, 2);
});

test('blocked, secret-looking and duplicate facts in one answer are never stored', async () => {
  const { sfwWorld } = await setupStore();
  const model = await fakeModel(
    () => JSON.stringify({
      facts: [
        { text: 'He is a minor who plays games.', kind: 'memory' },
        { text: 'His API key is sk-abcdefghijklmnopqrstuvwx.', kind: 'memory' },
        { text: 'He likes quiet mornings.', kind: 'preference' },
        { text: '  he LIKES quiet mornings!  ', kind: 'preference' },
      ],
    }),
  );
  const result = await learnFromRun({ provider: cloudProvider(model.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(result.learned, 1);
  const state = storyState('sfw');
  assert.equal(state.facts.length, 1);
  assert.equal(state.facts[0].text, 'He likes quiet mornings.');
});

test('an unreadable memory answer or a model failure stores nothing and never throws', async () => {
  const { sfwWorld } = await setupStore();
  const unreadable = await fakeModel(() => 'I will remember that he likes tea.');
  const unreadableResult = await learnFromRun({
    provider: cloudProvider(unreadable.base),
    world: sfwWorld,
    lane: 'sfw',
    ...RUN,
  });
  assert.equal(unreadableResult.learned, 0);
  assert.match(unreadableResult.error, /JSON/);
  assert.deepEqual(storyState('sfw').facts, []);

  const failing = await fakeModel(() => ({ status: 500 }));
  const failedResult = await learnFromRun({ provider: cloudProvider(failing.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(failedResult.learned, 0);
  assert.match(failedResult.error, /HTTP 500/);
  assert.deepEqual(storyState('sfw').facts, []);

  const nothing = await learnFromRun({
    provider: cloudProvider(unreadable.base),
    world: sfwWorld,
    lane: 'sfw',
    messages: [{ role: 'assistant', content: 'Hello.' }],
    reply: 'Hello.',
  });
  assert.equal(nothing.learned, 0);
  assert.equal(unreadable.calls.length, 1, 'no model call without a user message');
});

test('adult-lane facts use a local model only, stay hidden from safe sessions and can be forgotten by lane', async () => {
  const { sfwWorld, nsfwWorld } = await setupStore();
  const model = await fakeModel(() => '{"facts":[{"text":"He likes the lights low.","kind":"preference"}]}');
  const local = {
    id: 'memory-mock-local',
    label: 'Mock local writer',
    baseUrl: `${model.base}/v1`,
    model: 'local-writer:latest',
    kind: 'ollama',
    apiKey: '',
    execution: 'local',
    allowedLanes: ['sfw', 'nsfw'],
  };

  const cloudInAdult = await learnFromRun({ provider: cloudProvider(model.base), world: nsfwWorld, lane: 'nsfw', ...RUN });
  assert.equal(cloudInAdult.learned, 0);
  assert.match(cloudInAdult.error, /local model/i);
  assert.equal(model.calls.length, 0, 'the cloud model is never called in the adult lane');

  const adultFact = await learnFromRun({ provider: local, world: nsfwWorld, lane: 'nsfw', ...RUN });
  assert.equal(adultFact.learned, 1);
  assert.equal(adultFact.facts[0].lane, 'nsfw');
  assert.equal(model.calls.length, 1);

  assert.equal(storyState('sfw').facts.length, 0, 'safe session never sees adult facts');
  assert.equal(storyState('nsfw').facts.length, 1);

  // A safe-lane fact stays visible in both lanes.
  await learnFromRun({ provider: local, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(storyState('sfw').facts.length, 1);
  assert.equal(storyState('nsfw').facts.length, 2);

  // A safe session cannot forget an adult-lane fact.
  await assert.rejects(() => forgetFact(adultFact.facts[0].id, 'sfw'), (error) => error.status === 404);
  assert.equal(storyState('nsfw').facts.length, 2);
  const after = await forgetFact(adultFact.facts[0].id, 'nsfw');
  assert.equal(after.facts.length, 1);
  assert.equal(after.facts[0].lane, 'sfw');
  await assert.rejects(() => forgetFact('missing', 'nsfw'), (error) => error.status === 404);
});

test('story milestones include the first photo from her and important diary moments, hidden by lane', async () => {
  const { db, sfwWorld, nsfwWorld } = await setupStore();
  const later = '2026-12-20T12:00:00.000Z';
  await mutate((store) => {
    store.assets.push(
      { id: 'upload-1', name: 'me.png', mime: 'image/png', bytes: 1, source: 'upload', lane: 'sfw', createdAt: '2026-12-15T00:00:00.000Z' },
      { id: 'grok-1', name: 'prompt.png', mime: 'image/png', bytes: 1, source: 'grok', lane: 'sfw', createdAt: '2026-12-16T00:00:00.000Z' },
      { id: 'grok-nsfw', name: 'adult.png', mime: 'image/png', bytes: 1, source: 'grok', lane: 'nsfw', createdAt: '2026-12-15T12:00:00.000Z' },
    );
    store.diary.entries.push(
      { id: 'd1', worldId: sfwWorld.id, worldTitle: sfwWorld.title, lane: 'sfw', createdAt: later, text: 'He promised to come back tomorrow.', trigger: 'important', important: true, kind: 'promise', mode: 'meaningful', model: 'm', providerLabel: 'l' },
      { id: 'd2', worldId: sfwWorld.id, worldTitle: sfwWorld.title, lane: 'sfw', createdAt: '2026-12-21T12:00:00.000Z', text: 'A quiet day.', trigger: 'always', important: null, kind: '', mode: 'always', model: 'm', providerLabel: 'l' },
      { id: 'd3', worldId: nsfwWorld.id, worldTitle: nsfwWorld.title, lane: 'nsfw', createdAt: '2026-12-19T12:00:00.000Z', text: 'An adult-lane confession.', trigger: 'important', important: true, kind: 'confession', mode: 'meaningful', model: 'm', providerLabel: 'l' },
    );
    store.memory.facts.push({ id: 'f1', lane: 'nsfw', worldId: nsfwWorld.id, worldTitle: nsfwWorld.title, text: 'He likes the lights low.', kind: 'preference', createdAt: later });
  });

  const sfw = storyState('sfw');
  const sfwKinds = sfw.milestones.map((milestone) => `${milestone.kind}:${milestone.label}`);
  assert.ok(sfwKinds.includes('first-photo:The first photo from her'));
  assert.ok(sfwKinds.includes('important:A promise'));
  assert.equal(sfwKinds.includes('important:A confession'), false, 'adult milestones stay out of the safe lane');
  assert.equal(sfw.milestones[sfw.milestones.length - 1].kind, 'today');
  assert.equal(sfw.facts.length, 0);
  const photo = sfw.milestones.find((milestone) => milestone.kind === 'first-photo');
  assert.equal(photo.date, '2026-12-16T00:00:00.000Z', 'uploads are not a photo from her');
  assert.ok(sfw.daysTogether >= 1);

  const nsfw = storyState('nsfw');
  assert.ok(nsfw.milestones.some((milestone) => milestone.kind === 'important' && milestone.label === 'A confession'));
  assert.equal(nsfw.facts.length, 1);
  assert.equal(db.memory.facts.length, 1);
});

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('app routes: chat learns a fact after the diary, story lists it, delete forgets it, backdrops are safe-lane only', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-memory-app-'));
  temporaryDirs.push(dataDir);
  const model = await fakeModel((body) => {
    const system = body.messages?.[0]?.content || '';
    if (/what you remember about the user/i.test(system)) {
      return '{"facts":[{"text":"He loves quiet mornings.","kind":"preference"}]}';
    }
    if (/private diary/i.test(system)) return 'A good day on the harbor.';
    if (/strict JSON/i.test(system)) return '{"important": false, "kind": "none", "entry": ""}';
    return 'Done. I added the harbor note to the lore.';
  });
  await initStore(dataDir);
  const sfwWorld = getDb().worlds.find((world) => world.lane === 'sfw');
  await mutate((db) => {
    db.providers = [{ ...cloudProvider(model.base), id: 'mock-cloud', label: 'Mock Ollama cloud' }];
    db.activeProviderId = 'mock-cloud';
    db.activeAdultProviderId = null;
    db.studio.judgePrimaryId = 'mock-cloud';
    db.studio.judgeMediatorId = 'mock-cloud';
  });
  const env = { ...process.env, PORT: String(await freePort()), HM_HOST: '127.0.0.1', HM_DATA_DIR: dataDir, HM_SECRET: 'test-only-memory-secret', HM_ADMIN: '1' };
  delete env.PEXELS_API_KEY;
  delete env.UNSPLASH_ACCESS_KEY;
  const base = `http://127.0.0.1:${env.PORT}`;
  child = spawn(process.execPath, ['server/index.mjs'], { cwd: APP_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/status`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* server is still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'test server starts');

  const call = async (pathname, options = {}) => {
    const headers = { ...(options.headers || {}) };
    if (options.cookie) headers.Cookie = options.cookie;
    if (options.body) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${base}${pathname}`, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: response.status, headers: response.headers, body };
  };

  const anonymous = await call('/api/agent/story');
  assert.equal(anonymous.status, 401, 'the story needs the 21+ session');

  const session = await call('/api/session', { method: 'POST', body: { dob: '1990-01-01', lane: 'sfw' } });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';', 1)[0];
  const adultSession = await call('/api/session', { method: 'POST', body: { dob: '1990-01-01', lane: 'nsfw' } });
  const adultCookie = adultSession.headers.get('set-cookie').split(';', 1)[0];

  const initial = await call('/api/agent/story', { cookie });
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.facts, []);
  assert.deepEqual(initial.body.stock, { pexels: false, unsplash: false });
  assert.equal(initial.body.milestones[initial.body.milestones.length - 1].kind, 'today');

  const chat = await call('/api/chat', {
    method: 'POST',
    cookie,
    body: { worldId: sfwWorld.id, messages: [{ role: 'user', content: 'I love quiet mornings. Remember that.' }] },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body).slice(0, 200));
  assert.equal(chat.body.reply, 'Done. I added the harbor note to the lore.');

  let facts = [];
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const story = await call('/api/agent/story', { cookie });
    facts = story.body?.facts || [];
    if (facts.length) break;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  assert.equal(facts.length, 1, 'the chat run remembers one fact after the diary');
  assert.equal(facts[0].text, 'He loves quiet mornings.');
  assert.equal(facts[0].kind, 'preference');
  assert.equal(facts[0].lane, 'sfw');

  // A safe-lane session cannot read adult facts; the adult session sees the safe fact.
  const adultStory = await call('/api/agent/story', { cookie: adultCookie });
  assert.equal(adultStory.status, 200);
  assert.equal(adultStory.body.facts.length, 1);

  const removed = await call(`/api/agent/story/facts/${facts[0].id}`, { method: 'DELETE', cookie });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.facts, []);
  const again = await call(`/api/agent/story/facts/${facts[0].id}`, { method: 'DELETE', cookie });
  assert.equal(again.status, 404);

  // Stock backdrops: safe lane only, and a clear message when no key is set.
  const noKey = await call('/api/backdrops?q=cozy%20room', { cookie });
  assert.equal(noKey.status, 409);
  assert.equal(noKey.body.code, 'NO_STOCK_KEY');
  const badQuery = await call('/api/backdrops?q=', { cookie });
  assert.equal(badQuery.status, 400);
  assert.equal(badQuery.body.code, 'BAD_QUERY');
  const adultBlocked = await call('/api/backdrops?q=cozy%20room', { cookie: adultCookie });
  assert.equal(adultBlocked.status, 403);
  assert.equal(adultBlocked.body.code, 'LOCAL_ONLY');
});
