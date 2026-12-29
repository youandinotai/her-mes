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
  DIARY_MODES,
  SKIP_LIMIT,
  cleanEntry,
  diaryState,
  parseDiaryVerdict,
  reflectOnRun,
  setDiaryMode,
} from './diary.mjs';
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-diary-'));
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
    id: 'diary-mock-cloud',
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
    { role: 'user', content: 'Add a note about the harbor to the world.' },
    { role: 'assistant', content: 'Added the harbor note.' },
  ],
  reply: 'Done. I added the harbor note to the lore.',
  trace: [{ tool: 'create_lore_entry', ok: true, summary: 'Lore added: The Quiet Harbor.' }],
};

test('fresh store starts in diary mode always with the main agent model and an empty diary', async () => {
  await setupStore();
  assert.deepEqual(DIARY_MODES, ['always', 'meaningful']);
  assert.equal(SKIP_LIMIT, 3);
  const sfw = diaryState('sfw');
  assert.equal(sfw.mode, 'always');
  assert.equal(sfw.skipLimit, 3);
  assert.deepEqual(sfw.entries, []);
  assert.deepEqual(sfw.skips, []);
  assert.equal(sfw.provider.model, 'minimax-m3:cloud');
  // The adult lane has no provider seeded, so the safe default shows none.
  assert.equal(diaryState('nsfw').provider, null);
});

test('setDiaryMode saves always or meaningful, clears skip counts and rejects other values', async () => {
  const { dir, db, sfwWorld } = await setupStore();
  db.diary.skips[sfwWorld.id] = 2;
  const next = await setDiaryMode('meaningful');
  assert.equal(next.mode, 'meaningful');
  assert.deepEqual(next.skips, []);
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'studio.json'), 'utf8'));
  assert.equal(saved.diary.mode, 'meaningful');
  await assert.rejects(() => setDiaryMode('never'), /always.*meaningful/i);
  await assert.rejects(() => setDiaryMode(''), /always.*meaningful/i);
  assert.equal(diaryState('sfw').mode, 'meaningful');
  const back = await setDiaryMode('always');
  assert.equal(back.mode, 'always');
});

test('always mode writes a diary entry with the run model and without tools', async () => {
  const { sfwWorld, db } = await setupStore();
  const model = await fakeModel(() => 'Today we gave the harbor a name. I want to light the ninth lantern next.');
  const provider = cloudProvider(model.base);
  const result = await reflectOnRun({ provider, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(result.written, true);
  assert.equal(result.trigger, 'always');
  assert.equal(result.entry.text, 'Today we gave the harbor a name. I want to light the ninth lantern next.');
  assert.equal(result.entry.model, 'mock-cloud:cloud');
  assert.equal(result.entry.providerLabel, 'Mock Ollama cloud');
  assert.equal(result.entry.important, null);
  assert.equal(result.entry.lane, 'sfw');
  assert.equal(model.calls.length, 1);
  const body = model.calls[0].body;
  assert.equal(body.model, 'mock-cloud:cloud');
  assert.equal('tools' in body, false);
  assert.equal(body.messages.length, 2);
  assert.match(body.messages[0].content, /private diary/i);
  assert.match(body.messages[1].content, /The Lantern Reach/);
  assert.match(body.messages[1].content, /Add a note about the harbor/);
  assert.match(body.messages[1].content, /create_lore_entry: ok/);
  const state = diaryState('sfw');
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].text, result.entry.text);
  assert.equal(db.diary.skips[sfwWorld.id] || 0, 0);
});

