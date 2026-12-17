// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadNarrationVoiceCatalog } from './narrationVoices.ts';

test('voice catalog evicts failures and shares cached requests only within their lane', async () => {
  let attempts = 0;
  const failing = () => {
    attempts += 1;
    return Promise.reject(new Error('synthetic catalog failure'));
  };
  await assert.rejects(loadNarrationVoiceCatalog('sfw', failing), /synthetic catalog failure/);
  await assert.rejects(loadNarrationVoiceCatalog('sfw', failing), /synthetic catalog failure/);
  assert.equal(attempts, 2);

  const calls = { sfw: 0, nsfw: 0 };
  const load = (lane) => () => {
    calls[lane] += 1;
    return Promise.resolve([{ id: lane === 'sfw' ? 'af_heart' : 'af_bella', label: lane }]);
  };
  const [sfwA, sfwB, adult] = await Promise.all([
    loadNarrationVoiceCatalog('sfw', load('sfw')),
    loadNarrationVoiceCatalog('sfw', load('sfw')),
    loadNarrationVoiceCatalog('nsfw', load('nsfw')),
  ]);
  assert.equal(sfwA[0].id, 'af_heart');
  assert.equal(sfwB[0].id, 'af_heart');
  assert.equal(adult[0].id, 'af_bella');
  assert.deepEqual(calls, { sfw: 1, nsfw: 1 });
  await loadNarrationVoiceCatalog('sfw', load('sfw'));
  assert.deepEqual(calls, { sfw: 1, nsfw: 1 });
});
