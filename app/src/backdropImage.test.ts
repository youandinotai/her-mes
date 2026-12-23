// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_BACKDROP_IMAGE_CHARS } from './backdrop.ts';
import { prepareBackdropImage } from './backdropImage.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';
const HUGE = `data:image/png;base64,${'A'.repeat(MAX_BACKDROP_IMAGE_CHARS)}`;

function fakeIo(overrides = {}) {
  const calls = { read: 0, decode: 0, shrink: 0 };
  const io = {
    readAsDataUrl: async () => { calls.read += 1; return PNG; },
    decode: async () => { calls.decode += 1; return {}; },
    shrink: async () => { calls.shrink += 1; return JPEG; },
    ...overrides,
  };
  return { io, calls };
}

test('prepareBackdropImage rejects files that are not PNG, JPEG, WebP or GIF before reading them', async () => {
  const { io, calls } = fakeIo();
  await assert.rejects(
    prepareBackdropImage({ type: 'image/svg+xml' }, io),
    /Use a PNG, JPEG, WebP or GIF image/,
  );
  await assert.rejects(
    prepareBackdropImage({ type: 'application/pdf' }, io),
    /Use a PNG, JPEG, WebP or GIF image/,
  );
  assert.equal(calls.read, 0);
});

test('prepareBackdropImage rejects a corrupt or unreadable image even when it is small', async () => {
  const { io, calls } = fakeIo({
    readAsDataUrl: async () => 'data:image/png;base64,AQID',
    decode: async () => { throw new Error('decode failed'); },
  });
  await assert.rejects(prepareBackdropImage({ type: 'image/png' }, io), /not a readable image/);
  assert.equal(calls.shrink, 0);
});

test('prepareBackdropImage keeps a valid small image as-is without shrinking', async () => {
  const { io, calls } = fakeIo();
  assert.equal(await prepareBackdropImage({ type: 'image/png' }, io), PNG);
  assert.equal(calls.decode, 1);
  assert.equal(calls.shrink, 0);
});

test('prepareBackdropImage shrinks an oversized image to JPEG and rejects one that stays too large', async () => {
  const shrunk = fakeIo({ readAsDataUrl: async () => HUGE });
  assert.equal(await prepareBackdropImage({ type: 'image/png' }, shrunk.io), JPEG);
  assert.equal(shrunk.calls.shrink, 1);

  const stillHuge = fakeIo({ readAsDataUrl: async () => HUGE, shrink: async () => HUGE });
  await assert.rejects(prepareBackdropImage({ type: 'image/png' }, stillHuge.io), /too large for browser storage/);

  const brokenShrink = fakeIo({
    readAsDataUrl: async () => HUGE,
    shrink: async () => { throw new Error('canvas failed'); },
  });
  await assert.rejects(prepareBackdropImage({ type: 'image/png' }, brokenShrink.io), /too large for browser storage/);

  const nonImageShrink = fakeIo({ readAsDataUrl: async () => HUGE, shrink: async () => 'data:text/html;base64,PHNjcmlwdD4=' });
  await assert.rejects(prepareBackdropImage({ type: 'image/png' }, nonImageShrink.io), /too large for browser storage/);
});
