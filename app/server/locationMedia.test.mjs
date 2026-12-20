import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LocationMediaError,
  findLocationMediaItem,
  parseLocationMediaSet,
  writeLocationMediaSet,
} from './locationMedia.mjs';

const bytes = {
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]),
  webp: Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'binary'),
  gif: Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00', 'binary'),
  mp4: Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]),
};

function upload(buffer, mime, alt = 'A meaningful private media description') {
  return { name: `source.${mime.split('/')[1]}`, mime, dataBase64: buffer.toString('base64'), alt };
}

function validBody() {
  return {
    sourceNote: 'Owner-approved local source set for this exact location.',
    motion: upload(bytes.mp4, 'video/mp4', 'A moving view of the same private location'),
    stills: [
      upload(bytes.png, 'image/png', 'First still of the same private location'),
      upload(bytes.jpg, 'image/jpeg', 'Second still of the same private location'),
      upload(bytes.webp, 'image/webp', 'Third still of the same private location'),
    ],
  };
}

function expectBad(body, message) {
  assert.throws(() => parseLocationMediaSet(body), (error) => {
    assert.ok(error instanceof LocationMediaError);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'BAD_LOCATION_MEDIA');
    assert.match(error.message, message);
    return true;
  });
}

test('valid input detects signatures and returns one motion plus exactly three stills', () => {
  const parsed = parseLocationMediaSet(validBody());
  assert.equal(parsed.motion.mime, 'video/mp4');
  assert.equal(parsed.motion.extension, 'mp4');
  assert.deepEqual(parsed.stills.map((item) => item.mime), ['image/png', 'image/jpeg', 'image/webp']);
  assert.deepEqual(parsed.stills.map((item) => item.extension), ['png', 'jpg', 'webp']);
  assert.equal(parsed.motion.buffer.equals(bytes.mp4), true);
});

test('GIF motion is accepted independently of its original filename', () => {
  const body = validBody();
  body.motion = { ...upload(bytes.gif, 'image/gif'), name: 'misleading.mp4' };
  assert.equal(parseLocationMediaSet(body).motion.mime, 'image/gif');
});

test('wrong item counts and non-motion formats are rejected', () => {
  for (const count of [0, 2, 4]) {
    const body = validBody();
    body.stills = Array.from({ length: count }, () => upload(bytes.png, 'image/png'));
    expectBad(body, /three stills/i);
  }
  const body = validBody();
  body.motion = upload(bytes.png, 'image/png');
  expectBad(body, /motion/i);
});

test('missing, unknown, and malformed item fields are rejected', () => {
  const missing = validBody();
  delete missing.stills[0].alt;
  expectBad(missing, /alt/i);
  const unknown = validBody();
  unknown.motion.unexpected = 'not accepted';
  expectBad(unknown, /unknown/i);
  const malformed = validBody();
  malformed.motion = 'not an object';
  expectBad(malformed, /motion/i);
});

test('short alt text and source notes are rejected', () => {
  const body = validBody();
  body.stills[0].alt = 'short';
  expectBad(body, /alt/i);
  const note = validBody();
  note.sourceNote = 'short';
  expectBad(note, /sourceNote/i);
});

test('declared MIME must agree with detected bytes', () => {
  const body = validBody();
  body.motion = upload(bytes.mp4, 'image/gif');
  expectBad(body, /MIME/i);
});

test('non-canonical and malformed base64 are rejected', () => {
  for (const value of ['not base64!', 'AAAAA', 'AAAA====']) {
    const body = validBody();
    body.motion.dataBase64 = value;
    expectBad(body, /base64/i);
  }
});

test('per-file and decoded-total limits fail before writing', () => {
  const oversized = validBody();
  oversized.motion = upload(Buffer.alloc(25 * 1024 * 1024 + 1, 1), 'video/mp4');
  // Signature validation remains real even when the size guard is checked first.
  oversized.motion.dataBase64 = Buffer.concat([bytes.mp4, Buffer.alloc(25 * 1024 * 1024 + 1 - bytes.mp4.length)]).toString('base64');
  expectBad(oversized, /25 MiB/i);

  const total = validBody();
  total.stills[0] = upload(Buffer.concat([bytes.png, Buffer.alloc(11 * 1024 * 1024)]), 'image/png');
  total.stills[1] = upload(Buffer.concat([bytes.jpg, Buffer.alloc(11 * 1024 * 1024)]), 'image/jpeg');
  total.stills[2] = upload(Buffer.concat([bytes.webp, Buffer.alloc(9 * 1024 * 1024)]), 'image/webp');
  expectBad(total, /30 MiB/i);
});

