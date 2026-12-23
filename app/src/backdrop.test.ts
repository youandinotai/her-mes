// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACKDROP_PRESETS,
  BACKDROP_IMAGE_KEY,
  BACKDROP_STORAGE_KEY,
  DEFAULT_BACKDROP_SETTINGS,
  MAX_BACKDROP_IMAGE_CHARS,
  clearBackdropImage,
  isBackdropImageFile,
  isBackdropImageDataUrl,
  isBackdropSettings,
  loadBackdropImage,
  loadBackdropSettings,
  resolveBackdropSettings,
  saveBackdropImage,
  saveBackdropSettings,
} from './backdrop.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function memoryStorage(limited = false) {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      if (limited) throw new Error('QuotaExceededError');
      values.set(key, String(value));
    },
    removeItem: (key) => { values.delete(key); },
  };
}

test('backdrop presets are Carbon, the AIRI-adapted Colorful Wave, and Custom image', () => {
  assert.deepEqual(BACKDROP_PRESETS.map((preset) => preset.id), ['carbon', 'colorful-wave', 'custom']);
  assert.deepEqual(BACKDROP_PRESETS.map((preset) => preset.label), ['Carbon ground', 'Colorful Wave', 'Custom image']);
  const wave = BACKDROP_PRESETS.find((preset) => preset.id === 'colorful-wave');
  assert.match(wave.credit, /AIRI \(MIT\)/);
  assert.equal(wave.description, 'Animated waves over a cross grid.');
  assert.deepEqual(DEFAULT_BACKDROP_SETTINGS, { preset: 'carbon', blur: false });
});

test('backdrop settings persist, validate, and fail closed to the carbon default', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadBackdropSettings(storage), DEFAULT_BACKDROP_SETTINGS);
  assert.equal(saveBackdropSettings({ preset: 'colorful-wave', blur: false }, storage), true);
  assert.deepEqual(loadBackdropSettings(storage), { preset: 'colorful-wave', blur: false });
  assert.equal(saveBackdropSettings({ preset: 'colorful-wave', blur: true }, storage), true);
  assert.deepEqual(loadBackdropSettings(storage), { preset: 'colorful-wave', blur: true });

  storage.setItem(BACKDROP_STORAGE_KEY, '{broken');
  assert.deepEqual(loadBackdropSettings(storage), DEFAULT_BACKDROP_SETTINGS);
  storage.setItem(BACKDROP_STORAGE_KEY, JSON.stringify({ preset: 'neon', blur: 'yes' }));
  assert.deepEqual(loadBackdropSettings(storage), DEFAULT_BACKDROP_SETTINGS);
  storage.setItem(BACKDROP_STORAGE_KEY, JSON.stringify({ preset: 'aurora', blur: false }));
  assert.deepEqual(loadBackdropSettings(storage), DEFAULT_BACKDROP_SETTINGS);
  assert.equal(saveBackdropSettings({ preset: 'neon', blur: false }, storage), false);
  assert.equal(isBackdropSettings({ preset: 'carbon', blur: false }), true);
  assert.equal(isBackdropSettings({ preset: 'carbon' }), false);
  assert.equal(loadBackdropSettings(null).preset, 'carbon');
});

test('a custom backdrop needs a stored local image or it falls back to carbon', () => {
  const storage = memoryStorage();
  saveBackdropSettings({ preset: 'custom', blur: true }, storage);
  assert.deepEqual(loadBackdropSettings(storage), { preset: 'carbon', blur: true });

  assert.equal(saveBackdropImage(PNG, storage), true);
  assert.equal(loadBackdropImage(storage), PNG);
  assert.deepEqual(loadBackdropSettings(storage), { preset: 'custom', blur: true });

  clearBackdropImage(storage);
  assert.equal(loadBackdropImage(storage), null);
  assert.deepEqual(loadBackdropSettings(storage), { preset: 'carbon', blur: true });
  assert.deepEqual(resolveBackdropSettings({ preset: 'custom', blur: false }, null), { preset: 'carbon', blur: false });
  assert.deepEqual(resolveBackdropSettings({ preset: 'custom', blur: false }, PNG), { preset: 'custom', blur: false });
});

test('custom backdrop images accept only local image data under the storage cap', () => {
  assert.equal(isBackdropImageDataUrl(PNG), true);
  assert.equal(isBackdropImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'), true);
  assert.equal(isBackdropImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isBackdropImageDataUrl('javascript:alert(1)'), false);
  assert.equal(isBackdropImageDataUrl('https://example.com/a.png'), false);
  assert.equal(isBackdropImageDataUrl(''), false);
  assert.equal(isBackdropImageDataUrl(`data:image/png;base64,${'A'.repeat(MAX_BACKDROP_IMAGE_CHARS)}`), false);

  assert.equal(isBackdropImageFile('image/png'), true);
  assert.equal(isBackdropImageFile('image/webp'), true);
  assert.equal(isBackdropImageFile('image/svg+xml'), false);
  assert.equal(isBackdropImageFile('application/pdf'), false);

  const storage = memoryStorage();
  assert.equal(saveBackdropImage('data:text/html;base64,PHNjcmlwdD4=', storage), false);
  assert.equal(storage.values.has(BACKDROP_IMAGE_KEY), false);

  const full = memoryStorage(true);
  assert.equal(saveBackdropImage(PNG, full), false);
  assert.equal(saveBackdropSettings({ preset: 'colorful-wave', blur: false }, full), false);
});
