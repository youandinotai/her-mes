import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import http from 'node:http';

const originalFetch = globalThis.fetch;
const originalNodeUrl = process.env.STUDIO_NODE_URL;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalNodeUrl === undefined) delete process.env.STUDIO_NODE_URL;
  else process.env.STUDIO_NODE_URL = originalNodeUrl;
});

test('adult studio-node redirects and errors never disclose or forward private data', async () => {
  const sentinel = 'PRIVATE_STUDIO_SENTINEL_NEVER_RETURN';
  let destinationRequests = 0;
  const destination = http.createServer((req, res) => {
    destinationRequests += 1;
    res.end('{"ok":true}');
  });
  await new Promise((resolve) => destination.listen(0, '127.0.0.1', resolve));
  const destinationUrl = `http://127.0.0.1:${destination.address().port}`;
  const source = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/jobs' || req.url.startsWith('/files/')) {
      res.writeHead(307, { Location: `${destinationUrl}${req.url}` });
      res.end();
      return;
    }
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: sentinel }));
  });
  await new Promise((resolve) => source.listen(0, '127.0.0.1', resolve));
  process.env.STUDIO_NODE_URL = `http://127.0.0.1:${source.address().port}`;
  try {
    const node = await import(`./studioNode.mjs?adult-redirect=${Date.now()}`);
    const health = await node.studioHealth('nsfw');
    assert.equal(health.up, false);
    assert.equal(JSON.stringify(health).includes(sentinel), false);
    await assert.rejects(node.listStudioJobs('nsfw'), (error) => {
      assert.equal(error.message.includes(sentinel), false);
      return true;
    });
    await assert.rejects(node.readStudioFile('private.png', 'nsfw'), (error) => {
      assert.equal(error.message.includes(sentinel), false);
      return true;
    });
    assert.equal(destinationRequests, 0);
  } finally {
    await new Promise((resolve) => source.close(resolve));
    await new Promise((resolve) => destination.close(resolve));
  }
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
