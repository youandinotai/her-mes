import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import {
  EDITOR_PREVIEW_EDITORS,
  EDITOR_PREVIEW_MAX_FRAME_BYTES,
  EDITOR_PREVIEW_TTL_MS,
  EditorPreviewError,
  createEditorPreviewHub,
  editorPreviewImageInfo,
  editorPreviewOwnerKey,
  normalizeEditorPreviewCode,
} from './editorPreview.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

function jpegHeader(width, height) {
  const app0 = Buffer.alloc(18);
  app0[0] = 0xff;
  app0[1] = 0xe0;
  app0.writeUInt16BE(16, 2);
  app0.write('JFIF\0', 4, 'ascii');
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

function webpVp8x(width, height) {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8X', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer.writeUIntLE(width - 1, 24, 3);
  buffer.writeUIntLE(height - 1, 27, 3);
  return buffer;
}

function webpVp8(width, height) {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8 ', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer[23] = 0x9d;
  buffer[24] = 0x01;
  buffer[25] = 0x2a;
  buffer.writeUInt16LE(width & 0x3fff, 26);
  buffer.writeUInt16LE(height & 0x3fff, 28);
  return buffer;
}

/* ---------- pure helpers ---------- */

test('normalizeEditorPreviewCode accepts typed codes and rejects wrong shapes', () => {
  assert.equal(normalizeEditorPreviewCode('abc-def'), 'ABC-DEF');
  assert.equal(normalizeEditorPreviewCode('abcdef'), 'ABC-DEF');
  assert.equal(normalizeEditorPreviewCode(' ABC DEF '), 'ABC-DEF');
  assert.equal(normalizeEditorPreviewCode('ab-cd'), '');
  assert.equal(normalizeEditorPreviewCode('ABC-DE0'), '', '0 is not in the code alphabet');
  assert.equal(normalizeEditorPreviewCode('ABC-DEI'), '', 'I is not in the code alphabet');
  assert.equal(normalizeEditorPreviewCode('ABC-DEFG'), '');
  assert.equal(normalizeEditorPreviewCode(null), '');
  assert.equal(normalizeEditorPreviewCode(123456), '');
});

test('editorPreviewOwnerKey hashes the cookie header instead of storing it', () => {
  const key = editorPreviewOwnerKey('hm_session=alpha');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(key.includes('hm_session'), false);
  assert.equal(key, editorPreviewOwnerKey('hm_session=alpha'), 'stable for one cookie');
  assert.notEqual(key, editorPreviewOwnerKey('hm_session=beta'), 'different cookies get different owners');
  assert.notEqual(key, editorPreviewOwnerKey(''));
});

test('editorPreviewImageInfo reads PNG, JPEG and WebP sizes from magic bytes', () => {
  assert.deepEqual(editorPreviewImageInfo(PNG_1X1), { mime: 'image/png', width: 1, height: 1 });
  assert.deepEqual(editorPreviewImageInfo(jpegHeader(3, 2)), { mime: 'image/jpeg', width: 3, height: 2 });
  assert.deepEqual(editorPreviewImageInfo(webpVp8x(1024, 768)), { mime: 'image/webp', width: 1024, height: 768 });
  assert.deepEqual(editorPreviewImageInfo(webpVp8(640, 360)), { mime: 'image/webp', width: 640, height: 360 });
  assert.equal(editorPreviewImageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(editorPreviewImageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null, 'JPEG without a frame header');
  assert.equal(editorPreviewImageInfo(Buffer.alloc(0)), null);
  assert.equal(editorPreviewImageInfo('not a buffer'), null);
  const lyingPng = Buffer.from(PNG_1X1);
  lyingPng.writeUInt32BE(0, 16);
  assert.equal(editorPreviewImageInfo(lyingPng), null, 'zero width is rejected');
});

test('the editor list matches the five adapters in menu order', () => {
  assert.deepEqual(
    EDITOR_PREVIEW_EDITORS.map((editor) => editor.id),
    ['blender', 'godot', 'unity', 'unreal', 'roblox'],
  );
  for (const editor of EDITOR_PREVIEW_EDITORS) {
    assert.equal(typeof editor.label, 'string');
    assert.ok(editor.summary.length > 10);
    assert.ok(editor.fileName.length > 4);
    assert.ok(Array.isArray(editor.steps) && editor.steps.length >= 2);
  }
});

/* ---------- hub ---------- */

function makeHub(options = {}) {
  let clock = Date.parse('2026-12-23T12:00:00.000Z');
  let step = 0;
  const hub = createEditorPreviewHub({
    now: () => clock,
    random: (max) => {
      step += 5;
      return step % max;
    },
    ...options,
  });
  return {
    hub,
    advance(ms) {
      clock += ms;
    },
    clock: () => clock,
  };
}

test('hub: start, push, status, frame and stop for one owner', () => {
  const { hub, advance, clock } = makeHub();
  const session = hub.create({ editor: 'blender', ownerKey: 'owner-a' });
  assert.match(session.code, /^[A-HJ-KM-NP-Z2-9]{3}-[A-HJ-KM-NP-Z2-9]{3}$/);
  assert.equal(session.editor, 'blender');
  assert.equal(session.frames, 0);
  assert.equal(session.lastSeenAt, null);
  assert.equal(session.width, 0);
  assert.equal(session.height, 0);
  assert.equal(Date.parse(session.expiresAt) - Date.parse(session.createdAt), EDITOR_PREVIEW_TTL_MS);
  assert.equal(hub.frame({ code: session.code, ownerKey: 'owner-a' }), null, 'no frame before the first push');

  advance(500);
  const pushed = hub.push({ code: session.code.toLowerCase().replace('-', ''), contentType: 'image/png; charset=binary', bytes: PNG_1X1 });
  assert.equal(pushed.frames, 1);
  assert.equal(pushed.width, 1);
  assert.equal(pushed.height, 1);
  assert.equal(pushed.lastSeenAt, new Date(clock()).toISOString());

  const frame = hub.frame({ code: session.code, ownerKey: 'owner-a' });
  assert.equal(frame.contentType, 'image/png');
  assert.equal(frame.bytes.equals(PNG_1X1), true);
  assert.equal(frame.frames, 1);

  advance(1000);
  hub.push({ code: session.code, contentType: 'image/jpeg', bytes: jpegHeader(3, 2) });
  const status = hub.status({ code: session.code, ownerKey: 'owner-a' });
  assert.equal(status.frames, 2);
  assert.equal(status.width, 3);
  assert.equal(status.height, 2);

  assert.deepEqual(hub.stop({ code: session.code, ownerKey: 'owner-a' }), { ok: true });
  assert.throws(() => hub.status({ code: session.code, ownerKey: 'owner-a' }), (error) => error instanceof EditorPreviewError && error.status === 404 && error.code === 'UNKNOWN_CODE');
  assert.throws(() => hub.push({ code: session.code, contentType: 'image/png', bytes: PNG_1X1 }), (error) => error.status === 404);
  assert.throws(() => hub.create({ editor: 'notepad', ownerKey: 'owner-a' }), (error) => error.status === 400 && error.code === 'UNKNOWN_EDITOR');
});

test('hub: one session per browser owner and other owners cannot see or stop it', () => {
  const { hub } = makeHub();
  const first = hub.create({ editor: 'blender', ownerKey: 'owner-a' });
  const second = hub.create({ editor: 'unity', ownerKey: 'owner-b' });
  assert.notEqual(first.code, second.code);

  const replacement = hub.create({ editor: 'godot', ownerKey: 'owner-a' });
  assert.notEqual(replacement.code, first.code);
  assert.throws(() => hub.status({ code: first.code, ownerKey: 'owner-a' }), (error) => error.status === 404, 'old code is gone');
  assert.equal(hub.status({ code: replacement.code, ownerKey: 'owner-a' }).editor, 'godot');
  assert.equal(hub.status({ code: second.code, ownerKey: 'owner-b' }).editor, 'unity', 'other owner keeps the session');

  assert.throws(() => hub.status({ code: second.code, ownerKey: 'owner-a' }), (error) => error.status === 404);
  assert.throws(() => hub.frame({ code: second.code, ownerKey: 'owner-a' }), (error) => error.status === 404);
  assert.throws(() => hub.stop({ code: second.code, ownerKey: 'owner-a' }), (error) => error.status === 404);
  assert.throws(() => hub.status({ code: second.code, ownerKey: 'owner-c' }), (error) => error.status === 404);
});

test('hub: push validation gives 415, 400, 413 and 404 for bad frames', () => {
  const { hub } = makeHub();
  const session = hub.create({ editor: 'godot', ownerKey: 'owner-a' });
  const push = (contentType, bytes) => hub.push({ code: session.code, contentType, bytes });
  const expects = (status, code, run) => assert.throws(run, (error) => error instanceof EditorPreviewError && error.status === status && error.code === code);

  expects(415, 'UNSUPPORTED_FRAME', () => push('image/gif', PNG_1X1));
  expects(415, 'UNSUPPORTED_FRAME', () => push('text/plain', PNG_1X1));
  expects(415, 'UNSUPPORTED_FRAME', () => push(undefined, PNG_1X1));
  expects(400, 'INVALID_FRAME', () => push('image/png', Buffer.from('not an image at all')));
  expects(400, 'INVALID_FRAME', () => push('image/jpeg', PNG_1X1));
  expects(400, 'INVALID_FRAME', () => push('image/png', Buffer.alloc(0)));
  expects(400, 'INVALID_FRAME', () => push('image/png', {}));
  expects(413, 'FRAME_TOO_LARGE', () => push('image/png', Buffer.concat([PNG_1X1, Buffer.alloc(EDITOR_PREVIEW_MAX_FRAME_BYTES)])));
  expects(404, 'UNKNOWN_CODE', () => hub.push({ code: 'ZZZ-ZZZ', contentType: 'image/png', bytes: PNG_1X1 }));
  expects(404, 'UNKNOWN_CODE', () => hub.push({ code: 'bad-code', contentType: 'image/png', bytes: PNG_1X1 }));
  assert.equal(hub.status({ code: session.code, ownerKey: 'owner-a' }).frames, 0, 'no rejected push changed the session');

  const tiny = makeHub({ maxFrameBytes: 16 }).hub;
  const small = tiny.create({ editor: 'blender', ownerKey: 'owner-a' });
  assert.throws(
    () => tiny.push({ code: small.code, contentType: 'image/png', bytes: PNG_1X1 }),
    (error) => error.status === 413,
    'the frame limit is configurable',
  );
});

test('hub: sessions expire after the TTL and stop answering', () => {
  const { hub, advance } = makeHub();
  const session = hub.create({ editor: 'unreal', ownerKey: 'owner-a' });
  advance(EDITOR_PREVIEW_TTL_MS - 1);
  assert.equal(hub.status({ code: session.code, ownerKey: 'owner-a' }).code, session.code, 'still valid just before the TTL');

  advance(1);
  assert.throws(() => hub.status({ code: session.code, ownerKey: 'owner-a' }), (error) => error.status === 410 && error.code === 'EDITOR_PREVIEW_EXPIRED');
  assert.throws(() => hub.push({ code: session.code, contentType: 'image/png', bytes: PNG_1X1 }), (error) => error.status === 404, 'expired sessions are removed after status noticed it');

  const again = hub.create({ editor: 'unreal', ownerKey: 'owner-a' });
  advance(EDITOR_PREVIEW_TTL_MS + 1);
  assert.throws(() => hub.push({ code: again.code, contentType: 'image/png', bytes: PNG_1X1 }), (error) => error.status === 410 && error.code === 'EDITOR_PREVIEW_EXPIRED');
  assert.equal(hub.sweep(), 0, 'push already removed the expired session');

  const third = hub.create({ editor: 'roblox', ownerKey: 'owner-b' });
  advance(EDITOR_PREVIEW_TTL_MS);
  assert.equal(hub.sweep(), 1);
  assert.throws(() => hub.status({ code: third.code, ownerKey: 'owner-b' }), (error) => error.status === 404);
});

test('hub: codes never collide while a session with that code is active', () => {
  let calls = 0;
  const hub = createEditorPreviewHub({
    now: () => 1_000_000,
    random: () => (calls++ < 6 ? 0 : calls),
  });
  const first = hub.create({ editor: 'blender', ownerKey: 'owner-a' });
  const second = hub.create({ editor: 'unity', ownerKey: 'owner-b' });
  assert.equal(first.code, 'AAA-AAA');
  assert.notEqual(second.code, first.code);
});

/* ---------- HTTP against a real server process ---------- */

let child;
let base;
let dataDir;
let cookie;
let otherCookie;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function newSessionCookie() {
  const response = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dob: '1990-01-01', lane: 'sfw' }),
  });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

