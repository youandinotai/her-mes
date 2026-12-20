import assert from 'node:assert/strict';
import { test } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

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
