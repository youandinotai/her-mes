// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

import {
  ADULT_LOOK_IDS,
  LOOK_ART_IDS,
  STORY_ART_IDS,
  castGif,
  chatSceneFallback,
  chatSceneGif,
  herImage,
  lookGif,
  slugifyTitle,
  storyGif,
  wardrobeGif,
  wearGif,
  wearStill,
  worldGif,
} from './cardArt.ts';

test('slugifyTitle builds safe file names from titles', () => {
  assert.equal(slugifyTitle('The Lantern Reach'), 'the-lantern-reach');
  assert.equal(slugifyTitle('  Velvet Protocol 21+ '), 'velvet-protocol-21');
  assert.equal(slugifyTitle('Café — Noir!'), 'cafe-noir');
  assert.equal(slugifyTitle('???'), '');
  assert.equal(slugifyTitle('a'.repeat(90)).length <= 60, true);
});

test('card art paths use the age-gated local image route and safe names', () => {
  assert.equal(herImage('story-night-desk.gif'), '/api/her-images/story-night-desk.gif');
  assert.equal(storyGif('night-desk'), '/api/her-images/story-night-desk.gif');
  assert.equal(lookGif('solar'), '/api/her-images/look-solar.gif');
  assert.equal(lookGif('daylight'), '/api/her-images/look-daylight.gif');
  assert.equal(lookGif('ember'), '/api/her-images/nsfw-ember.gif');
  assert.equal(lookGif('Dusk'), '/api/her-images/nsfw-dusk.gif');
  assert.equal(worldGif('The Lantern Reach'), '/api/her-images/world-the-lantern-reach.gif');
  assert.equal(castGif('Ione Vey'), '/api/her-images/cast-ione-vey.gif');
  assert.equal(wardrobeGif('Evening gowns'), '/api/her-images/card-evening-gowns.gif');
  assert.equal(wardrobeGif('Role-play costumes'), '/api/her-images/card-role-play-costumes.gif');
  assert.equal(wardrobeGif('Unknown category'), null);
  assert.equal(wearGif('Evening gowns'), '/api/her-images/wear-evening-gowns.gif');
  assert.equal(wearGif('Stockings'), '/api/her-images/nsfw-wear-stockings.gif');
  assert.equal(wearStill('Shoes'), '/api/her-images/wear-shoes.jpg');
  assert.equal(wearGif('Unknown category'), null);
  for (const value of [storyGif('guest-list'), worldGif('Velvet Protocol'), castGif('Sable Orr')]) {
    assert.match(value, /^\/api\/her-images\/[a-z]+-[a-z0-9-]+\.gif$/);
  }
});

test('every preset portrait id maps to a safe or gated GIF name and an installed file when media exists', () => {
  const dir = new URL('../data/her-images/', import.meta.url);
  const hasMedia = existsSync(dir);
  for (const id of LOOK_ART_IDS) {
    const file = lookGif(id).replace('/api/her-images/', '');
    assert.equal(file, `look-${id}.gif`);
    if (hasMedia) assert.equal(existsSync(new URL(file, dir)), true, `${file} is installed`);
  }
  for (const id of ADULT_LOOK_IDS) {
    const file = lookGif(id).replace('/api/her-images/', '');
    assert.equal(file, `nsfw-${id}.gif`);
    if (hasMedia) assert.equal(existsSync(new URL(file, dir)), true, `${file} is installed`);
  }
});

test('every preset story has art and chat scenes follow the lane and the open world', () => {
  const storyTitles: Record<string, string> = {
    'night-desk': 'The Night Desk',
    'glass-coast': 'Glass Coast',
    'paper-moon': 'Paper Moon',
    'after-hours': 'After Hours',
    'guest-list': 'The Guest List',
    'long-drive': 'The Long Drive',
  };
  for (const id of STORY_ART_IDS) {
    assert.equal(chatSceneGif('sfw', storyTitles[id]), storyGif(id));
  }
  assert.equal(chatSceneGif('sfw', 'The Night Desk'), storyGif('night-desk'));
  assert.equal(chatSceneGif('sfw', 'Night Desk'), storyGif('night-desk'));
  assert.equal(chatSceneGif('nsfw', 'The Guest List'), storyGif('guest-list'));

  // Custom worlds fall back to the lane scene.
  assert.equal(chatSceneGif('sfw', 'My Custom World'), '/api/her-images/scene-her-sfw.gif');
  assert.equal(chatSceneGif('nsfw', 'My Custom World'), '/api/her-images/scene-her-adult.gif');
  assert.equal(chatSceneGif('sfw', ''), chatSceneFallback('sfw'));
  assert.equal(chatSceneFallback('nsfw'), '/api/her-images/scene-her-adult.gif');
  assert.equal(chatSceneFallback('sfw'), '/api/her-images/scene-her-sfw.gif');
});