function call(pathname, init = {}, who = cookie) {
  const headers = { ...(init.headers || {}) };
  if (who) headers.Cookie = who;
  return fetch(`${base}${pathname}`, { ...init, headers });
}

const postJson = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function push(code, body, contentType = 'image/png') {
  const headers = contentType ? { 'Content-Type': contentType } : {};
  return fetch(`${base}/api/editor-preview/push?code=${encodeURIComponent(code)}`, { method: 'POST', headers, body });
}

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-editor-preview-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HM_HOST: '127.0.0.1',
      HM_DATA_DIR: dataDir,
      HM_SECRET: 'test-only-session-secret',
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
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'test server starts');
  cookie = await newSessionCookie();
  await new Promise((resolve) => setTimeout(resolve, 10));
  otherCookie = await newSessionCookie();
  assert.notEqual(otherCookie, cookie, 'two browser sessions have different cookies');
});

after(async () => {
  if (child && !child.killed) child.kill();
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

test('http: editor preview routes require the 21+ session except adapter push', async () => {
  const editors = await call('/api/editor-preview/editors', {}, null);
  assert.equal(editors.status, 401);
  assert.equal((await editors.json()).code, 'AGE_GATE');
  assert.equal((await call('/api/editor-preview/start', postJson({ editor: 'blender' }), null)).status, 401);
  assert.equal((await call('/api/editor-preview/status?code=ABC-DEF', {}, null)).status, 401);
  assert.equal((await call('/api/editor-preview/frame?code=ABC-DEF', {}, null)).status, 401);
  assert.equal((await call('/api/editor-preview/adapters/blender', {}, null)).status, 401);
  assert.equal((await call('/api/editor-preview/start', postJson({ editor: 'blender' }), 'hm_session=forged.value')).status, 401);
});

test('http: editors list comes from the server in menu order', async () => {
  const response = await call('/api/editor-preview/editors');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.deepEqual(
    body.editors.map((editor) => editor.id),
    ['blender', 'godot', 'unity', 'unreal', 'roblox'],
  );
  assert.deepEqual(
    body.editors.map((editor) => editor.label),
    ['Blender', 'Godot', 'Unity', 'Unreal Engine', 'Roblox Studio'],
  );
  assert.equal(body.pollMs, 600);
  assert.equal(body.ttlMs, EDITOR_PREVIEW_TTL_MS);
  assert.equal(body.maxFrameBytes, EDITOR_PREVIEW_MAX_FRAME_BYTES);
  for (const editor of body.editors) {
    assert.ok(editor.summary.length > 0);
    assert.ok(editor.fileName.length > 0);
    assert.ok(editor.steps.length >= 2);
  }
  const bad = await call('/api/editor-preview/start', postJson({ editor: 'notepad' }));
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).code, 'UNKNOWN_EDITOR');
  const empty = await call('/api/editor-preview/start', postJson({}));
  assert.equal(empty.status, 400);
});

