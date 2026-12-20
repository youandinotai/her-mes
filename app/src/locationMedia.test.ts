// @ts-nocheck
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { isCompleteLocationMedia, shouldShowGif } from './locationMedia.ts';

const locationId = '88dbc979-145f-4804-af9d-8e2942777b6d';
const setId = '2c4ee62b-99f5-4f2f-a8ad-e48f18a6320d';

function item(file: string, mime: string, alt: string) {
  return {
    file,
    mime,
    bytes: 128,
    sha256: 'a'.repeat(64),
    alt,
    url: `/api/location-media/${locationId}/${setId}/${file}`,
  };
}

function validSet() {
  return {
    setId,
    sourceNote: 'Owner-approved media from one matching coastal shoot.',
    createdAt: '2026-12-19T12:00:00.000Z',
    motion: item('motion.mp4', 'video/mp4', 'Waves move through the flooded coastal transit hall.'),
    stills: [
      item('still-1.png', 'image/png', 'A flooded art-deco concourse facing the gray sea.'),
      item('still-2.jpg', 'image/jpeg', 'Broken turnstiles stand beneath a cracked glass roof.'),
      item('still-3.webp', 'image/webp', 'A submerged stairwell descends into green tidal water.'),
    ],
  };
}

test('a complete set has one GIF or MP4 and exactly three supported stills', () => {
  assert.equal(isCompleteLocationMedia(validSet()), true);
  const gif = validSet();
  gif.motion = item('motion.gif', 'image/gif', 'Tidal mist drifts across the flooded station entrance.');
  assert.equal(isCompleteLocationMedia(gif), true);

  for (const count of [0, 1, 2, 4]) {
    const candidate = validSet();
    candidate.stills = Array.from({ length: count }, (_, index) =>
      item(`still-${index + 1}.png`, 'image/png', `Matching coastal still number ${index + 1} with detail.`));
    assert.equal(isCompleteLocationMedia(candidate), false, `${count} stills must be rejected`);
  }

  const wrongMotion = validSet();
  wrongMotion.motion = item('motion.png', 'image/png', 'A still image incorrectly offered as location motion.');
  assert.equal(isCompleteLocationMedia(wrongMotion), false);

  const wrongStill = validSet();
  wrongStill.stills[2] = item('still-3.gif', 'image/gif', 'An animation incorrectly offered as a location still.');
  assert.equal(isCompleteLocationMedia(wrongStill), false);
});

test('incomplete metadata, empty alt text, and malformed protected URLs are rejected', () => {
  assert.equal(isCompleteLocationMedia(null), false);
  assert.equal(isCompleteLocationMedia({}), false);
  const missingAlt = validSet();
  missingAlt.stills[0].alt = '   ';
  assert.equal(isCompleteLocationMedia(missingAlt), false);

  const malformedUrls = [
    'https://example.com/private.png',
    `/api/location-media/${locationId}/wrong-set/still-1.png`,
    `/api/location-media/${locationId}/${setId}/other.png`,
    `/api/location-media/${locationId}/${setId}/%2e%2e%2fsecret.png`,
    `/api/location-media/${locationId}/${setId}/still-1.png?public=true`,
  ];
  for (const url of malformedUrls) {
    const candidate = validSet();
    candidate.stills[0].url = url;
    assert.equal(isCompleteLocationMedia(candidate), false, url);
  }
});

test('GIF motion respects reduced motion and explicit opt-in without substituting MP4 metadata', () => {
  assert.equal(shouldShowGif('image/gif', true, false), false);
  assert.equal(shouldShowGif('image/gif', true, true), true);
  assert.equal(shouldShowGif('image/gif', false, false), true);
  assert.equal(shouldShowGif('video/mp4', true, true), false);
  assert.equal(shouldShowGif('video/mp4', false, false), false);
});

test('gallery uses native media controls and honest status instead of substitute artwork', () => {
  const source = readFileSync('app/src/components/LocationMediaGallery.tsx', 'utf8');
  assert.match(source, /<figure/);
  assert.match(source, /<img/);
  assert.match(source, /<video/);
  assert.match(source, /controls/);
  assert.match(source, /muted/);
  assert.match(source, /playsInline/);
  assert.match(source, /preload="metadata"/);
  assert.match(source, /autoPlay=\{!reducedMotion\}/);
  assert.match(source, /Show motion/);
  assert.match(source, /onError=/);
  assert.match(source, /1 motion \+ 3 stills/);
  assert.doesNotMatch(source, /data:image|placeholder|fallback artwork/i);
});

test('World Book renders location media and App supplies owner and motion preferences', () => {
  const worldBook = readFileSync('app/src/components/WorldBook.tsx', 'utf8');
  assert.match(worldBook, /entry\.kind === 'location' && \(/);
  assert.match(worldBook, /<LocationMediaGallery/);
  assert.match(worldBook, /entry=\{entry\}/);
  assert.match(worldBook, /reducedMotion=\{reducedMotion\}/);
  assert.match(worldBook, /admin && <LocationMediaImport/);
  const app = readFileSync('app/src/App.tsx', 'utf8');
  assert.match(app, /admin=\{me\.admin\}/);
  assert.match(app, /reducedMotion=\{reducedMotion\}/);
});

test('owner import requires one local motion file and three local stills before submission', () => {
  const path = 'app/src/components/LocationMediaImport.tsx';
  assert.equal(existsSync(path), true, 'owner media import must exist');
  const source = readFileSync(path, 'utf8');
  assert.match(source, /Motion GIF or MP4/);
  for (const label of ['Still image 1', 'Still image 2', 'Still image 3']) assert.match(source, new RegExp(label));
  assert.match(source, /disabled=\{pending \|\| !motion \|\| stills\.some\(\(file\) => !file\)\}/);
  assert.match(source, /new FileReader\(\)/);
  assert.match(source, /readAsDataURL\(file\)/);
  assert.match(source, /await api\.replaceLocationMedia\(location\.id/);
  assert.match(source, /onBundle\(result\.bundle\)/);
  assert.match(source, /error instanceof ApiError \? error\.message/);
  assert.doesNotMatch(source, /MediaPlaceholder|Public URL|type="url"/i);
});
