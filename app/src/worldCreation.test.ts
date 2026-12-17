// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHIP_GROUPS,
  LANE_OPTIONS,
  filterProvidersForLane,
  providerRouteLabel,
  toggleChip,
} from './worldCreation.ts';
import type { Provider } from './types.ts';

const local = {
  id: 'local',
  label: 'Local studio',
  kind: 'openai',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'local-model',
  hasKey: false,
  active: false,
  activeAdult: false,
  execution: 'local',
  allowedLanes: ['sfw', 'nsfw'],
} satisfies Provider;

const hosted = {
  ...local,
  id: 'hosted',
  label: 'Hosted clean lane',
  baseUrl: 'http://127.0.0.1:9000/v1',
  execution: 'hosted',
  allowedLanes: ['sfw'],
} satisfies Provider;

test('creator lanes are NSFW first and SFW second, with no under-18 route', () => {
  assert.deepEqual(LANE_OPTIONS.map((option) => option.value), ['nsfw', 'sfw']);
  assert.equal(JSON.stringify(LANE_OPTIONS).toLowerCase().includes('under-18'), false);
  assert.equal(JSON.stringify(LANE_OPTIONS).toLowerCase().includes('under 18'), false);
});

test('guided chips are grouped by world type, dynamics, and vibes', () => {
  assert.deepEqual(CHIP_GROUPS.map((group) => group.id), ['genres', 'dynamics', 'vibes']);
  for (const group of CHIP_GROUPS) {
    assert.ok(group.label.length > 0);
    assert.ok(group.options.length >= 4);
    assert.equal(new Set(group.options).size, group.options.length);
  }
});

test('chip toggling is immutable and scoped to the selected group', () => {
  const genres = ['Dark fantasy'];
  const dynamics = ['Slow burn'];
  const nextGenres = toggleChip(genres, 'Cyberpunk');
  assert.deepEqual(genres, ['Dark fantasy']);
  assert.deepEqual(nextGenres, ['Dark fantasy', 'Cyberpunk']);
  assert.deepEqual(dynamics, ['Slow burn']);
  assert.deepEqual(toggleChip(nextGenres, 'Dark fantasy'), ['Cyberpunk']);
});

test('hosted providers are excluded from NSFW even behind loopback; SFW keeps local and hosted', () => {
  const falselyAdultHosted = { ...hosted, id: 'hosted-adult', allowedLanes: ['sfw', 'nsfw'] } satisfies Provider;
  const legacy = { ...local, id: 'legacy', execution: undefined, allowedLanes: undefined } as unknown as Provider;
  assert.deepEqual(filterProvidersForLane([local, hosted, falselyAdultHosted, legacy], 'nsfw').map((p) => p.id), ['local']);
  assert.deepEqual(filterProvidersForLane([local, hosted, falselyAdultHosted, legacy], 'sfw').map((p) => p.id), [
    'local',
    'hosted',
    'hosted-adult',
  ]);
  const httpsLocal = { ...local, id: 'https-local', baseUrl: 'https://127.0.0.1:11434/v1' };
  const remoteLocal = { ...local, id: 'remote-local', baseUrl: 'https://studio.example.com/v1' };
  assert.deepEqual(filterProvidersForLane([httpsLocal, remoteLocal], 'nsfw').map((p) => p.id), ['https-local']);
});

test('NSFW provider filtering requires literal 127.0.0.1 loopback URLs', () => {
  for (const baseUrl of [
    'http://localhost:11434/v1',
    'https://localhost:11434/v1',
    'http://[::1]:11434/v1',
    'https://[::1]:11434/v1',
    'http://127.1:11434/v1',
    'https://127.1:11434/v1',
    'http://2130706433:11434/v1',
    'https://2130706433:11434/v1',
    'http://0x7f000001:11434/v1',
    'https://0x7f000001:11434/v1',
  ]) {
    const nonLiteral = { ...local, id: `non-literal-${baseUrl}`, baseUrl };
    assert.deepEqual(filterProvidersForLane([nonLiteral], 'nsfw'), [], baseUrl);
  }
});

test('provider route labels distinguish local from SFW cloud', () => {
  assert.equal(providerRouteLabel(local), 'Local');
  assert.equal(providerRouteLabel(hosted), 'SFW cloud');
});