test('http: pairing code flow with an adapter push that has no cookie', async () => {
  const started = await call('/api/editor-preview/start', postJson({ editor: 'blender' }));
  assert.equal(started.status, 201);
  const { session } = await started.json();
  assert.match(session.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  assert.equal(session.editor, 'blender');
  assert.equal(session.frames, 0);

  const waiting = await call(`/api/editor-preview/status?code=${session.code}`);
  assert.equal(waiting.status, 200);
  assert.equal((await waiting.json()).session.frames, 0);
  assert.equal((await call(`/api/editor-preview/frame?code=${session.code}`)).status, 204);

  const firstPush = await push(session.code.toLowerCase().replace('-', ''), PNG_1X1);
  assert.equal(firstPush.status, 200);
  const pushed = await firstPush.json();
  assert.equal(pushed.ok, true);
  assert.equal(pushed.session.frames, 1);
  assert.equal(pushed.session.width, 1);
  assert.equal(pushed.session.height, 1);

  const frame = await call(`/api/editor-preview/frame?code=${session.code}`);
  assert.equal(frame.status, 200);
  assert.equal(frame.headers.get('content-type'), 'image/png');
  assert.equal(frame.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(frame.headers.get('x-editor-preview-frame'), '1');
  assert.equal(Buffer.from(await frame.arrayBuffer()).equals(PNG_1X1), true);

  const secondPush = await push(session.code, jpegHeader(640, 360), 'image/jpeg');
  assert.equal(secondPush.status, 200);
  const status = await (await call(`/api/editor-preview/status?code=${session.code}`)).json();
  assert.equal(status.session.frames, 2);
  assert.equal(status.session.width, 640);
  assert.equal(status.session.height, 360);
  assert.equal(typeof status.session.lastSeenAt, 'string');
  const jpeg = await call(`/api/editor-preview/frame?code=${session.code}`);
  assert.equal(jpeg.headers.get('content-type'), 'image/jpeg');
  assert.equal(jpeg.headers.get('x-editor-preview-frame'), '2');

  const stopped = await call('/api/editor-preview/stop', postJson({ code: session.code }));
  assert.equal(stopped.status, 200);
  assert.deepEqual(await stopped.json(), { ok: true });
  const afterStop = await push(session.code, PNG_1X1);
  assert.equal(afterStop.status, 404);
  assert.equal((await afterStop.json()).code, 'UNKNOWN_CODE');
  assert.equal((await call(`/api/editor-preview/status?code=${session.code}`)).status, 404);
  assert.equal((await call(`/api/editor-preview/frame?code=${session.code}`)).status, 404);
  assert.equal((await call('/api/editor-preview/stop', postJson({ code: session.code }))).status, 404);
});

test('http: bad pushes return JSON errors for type, pixels and size', async () => {
  const { session } = await (await call('/api/editor-preview/start', postJson({ editor: 'godot' }))).json();

  const wrongType = await push(session.code, PNG_1X1, 'image/gif');
  assert.equal(wrongType.status, 415);
  assert.deepEqual(await wrongType.json(), { error: 'Frames must be PNG, JPEG or WebP images.', code: 'UNSUPPORTED_FRAME' });

  const plain = await push(session.code, 'hello', 'text/plain');
  assert.equal(plain.status, 415);

  const garbage = await push(session.code, Buffer.from('this is not an image'), 'image/png');
  assert.equal(garbage.status, 400);
  assert.equal((await garbage.json()).code, 'INVALID_FRAME');

  const mismatched = await push(session.code, PNG_1X1, 'image/jpeg');
  assert.equal(mismatched.status, 400);
  assert.equal((await mismatched.json()).code, 'INVALID_FRAME');

  const empty = await push(session.code, Buffer.alloc(0), 'image/png');
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).code, 'INVALID_FRAME');

  const huge = await push(session.code, Buffer.alloc(EDITOR_PREVIEW_MAX_FRAME_BYTES + 2048, 0x41), 'image/png');
  assert.equal(huge.status, 413);
  assert.equal((await huge.json()).code, 'FRAME_TOO_LARGE');

  const unknown = await push('ZZZ-ZZZ', PNG_1X1);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).code, 'UNKNOWN_CODE');

  const status = await (await call(`/api/editor-preview/status?code=${session.code}`)).json();
  assert.equal(status.session.frames, 0, 'rejected pushes left the session empty');
  await call('/api/editor-preview/stop', postJson({ code: session.code }));
});