test('writer uses generated contained names, hashes, and protected URLs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-location-media-unit-'));
  try {
    const locationId = crypto.randomUUID();
    const parsed = parseLocationMediaSet(validBody());
    const media = await writeLocationMediaSet(root, locationId, parsed);
    assert.match(media.setId, /^[0-9a-f-]{36}$/);
    assert.equal(media.motion.file, 'motion.mp4');
    assert.deepEqual(media.stills.map((item) => item.file), ['still-1.png', 'still-2.jpg', 'still-3.webp']);
    assert.equal(media.motion.sha256, crypto.createHash('sha256').update(bytes.mp4).digest('hex'));
    assert.equal(media.motion.bytes, bytes.mp4.length);
    assert.equal(media.motion.url, `/api/location-media/${locationId}/${media.setId}/motion.mp4`);
    assert.equal('buffer' in media.motion, false);
    assert.equal('name' in media.motion, false);
    const directory = path.join(root, 'location-media', locationId, media.setId);
    assert.equal((await fs.readFile(path.join(directory, 'motion.mp4'))).equals(bytes.mp4), true);
    assert.equal((await fs.readFile(path.join(directory, 'still-3.webp'))).equals(bytes.webp), true);
    await assert.rejects(writeLocationMediaSet(root, '../escape', parsed), LocationMediaError);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('lookup returns only exact current or retained set members', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-location-media-find-'));
  try {
    const locationId = crypto.randomUUID();
    const current = await writeLocationMediaSet(root, locationId, parseLocationMediaSet(validBody()));
    const retained = await writeLocationMediaSet(root, locationId, parseLocationMediaSet(validBody()));
    const location = { media: current };
    assert.equal(findLocationMediaItem(location, [retained], current.setId, 'motion.mp4').item, current.motion);
    assert.equal(findLocationMediaItem(location, [retained], retained.setId, 'still-2.jpg').item, retained.stills[1]);
    assert.equal(findLocationMediaItem(location, [retained], retained.setId, '../motion.mp4'), null);
    assert.equal(findLocationMediaItem(location, [retained], crypto.randomUUID(), 'motion.mp4'), null);
    assert.equal(findLocationMediaItem(location, [retained], current.setId, 'unlisted.png'), null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('protected location media HTTP API', () => {
  let base;
  let child;
  let dataDir;
  let store;
  let sfwLocation;
  let nsfwLocation;
  let faction;
  let sfwOwner;
  let sfwGuest;
  let nsfwOwner;

  async function api(pathname, { cookie, body, ...options } = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${base}${pathname}`, {
      ...options,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { response, body: parsed, text };
  }

  async function signIn(lane, admin = false) {
    const response = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dob: '1990-01-01', lane, ...(admin ? { adminKey: 'owner-test-key' } : {}) }),
    });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';', 1)[0];
  }

  async function importMedia(locationId, cookie, body = validBody()) {
    return api(`/api/lore/${locationId}/media`, { method: 'PUT', cookie, body });
  }

  async function currentLocation(locationId, worldId, cookie) {
    const result = await api(`/api/worlds/${worldId}`, { cookie });
    assert.equal(result.response.status, 200);
    return result.body.bundle.lore.find((entry) => entry.id === locationId);
  }

  before(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-location-media-http-'));
    store = await import('./store.mjs');
    await store.initStore(dataDir);
    const db = store.getDb();
    const reach = db.worlds.find((world) => world.lane === 'sfw');
    const velvet = db.worlds.find((world) => world.lane === 'nsfw');
    sfwLocation = db.lore.find((entry) => entry.worldId === reach.id && entry.kind === 'location');
    nsfwLocation = db.lore.find((entry) => entry.worldId === velvet.id && entry.kind === 'location');
    faction = db.lore.find((entry) => entry.kind === 'faction');
    sfwLocation.worldId = reach.id;
    nsfwLocation.worldId = velvet.id;

    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['server/index.mjs'], {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HM_HOST: '0.0.0.0',
        HM_DATA_DIR: dataDir,
        HM_ADMIN_KEY: 'owner-test-key',
        HM_SECRET: 'test-only-session-secret',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let serverError = '';
    child.stderr.on('data', (chunk) => { serverError += chunk.toString(); });
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try {
        const response = await fetch(`${base}/api/health`);
        if (response.ok) { ready = true; break; }
      } catch { /* server is still starting */ }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(ready, true, `test server starts: ${serverError}`);
    sfwOwner = await signIn('sfw', true);
    sfwGuest = await signIn('sfw');
    nsfwOwner = await signIn('nsfw', true);
  });

  after(async () => {
    if (child && !child.killed) child.kill();
    if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
  });

  test('import requires age verification, owner access, a location, and its visible lane', async () => {
    const anonymous = await importMedia(sfwLocation.id, null);
    assert.equal(anonymous.response.status, 401);
    assert.equal(anonymous.body.code, 'AGE_GATE');

    const guest = await importMedia(sfwLocation.id, sfwGuest);
    assert.equal(guest.response.status, 403);
    assert.equal(guest.body.code, 'ADMIN_ONLY');

    const wrongKind = await importMedia(faction.id, sfwOwner);
    assert.equal(wrongKind.response.status, 400);
    assert.equal(wrongKind.body.code, 'BAD_LOCATION_KIND');

    const wrongLane = await importMedia(nsfwLocation.id, sfwOwner);
    assert.equal(wrongLane.response.status, 403);
    assert.equal(wrongLane.body.code, 'LANE_LOCKED');
  });

  test('owner import persists exact metadata and serves only protected private files', async () => {
    const imported = await importMedia(sfwLocation.id, sfwOwner);
    assert.equal(imported.response.status, 200, imported.text);
    const media = imported.body.item.media;
    assert.equal(media.stills.length, 3);
    assert.ok(media.motion);
    assert.equal(imported.body.bundle.lore.find((entry) => entry.id === sfwLocation.id).media.setId, media.setId);
    assert.equal(imported.text.includes(dataDir), false);
    assert.equal(/[A-Za-z]:\\/.test(imported.text), false);
    assert.equal(Object.hasOwn(imported.body.bundle, 'locationMediaHistory'), false);

    const expected = [
      [media.motion, bytes.mp4, 'video/mp4'],
      [media.stills[0], bytes.png, 'image/png'],
      [media.stills[1], bytes.jpg, 'image/jpeg'],
      [media.stills[2], bytes.webp, 'image/webp'],
    ];
    for (const [item, source, mime] of expected) {
      const response = await fetch(`${base}${item.url}`, { headers: { Cookie: sfwOwner } });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') || '', new RegExp(mime.replace('/', '\\/')));
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cache-control'), 'private, max-age=3600');
      assert.equal(Buffer.from(await response.arrayBuffer()).equals(source), true);
    }
    const publicFile = await fetch(`${base}${media.motion.url}`);
    assert.equal(publicFile.status, 401);

    await store.initStore(dataDir);
    const persisted = store.getDb().lore.find((entry) => entry.id === sfwLocation.id);
    assert.equal(persisted.media.setId, media.setId);
    assert.equal(typeof store.getDb().locationMediaHistory, 'object');
    assert.equal(Array.isArray(store.getDb().locationMediaHistory), false);
    assert.equal(Object.hasOwn(store.buildBundle(sfwLocation.worldId), 'locationMediaHistory'), false);
  });

  test('location edits preserve media and a media-bearing location cannot change kind', async () => {
    const imported = await importMedia(sfwLocation.id, sfwOwner);
    const setId = imported.body.item.media.setId;
    const patched = await api(`/api/lore/${sfwLocation.id}`, {
      method: 'PATCH', cookie: sfwOwner, body: { title: 'The Drowned Meridian — updated' },
    });
    assert.equal(patched.response.status, 200, patched.text);
    assert.equal(patched.body.item.media.setId, setId);

    const changed = await api(`/api/lore/${sfwLocation.id}`, {
      method: 'PATCH', cookie: sfwOwner, body: { kind: 'event' },
    });
    assert.equal(changed.response.status, 409);
    assert.equal(changed.body.code, 'LOCATION_MEDIA_KIND');
    const current = await currentLocation(sfwLocation.id, sfwLocation.worldId, sfwOwner);
    assert.equal(current.kind, 'location');
    assert.equal(current.media.setId, setId);
  });

  test('replacement retains old bytes and malformed replacement leaves active metadata unchanged', async () => {
    const first = await importMedia(sfwLocation.id, sfwOwner);
    const firstMedia = first.body.item.media;
    const replacementBody = validBody();
    replacementBody.sourceNote = 'A distinct owner-approved replacement for the same location.';
    replacementBody.motion = upload(bytes.gif, 'image/gif', 'Replacement motion of the same private location');
    const second = await importMedia(sfwLocation.id, sfwOwner, replacementBody);
    assert.equal(second.response.status, 200, second.text);
    assert.notEqual(second.body.item.media.setId, firstMedia.setId);

    const oldMotion = await fetch(`${base}${firstMedia.motion.url}`, { headers: { Cookie: sfwOwner } });
    assert.equal(oldMotion.status, 200);
    assert.equal(Buffer.from(await oldMotion.arrayBuffer()).equals(bytes.mp4), true);
    await store.initStore(dataDir);
    assert.ok(store.getDb().locationMediaHistory[sfwLocation.id].some((set) => set.setId === firstMedia.setId));

    const activeBeforeMalformed = second.body.item.media;
    const malformed = validBody();
    malformed.stills = malformed.stills.slice(0, 2);
    const rejected = await importMedia(sfwLocation.id, sfwOwner, malformed);
    assert.equal(rejected.response.status, 400);
    assert.equal(rejected.body.code, 'BAD_LOCATION_MEDIA');
    const current = await currentLocation(sfwLocation.id, sfwLocation.worldId, sfwOwner);
    assert.deepEqual(current.media, activeBeforeMalformed);
  });

  test('concurrent replacements create distinct current and retained sets with all files available', async () => {
    const first = await importMedia(sfwLocation.id, sfwOwner);
    const gifBody = validBody();
    gifBody.sourceNote = 'Concurrent GIF replacement for the exact same private location.';
    gifBody.motion = upload(bytes.gif, 'image/gif', 'Concurrent motion of the same private location');
    const mp4Body = validBody();
    mp4Body.sourceNote = 'Concurrent MP4 replacement for the exact same private location.';
    const [gif, mp4] = await Promise.all([
      importMedia(sfwLocation.id, sfwOwner, gifBody),
      importMedia(sfwLocation.id, sfwOwner, mp4Body),
    ]);
    assert.equal(gif.response.status, 200, gif.text);
    assert.equal(mp4.response.status, 200, mp4.text);
    const ids = [first.body.item.media.setId, gif.body.item.media.setId, mp4.body.item.media.setId];
    assert.equal(new Set(ids).size, 3);

    const current = await currentLocation(sfwLocation.id, sfwLocation.worldId, sfwOwner);
    assert.ok([gif.body.item.media.setId, mp4.body.item.media.setId].includes(current.media.setId));
    await store.initStore(dataDir);
    const history = store.getDb().locationMediaHistory[sfwLocation.id];
    for (const id of ids.filter((id) => id !== current.media.setId)) {
      assert.ok(history.some((set) => set.setId === id), `retains ${id}`);
    }
    for (const result of [first, gif, mp4]) {
      const response = await fetch(`${base}${result.body.item.media.motion.url}`, { headers: { Cookie: sfwOwner } });
      assert.equal(response.status, 200);
    }
  });

  test('wrong-lane, unknown, unlisted, and encoded traversal file requests are indistinguishable 404s', async () => {
    const adult = await importMedia(nsfwLocation.id, nsfwOwner);
    assert.equal(adult.response.status, 200, adult.text);
    const media = adult.body.item.media;
    const wrongLane = await api(media.motion.url, { cookie: sfwOwner });
    assert.equal(wrongLane.response.status, 404);
    assert.equal(wrongLane.body.code, 'NOT_FOUND');

    const paths = [
      `/api/location-media/${nsfwLocation.id}/${crypto.randomUUID()}/motion.mp4`,
      `/api/location-media/${nsfwLocation.id}/${media.setId}/unlisted.png`,
      `/api/location-media/${nsfwLocation.id}/${media.setId}/..%2Fmotion.mp4`,
    ];
    for (const pathname of paths) {
      const result = await api(pathname, { cookie: nsfwOwner });
      assert.equal(result.response.status, 404, pathname);
      assert.equal(result.body.code, 'NOT_FOUND');
    }
  });

  test('a persistence failure rolls back active media and retained history in memory', async () => {
    const first = await importMedia(sfwLocation.id, sfwOwner);
    assert.equal(first.response.status, 200, first.text);
    const active = first.body.item.media;
    const dbFile = path.join(dataDir, 'studio.json');
    const backup = path.join(dataDir, 'studio-backup.json');
    await fs.rename(dbFile, backup);
    await fs.mkdir(dbFile);
    let failed;
    try {
      failed = await importMedia(sfwLocation.id, sfwOwner, {
        ...validBody(), sourceNote: 'This valid set must roll back when persistence fails.',
      });
    } finally {
      await fs.rmdir(dbFile);
      await fs.rename(backup, dbFile);
    }
    assert.equal(failed.response.status, 500);
    assert.equal(failed.body.code, 'MEDIA_SAVE_FAILED');
    assert.equal(failed.text.includes(dataDir), false);
    const current = await currentLocation(sfwLocation.id, sfwLocation.worldId, sfwOwner);
    assert.deepEqual(current.media, active);
  });
});
