// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

import {
  HER_STYLE_KEY,
  chatHerLook,
  getHerStyle,
  loadHerStyle,
  resetHerStyleForTest,
  sanitizeHerStyle,
  setHerStyle,
  subscribeHerStyle,
} from './herStyle.ts';
import { OUTFIT_ART_CATEGORIES, wearGif, wearStill } from './cardArt.ts';
import { WARDROBE, findLook, wornItems } from './herWardrobe.ts';

const item = (category: string, lane?: string) =>
  WARDROBE.find((entry) => entry.category === category && (!lane || entry.lane === lane));

test('chat her look follows the selected preset when nothing is worn', () => {
  const look = chatHerLook(sanitizeHerStyle({ portrait: 'ink', name: 'Ava', wearing: [] }), 'sfw');
  assert.equal(look.dressed, false);
  assert.equal(look.gif, '/api/her-images/look-ink.gif');
  assert.equal(look.still, '/api/her-images/look-ink.jpg');
  assert.equal(look.name, 'Ava');
  assert.equal(look.presetName, 'Ink bob');
  assert.equal(look.outfit, null);
  assert.equal(look.items.length, 0);

  const blank = chatHerLook(sanitizeHerStyle({ name: '   ' }), 'sfw');
  assert.equal(blank.gif, '/api/her-images/look-solar.gif');
  assert.equal(blank.name, findLook('solar').name);
});

test('an adult preset never loads in a safe chat; 21+ chat plays it', () => {
  const style = sanitizeHerStyle({ portrait: 'dusk', wearing: [] });
  assert.equal(style.portrait, 'dusk', 'the saved adult preset is kept');
  const safe = chatHerLook(style, 'sfw');
  assert.equal(safe.gif, '/api/her-images/look-solar.gif');
  assert.equal(safe.presetName, 'Solar blonde');
  assert.equal(safe.gif.includes('nsfw'), false);
  assert.equal(safe.still.includes('nsfw'), false);
  const adult = chatHerLook(style, 'nsfw');
  assert.equal(adult.gif, '/api/her-images/nsfw-dusk.gif');
  assert.equal(adult.presetName, 'Dusk');
});

test('worn outfits change the chat GIF and whole outfits beat accessories', () => {
  const gown = item('Evening gowns', 'sfw');
  const shoes = item('Shoes', 'sfw');
  const jewellery = item('Jewellery', 'sfw');
  const style = sanitizeHerStyle({ portrait: 'solar', wearing: [shoes.id, jewellery.id, gown.id] });
  const look = chatHerLook(style, 'sfw');
  assert.equal(look.dressed, true);
  assert.equal(look.outfitCategory, 'Evening gowns');
  assert.equal(look.gif, '/api/her-images/wear-evening-gowns.gif');
  assert.equal(look.still, '/api/her-images/wear-evening-gowns.jpg');
  assert.equal(look.outfit, 'Evening gowns +2');
  assert.equal(look.items.length, 3);

  assert.equal(chatHerLook(sanitizeHerStyle({ wearing: [shoes.id] }), 'sfw').gif, '/api/her-images/wear-shoes.gif');
  assert.equal(
    chatHerLook(sanitizeHerStyle({ wearing: [jewellery.id] }), 'sfw').gif,
    '/api/her-images/wear-jewellery.gif',
  );
});