test('http: another browser owner cannot read, stop or replace this preview', async () => {
  const { session } = await (await call('/api/editor-preview/start', postJson({ editor: 'unity' }))).json();
  await push(session.code, PNG_1X1);

  assert.equal((await call(`/api/editor-preview/status?code=${session.code}`, {}, otherCookie)).status, 404);
  assert.equal((await call(`/api/editor-preview/frame?code=${session.code}`, {}, otherCookie)).status, 404);
  assert.equal((await call('/api/editor-preview/stop', postJson({ code: session.code }), otherCookie)).status, 404);
  assert.equal((await call(`/api/editor-preview/status?code=${session.code}`)).status, 200, 'the owner still has the session');

  const second = await (await call('/api/editor-preview/start', postJson({ editor: 'roblox' }), otherCookie)).json();
  assert.notEqual(second.session.code, session.code, 'two owners get different codes');
  assert.equal((await call(`/api/editor-preview/status?code=${second.session.code}`)).status, 404);
  assert.equal((await call(`/api/editor-preview/status?code=${second.session.code}`, {}, otherCookie)).status, 200);

  await call('/api/editor-preview/stop', postJson({ code: session.code }));
  await call('/api/editor-preview/stop', postJson({ code: second.session.code }), otherCookie);
});

test('http: adapter downloads carry the right file names and real content', async () => {
  const blender = await call('/api/editor-preview/adapters/blender');
  assert.equal(blender.status, 200);
  assert.equal(blender.headers.get('content-disposition'), 'attachment; filename="hermes_editor_preview_blender.py"');
  assert.match(blender.headers.get('content-type'), /^text\/plain/);
  assert.equal(blender.headers.get('x-content-type-options'), 'nosniff');
  const blenderSource = await blender.text();
  assert.match(blenderSource, /"name": "Her-Me Editor Preview"/);
  assert.match(blenderSource, /bpy\.ops\.render\.opengl\(write_still=True, view_context=False\)/);
  assert.match(blenderSource, /temp_override/);
  assert.match(blenderSource, /\/api\/editor-preview\/push\?code=/);
  assert.doesNotMatch(blenderSource, /PAIRING_CODE = ""/, 'Blender takes the code from the panel');

  const unity = await call('/api/editor-preview/adapters/unity');
  assert.equal(unity.status, 200);
  assert.equal(unity.headers.get('content-disposition'), 'attachment; filename="HerMesEditorPreview.cs"');
  const unitySource = await unity.text();
  assert.match(unitySource, /MenuItem\("Tools\/Her-Me\/Editor Preview"\)/);
  assert.match(unitySource, /EncodeToPNG\(\)/);
  assert.match(unitySource, /\/api\/editor-preview\/push\?code=/);

  const unreal = await call('/api/editor-preview/adapters/unreal');
  assert.equal(unreal.status, 200);
  assert.equal(unreal.headers.get('content-disposition'), 'attachment; filename="hermes_editor_preview_unreal.py"');
  const unrealSource = await unreal.text();
  assert.match(unrealSource, /unreal\.AutomationLibrary\.take_high_res_screenshot\(/);
  assert.match(unrealSource, /unreal\.register_slate_post_tick_callback\(/);
  assert.match(unrealSource, /\/api\/editor-preview\/push\?code=/);

  const godot = await call('/api/editor-preview/adapters/godot');
  assert.equal(godot.status, 200);
  assert.equal(godot.headers.get('content-type'), 'application/zip');
  assert.equal(godot.headers.get('content-disposition'), 'attachment; filename="hermes_editor_preview_godot.zip"');
  const godotZip = await JSZip.loadAsync(Buffer.from(await godot.arrayBuffer()));
  const godotNames = Object.values(godotZip.files).filter((entry) => !entry.dir).map((entry) => entry.name).sort();
  assert.deepEqual(godotNames, [
    'addons/hermes_editor_preview/README.txt',
    'addons/hermes_editor_preview/plugin.cfg',
    'addons/hermes_editor_preview/plugin.gd',
  ]);
  const pluginCfg = await godotZip.file('addons/hermes_editor_preview/plugin.cfg').async('string');
  assert.match(pluginCfg, /script="plugin\.gd"/);
  const pluginGd = await godotZip.file('addons/hermes_editor_preview/plugin.gd').async('string');
  assert.match(pluginGd, /EditorInterface\.get_editor_viewport_3d\(0\)/);
  assert.match(pluginGd, /request_raw\(url, \["Content-Type: image\/png"\], HTTPClient\.METHOD_POST, png\)/);
  assert.match(pluginGd, /\/api\/editor-preview\/push\?code=/);
  assert.match(pluginGd, /^@tool/m);

  const roblox = await call('/api/editor-preview/adapters/roblox');
  assert.equal(roblox.status, 200);
  assert.equal(roblox.headers.get('content-type'), 'application/zip');
  assert.equal(roblox.headers.get('content-disposition'), 'attachment; filename="hermes_editor_preview_roblox.zip"');
  const robloxZip = await JSZip.loadAsync(Buffer.from(await roblox.arrayBuffer()));
  assert.deepEqual(Object.values(robloxZip.files).filter((entry) => !entry.dir).map((entry) => entry.name).sort(), [
    'README.txt',
    'hermes_editor_preview_roblox.cmd',
    'hermes_editor_preview_roblox.ps1',
  ]);
  const ps1 = await robloxZip.file('hermes_editor_preview_roblox.ps1').async('string');
  assert.match(ps1, /CopyFromScreen\(/);
  assert.match(ps1, /RobloxStudioBeta/);
  assert.match(ps1, /\/api\/editor-preview\/push\?code=/);
  const cmd = await robloxZip.file('hermes_editor_preview_roblox.cmd').async('string');
  assert.match(cmd, /hermes_editor_preview_roblox\.ps1/);

  const missing = await call('/api/editor-preview/adapters/notepad');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'UNKNOWN_EDITOR');
  const traversal = await call('/api/editor-preview/adapters/..%2F..%2Fpackage.json');
  assert.equal(traversal.status, 404);
});
