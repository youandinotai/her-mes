import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

const originalFetch = globalThis.fetch;
const originalNodeUrl = process.env.STUDIO_NODE_URL;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalNodeUrl === undefined) delete process.env.STUDIO_NODE_URL;
  else process.env.STUDIO_NODE_URL = originalNodeUrl;
});

test('adult studio-node operations reject remote URLs before any fetch', async () => {
  process.env.STUDIO_NODE_URL = 'https://cloud.example';
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error('remote studio fetch must not happen');
  };
  const node = await import(`./studioNode.mjs?adult-remote=${Date.now()}`);
  const world = { title: 'private world', lane: 'nsfw' };

  await assert.rejects(
    node.createStudioJob({ kind: 'scene_glb', world, lane: 'nsfw' }),
    /loopback|local/i,
  );
  await assert.rejects(
    node.convertFile({ name: 'private.png', mime: 'image/png', dataBase64: 'abc', lane: 'nsfw' }),
    /loopback|local/i,
  );
  await assert.rejects(node.listStudioJobs('nsfw'), /loopback|local/i);
  await assert.rejects(node.getStudioJob('job-1', 'nsfw'), /loopback|local/i);
  await assert.rejects(node.readStudioFile('private.png', 'nsfw'), /loopback|local/i);
  const health = await node.studioHealth('nsfw');
  assert.equal(health.up, false);
  assert.match(health.error, /loopback|local/i);
  assert.equal(JSON.stringify(health).includes('cloud.example'), false);
  assert.equal(calls, 0);
});