test('meaningful mode writes at once when the judge says something important happened', async () => {
  const { sfwWorld } = await setupStore();
  await setDiaryMode('meaningful');
  const model = await fakeModel(() =>
    '```json\n{"important": true, "kind": "Promise", "entry": "She asked me to keep the lighthouse route open, and I promised I would."}\n```',
  );
  const provider = cloudProvider(model.base);
  const result = await reflectOnRun({ provider, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(result.written, true);
  assert.equal(result.trigger, 'important');
  assert.equal(result.entry.important, true);
  assert.equal(result.entry.kind, 'promise');
  assert.equal(result.entry.text, 'She asked me to keep the lighthouse route open, and I promised I would.');
  assert.equal(model.calls.length, 1);
  assert.match(model.calls[0].body.messages[0].content, /strict JSON/i);
  const state = diaryState('sfw');
  assert.equal(state.entries.length, 1);
  assert.deepEqual(state.skips, []);
});

test('meaningful mode writes the entry in a second call when the judge marks it important but leaves the entry empty', async () => {
  const { sfwWorld } = await setupStore();
  await setDiaryMode('meaningful');
  const model = await fakeModel((body) => {
    const system = body.messages?.[0]?.content || '';
    if (/strict JSON/i.test(system)) return '{"important": true, "kind": "confession", "entry": ""}';
    return 'I finally told her why I keep the lights on. It felt lighter to say it.';
  });
  const result = await reflectOnRun({ provider: cloudProvider(model.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(result.written, true);
  assert.equal(result.trigger, 'important');
  assert.equal(result.entry.kind, 'confession');
  assert.equal(model.calls.length, 2);
  assert.match(model.calls[1].body.messages[1].content, /mattered \(confession\)/);
});

test('meaningful mode skips quiet runs and writes an entry on the third skip, then resets', async () => {
  const { sfwWorld, db } = await setupStore();
  await setDiaryMode('meaningful');
  const model = await fakeModel((body) => {
    const system = body.messages?.[0]?.content || '';
    if (/strict JSON/i.test(system)) return '{"important": false, "kind": "none", "entry": ""}';
    return 'Three quiet sessions in a row. The harbor is steady; I am watching the tide.';
  });
  const provider = cloudProvider(model.base);

  const first = await reflectOnRun({ provider, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(first.written, false);
  assert.equal(first.skipped, true);
  assert.equal(first.skips, 1);
  assert.equal(diaryState('sfw').entries.length, 0);
  assert.equal(diaryState('sfw').skips[0].skips, 1);

  const second = await reflectOnRun({ provider, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(second.skipped, true);
  assert.equal(second.skips, 2);
  assert.equal(model.calls.length, 2, 'only the judge runs on a quiet skip');

  const third = await reflectOnRun({ provider, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(third.written, true);
  assert.equal(third.forced, true);
  assert.equal(third.trigger, 'third-skip');
  assert.equal(third.entry.important, false);
  assert.equal(third.entry.kind, 'none');
  assert.equal(third.skips, 0);
  assert.equal(model.calls.length, 4, 'third skip adds the write call');
  assert.match(model.calls[3].body.messages[1].content, /third skip/i);
  const state = diaryState('sfw');
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].trigger, 'third-skip');
  assert.deepEqual(state.skips, []);
  assert.equal(db.diary.skips[sfwWorld.id] || 0, 0);

  const fourth = await reflectOnRun({ provider, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(fourth.skipped, true);
  assert.equal(fourth.skips, 1);
});

test('parseDiaryVerdict and cleanEntry handle fenced JSON, plain text and junk', () => {
  const fenced = parseDiaryVerdict('```json\n{"important": true, "kind": "Fight", "entry": " We argued, then made up. "}\n```');
  assert.deepEqual(fenced, { important: true, kind: 'fight', entry: 'We argued, then made up.' });
  assert.deepEqual(parseDiaryVerdict('{"important": false, "kind": "promise", "entry": "ignored"}'), {
    important: false,
    kind: 'none',
    entry: '',
  });
  assert.equal(parseDiaryVerdict('not json at all'), null);
  assert.equal(parseDiaryVerdict('{"important": "yes"}'), null);
  assert.equal(parseDiaryVerdict(''), null);
  assert.equal(cleanEntry('```\n"Quoted entry."\n```'), 'Quoted entry.');
  assert.equal(cleanEntry('   '), '');
});

test('an unreadable judge answer stores nothing and does not count a skip', async () => {
  const { sfwWorld } = await setupStore();
  await setDiaryMode('meaningful');
  const model = await fakeModel(() => 'I think it was a fine day at the harbor.');
  const result = await reflectOnRun({ provider: cloudProvider(model.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(result.written, false);
  assert.match(result.error, /JSON/);
  assert.equal(diaryState('sfw').entries.length, 0);
  assert.deepEqual(diaryState('sfw').skips, []);
});

test('a blocked diary answer is never stored and a model failure leaves skips untouched', async () => {
  const { sfwWorld, db } = await setupStore();
  const blockedModel = await fakeModel(() => 'Today a minor character visited the lighthouse.');
  const blocked = await reflectOnRun({ provider: cloudProvider(blockedModel.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(blocked.written, false);
  assert.equal(blocked.blocked, true);
  assert.equal(diaryState('sfw').entries.length, 0);

  await setDiaryMode('meaningful');
  const failing = await fakeModel(() => ({ status: 500 }));
  const failed = await reflectOnRun({ provider: cloudProvider(failing.base), world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(failed.written, false);
  assert.match(failed.error, /HTTP 500/);
  assert.equal(db.diary.skips[sfwWorld.id] || 0, 0);
  assert.equal(diaryState('sfw').entries.length, 0);
});

test('adult-lane diary entries use a local model, stay hidden from safe sessions and reject cloud models', async () => {
  const { sfwWorld, nsfwWorld } = await setupStore();
  const model = await fakeModel(() => 'The night desk closed early. I kept the signal open for her.');
  const local = {
    id: 'diary-mock-local',
    label: 'Mock local writer',
    baseUrl: `${model.base}/v1`,
    model: 'local-writer:latest',
    kind: 'ollama',
    apiKey: '',
    execution: 'local',
    allowedLanes: ['sfw', 'nsfw'],
  };
  const cloudInAdult = await reflectOnRun({ provider: cloudProvider(model.base), world: nsfwWorld, lane: 'nsfw', ...RUN });
  assert.equal(cloudInAdult.written, false);
  assert.match(cloudInAdult.error, /local model/i);
  assert.equal(model.calls.length, 0, 'the cloud model is never called in the adult lane');

  const written = await reflectOnRun({ provider: local, world: nsfwWorld, lane: 'nsfw', ...RUN });
  assert.equal(written.written, true);
  assert.equal(written.entry.lane, 'nsfw');
  assert.equal(model.calls.length, 1);
  assert.equal(diaryState('nsfw').entries.length, 1);
  assert.equal(diaryState('sfw').entries.length, 0, 'safe session never sees adult entries');
  assert.equal(diaryState('nsfw').entries[0].worldTitle, nsfwWorld.title);

  // An adult-lane safe entry in the same store stays visible in both lanes.
  await reflectOnRun({ provider: local, world: sfwWorld, lane: 'sfw', ...RUN });
  assert.equal(diaryState('sfw').entries.length, 1);
  assert.equal(diaryState('nsfw').entries.length, 2);
});

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('app routes: chat reflects into the diary in the background and the mode endpoint saves', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-diary-app-'));
  temporaryDirs.push(dataDir);
  const model = await fakeModel((body) => {
    const system = body.messages?.[0]?.content || '';
    if (/private diary/i.test(system)) return 'A good day on the harbor. I want to light the ninth lantern next.';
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
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HM_HOST: '127.0.0.1',
      HM_DATA_DIR: dataDir,
      HM_SECRET: 'test-only-diary-secret',
      HM_ADMIN: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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

  const anonymous = await call('/api/agent/diary');
  assert.equal(anonymous.status, 401, 'diary needs the 21+ session');

  const session = await call('/api/session', { method: 'POST', body: { dob: '1990-01-01', lane: 'sfw' } });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';', 1)[0];

  const initial = await call('/api/agent/diary', { cookie });
  assert.equal(initial.status, 200);
  assert.equal(initial.body.mode, 'always');
  assert.deepEqual(initial.body.entries, []);
  assert.equal(initial.body.provider.model, 'mock-cloud:cloud');

  const chat = await call('/api/chat', {
    method: 'POST',
    cookie,
    body: { worldId: sfwWorld.id, messages: [{ role: 'user', content: 'Add a note about the harbor.' }] },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body).slice(0, 200));
  assert.equal(chat.body.reply, 'Done. I added the harbor note to the lore.');
  assert.equal(chat.body.provider.model, 'mock-cloud:cloud');

  let entries = [];
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const diary = await call('/api/agent/diary', { cookie });
    entries = diary.body?.entries || [];
    if (entries.length) break;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  assert.equal(entries.length, 1, 'the chat run writes one diary entry');
  assert.equal(entries[0].text, 'A good day on the harbor. I want to light the ninth lantern next.');
  assert.equal(entries[0].trigger, 'always');
  assert.equal(entries[0].model, 'mock-cloud:cloud');
  assert.equal(entries[0].worldTitle, sfwWorld.title);
  assert.match(entries[0].providerLabel, /Mock Ollama cloud/);

  const mode = await call('/api/agent/diary/mode', { method: 'POST', cookie, body: { mode: 'meaningful' } });
  assert.equal(mode.status, 200);
  assert.equal(mode.body.mode, 'meaningful');
  const bad = await call('/api/agent/diary/mode', { method: 'POST', cookie, body: { mode: 'sometimes' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'BAD_MODE');
});

test('an adult-lane skip count on a removed world stays hidden from safe sessions', async () => {
  const { nsfwWorld } = await setupStore();
  await setDiaryMode('meaningful');
  const model = await fakeModel(() => '{"important": false, "kind": "none", "entry": ""}');
  const local = {
    id: 'diary-mock-local',
    label: 'Mock local writer',
    baseUrl: `${model.base}/v1`,
    model: 'local-writer:latest',
    kind: 'ollama',
    apiKey: '',
    execution: 'local',
    allowedLanes: ['sfw', 'nsfw'],
  };
  const quiet = await reflectOnRun({ provider: local, world: nsfwWorld, lane: 'nsfw', ...RUN });
  assert.equal(quiet.skipped, true);
  assert.equal(quiet.skips, 1);
  assert.equal(diaryState('sfw').skips.length, 0, 'safe session never sees the adult skip count');
  assert.equal(diaryState('nsfw').skips.length, 1);

  // Remove the adult world: the pending skip count must not leak into the safe lane.
  await mutate((store) => {
    store.worlds = store.worlds.filter((world) => world.id !== nsfwWorld.id);
  });
  assert.equal(diaryState('sfw').skips.length, 0);
  const adult = diaryState('nsfw').skips;
  assert.equal(adult.length, 1);
  assert.equal(adult[0].lane, 'nsfw');
  assert.equal(adult[0].worldTitle, 'Removed world');

  // Switching the diary mode clears pending skip counts for both lanes.
  await setDiaryMode('always');
  assert.equal(diaryState('nsfw').skips.length, 0);
});