test('21+ outfits use gated art and never reach a safe-lane chat', () => {
  const lingerie = item('Lingerie');
  const shoes = item('Shoes', 'sfw');
  const wearing = [lingerie.id, shoes.id];

  const safe = chatHerLook(sanitizeHerStyle({ wearing }), 'sfw');
  assert.equal(safe.dressed, true);
  assert.equal(safe.outfitCategory, 'Shoes');
  assert.equal(safe.gif, '/api/her-images/wear-shoes.gif');
  assert.equal(safe.items.length, 1);

  const adult = chatHerLook(sanitizeHerStyle({ wearing }), 'nsfw');
  assert.equal(adult.outfitCategory, 'Lingerie');
  assert.equal(adult.gif, '/api/her-images/nsfw-wear-lingerie.gif');
  assert.equal(adult.still, '/api/her-images/nsfw-wear-lingerie.jpg');

  const onlyAdult = chatHerLook(sanitizeHerStyle({ wearing: [lingerie.id] }), 'sfw');
  assert.equal(onlyAdult.dressed, false);
  assert.equal(onlyAdult.gif, '/api/her-images/look-solar.gif');

  for (const category of ['Role-play costumes', 'Play accessories', 'Stockings']) {
    const look = chatHerLook(sanitizeHerStyle({ wearing: [item(category).id] }), 'nsfw');
    assert.match(look.gif, /^\/api\/her-images\/nsfw-wear-[a-z-]+\.gif$/);
  }
});

test('style sanitizer keeps only real looks and wardrobe items', () => {
  const style = sanitizeHerStyle({ portrait: 'bogus', wearing: ['nope', 'shoes-1', 'shoes-1'], name: 42 });
  assert.equal(style.portrait, 'solar');
  assert.deepEqual(style.wearing, ['shoes-1']);
  assert.equal(style.name, 'Aaleya');
  assert.equal(HER_STYLE_KEY, 'hm_her_look');
});

test('wornItems keeps only the items the active lane can show', () => {
  const lingerie = item('Lingerie');
  const shoes = item('Shoes', 'sfw');
  const wearing = [lingerie.id, shoes.id];
  assert.deepEqual(wornItems(wearing, 'sfw').map((entry) => entry.id), [shoes.id]);
  assert.deepEqual(wornItems(wearing, 'nsfw').map((entry) => entry.id), [lingerie.id, shoes.id]);
  assert.deepEqual(wornItems(['missing-id'], 'nsfw'), []);
});

test('the style store saves the look and worn items, notifies, and survives storage errors', () => {
  const data = new Map();
  const store = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  resetHerStyleForTest();
  try {
    let calls = 0;
    const off = subscribeHerStyle(() => {
      calls += 1;
    });
    const next = setHerStyle({ name: 'Nova', portrait: 'ink', wearing: ['shoes-2'] });
    assert.equal(next.name, 'Nova');
    assert.equal(next.portrait, 'ink');
    assert.deepEqual(next.wearing, ['shoes-2']);
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(store.getItem(HER_STYLE_KEY)).wearing, ['shoes-2']);
    assert.equal(loadHerStyle().name, 'Nova');
    off();
    setHerStyle({ name: 'Nova 2' });
    assert.equal(calls, 1, 'an unsubscribed listener is not called');

    store.setItem(HER_STYLE_KEY, '{bad json');
    assert.equal(loadHerStyle().name, 'Aaleya');

    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    Object.defineProperty(globalThis, 'localStorage', { value: failing, configurable: true, writable: true });
    assert.doesNotThrow(() => setHerStyle({ name: 'Quota' }));
    assert.equal(getHerStyle().name, 'Quota');
  } finally {
    delete globalThis.localStorage;
    resetHerStyleForTest();
  }
});

test('every wardrobe category has an outfit GIF name and installed art when local media exists', () => {
  assert.equal(wearGif('Evening gowns'), '/api/her-images/wear-evening-gowns.gif');
  assert.equal(wearGif('Lingerie'), '/api/her-images/nsfw-wear-lingerie.gif');
  assert.equal(wearGif('Unknown category'), null);
  assert.equal(wearStill('Shoes'), '/api/her-images/wear-shoes.jpg');

  const dir = new URL('../data/her-images/', import.meta.url);
  if (!existsSync(dir)) return;
  for (const category of OUTFIT_ART_CATEGORIES) {
    const gif = wearGif(category);
    const still = wearStill(category);
    assert.ok(gif && still, `${category} has art names`);
    assert.equal(existsSync(new URL(gif.replace('/api/her-images/', ''), dir)), true, `${gif} is installed`);
    assert.equal(existsSync(new URL(still.replace('/api/her-images/', ''), dir)), true, `${still} is installed`);
  }
});
