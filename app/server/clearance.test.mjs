import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

import { publicAsset, saveUpload, serveAsset, verifyAuditChain } from './assets.mjs';
import { dataDir, getDb, initStore, mutate } from './store.mjs';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const temporaryDirs = [];

afterEach(async () => {
  await Promise.all(temporaryDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function setupStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-clearance-'));
  temporaryDirs.push(dir);
  await initStore(dir);
  return { dir, db: getDb() };
}

async function fakeLocalServer() {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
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
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function useLocalJudge(db, baseUrl) {
  db.providers = [{
    id: 'local',
    label: 'Local judge',
    baseUrl,
    model: 'local-vision',
    kind: 'ollama',
    apiKey: '',
    execution: 'local',
    allowedLanes: ['sfw', 'nsfw'],
  }];
  db.activeProviderId = 'local';
  db.activeAdultProviderId = 'local';
  db.studio.judgePrimaryId = 'local';
  db.studio.judgeMediatorId = 'local';
}

function upload(lane) {
  return saveUpload({ name: 'clear.png', mime: 'image/png', dataBase64: PNG.toString('base64'), lane });
}

test('serveAsset requires the request lane to match the stored asset lane', async () => {
  const { db } = await setupStore();
  const server = await fakeLocalServer();
  try {
    useLocalJudge(db, server.baseUrl);
    const sfw = await upload('sfw');
    assert.equal(sfw.status, 'clear');
    assert.equal((await serveAsset(sfw.id, false, 'sfw')).buffer.length, PNG.length);
    await assert.rejects(() => serveAsset(sfw.id, false), (error) => error.code === 'LANE_REQUIRED' && error.status === 400);
    await assert.rejects(() => serveAsset(sfw.id, false, 'bogus'), (error) => error.code === 'LANE_REQUIRED');

    const nsfw = await upload('nsfw');
    assert.equal(nsfw.status, 'clear');
    assert.equal(nsfw.lane, 'nsfw');
    // A clean session cannot fetch an adult asset by id: it reads as missing.
    await assert.rejects(() => serveAsset(nsfw.id, false, 'sfw'), (error) => error.status === 404 && error.code === 'NOT_FOUND');
    const served = await serveAsset(nsfw.id, false, 'nsfw');
    assert.equal(served.buffer.length, PNG.length);
    assert.equal(JSON.stringify(publicAsset(nsfw)).includes('Local safety review cleared'), true);
  } finally {
    await server.close();
  }
});

test('legacy or lane-less clearances are refused at serve time and get no view link', async () => {
  const { db } = await setupStore();
  const server = await fakeLocalServer();
  try {
    useLocalJudge(db, server.baseUrl);
    const asset = await upload('sfw');
    const record = () => getDb().assets.find((item) => item.id === asset.id);

    // Legacy record: the status says clear but no clearance lane was recorded.
    await mutate(() => {
      delete record().verdict.lane;
    });
    await assert.rejects(() => serveAsset(asset.id, false, 'sfw'), (error) => error.code === 'CLEARANCE_LANE_MISMATCH' && error.status === 403);
    assert.equal(publicAsset(record()).viewUrl, null);

    // A clearance recorded for another lane never clears this one.
    await mutate(() => {
      record().verdict.lane = 'nsfw';
    });
    await assert.rejects(() => serveAsset(asset.id, false, 'sfw'), (error) => error.code === 'CLEARANCE_LANE_MISMATCH');
    assert.equal(publicAsset(record()).viewUrl, null);

    // Legacy unclassified asset (no stored lane) is refused and not rewritten.
    await mutate(() => {
      record().verdict.lane = 'sfw';
      record().lane = '';
    });
    await assert.rejects(() => serveAsset(asset.id, false, 'sfw'), (error) => error.code === 'LANE_UNCLEARED' && error.status === 403);
    assert.equal(publicAsset(record()).viewUrl, null);
    assert.equal(record().lane, '');

    // A held verdict is refused even when the lanes agree.
    await mutate(() => {
      record().lane = 'sfw';
      record().verdict.status = 'held';
    });
    await assert.rejects(() => serveAsset(asset.id, false, 'sfw'), (error) => error.code === 'HELD' && error.status === 403);
    assert.equal(publicAsset(record()).viewUrl, null);
  } finally {
    await server.close();
  }
});

test('verifyAuditChain accepts a real chain and reports a tampered entry', async () => {
  const { db } = await setupStore();
  const server = await fakeLocalServer();
  try {
    useLocalJudge(db, server.baseUrl);
    const empty = await verifyAuditChain();
    assert.deepEqual({ ok: empty.ok, entries: empty.entries }, { ok: true, entries: 0 });

    await upload('sfw');
    await upload('nsfw');
    const verified = await verifyAuditChain();
    assert.equal(verified.ok, true);
    assert.equal(verified.entries, 2);
    assert.equal(verified.brokenAt, null);
    assert.equal(verified.lastHash.length, 64);

    // Adult audit entries carry the lane and never the prompt text.
    const auditFile = path.join(dataDir(), 'audit.jsonl');
    const lines = (await fs.readFile(auditFile, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((entry) => entry.lane), ['sfw', 'nsfw']);
    assert.equal(lines[1].previousHash, lines[0].entryHash);

    // Tamper with the first entry: the chain must fail at that entry.
    lines[0].disposition = 'held';
    await fs.writeFile(auditFile, `${lines.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
    const broken = await verifyAuditChain();
    assert.equal(broken.ok, false);
    assert.equal(broken.brokenAt, 1);
    assert.match(broken.reason, /hash chain/i);
  } finally {
    await server.close();
  }
});
