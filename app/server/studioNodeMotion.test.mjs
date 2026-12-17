import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const originalUrl = process.env.STUDIO_NODE_URL;
const originalToken = process.env.STUDIO_TOKEN;
process.env.STUDIO_TOKEN = 'synthetic-motion-token';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function loadClient(url) {
  process.env.STUDIO_NODE_URL = url;
  return import(`./studioNode.mjs?motion-test=${encodeURIComponent(url)}-${Math.random()}`);
}

function motionRequest() {
  return {
    name: 'synthetic.mp4',
    mime: 'video/mp4',
    dataBase64: Buffer.from('synthetic-motion').toString('base64'),
    mode: 'motion',
    chunkFrames: 128,
    device: 'cuda',
  };
}

test.after(() => {
  if (originalUrl === undefined) delete process.env.STUDIO_NODE_URL;
  else process.env.STUDIO_NODE_URL = originalUrl;
  if (originalToken === undefined) delete process.env.STUDIO_TOKEN;
  else process.env.STUDIO_TOKEN = originalToken;
});

test('motion submission rejects remote and non-literal-loopback backends in both lanes', async (t) => {
  for (const url of ['http://192.168.1.20:4311', 'http://localhost:4311', 'http://[::1]:4311']) {
    await t.test(url, async () => {
      const client = await loadClient(url);
      for (const lane of ['sfw', 'nsfw']) {
        await assert.rejects(
          client.convertFile({ ...motionRequest(), lane }),
          (error) => error.code === 'motion_local_only' && error.status === 400,
        );
      }
    });
  }
});

test('released artifact downloads stream without buffering the complete response', async (t) => {
  const server = http.createServer((request, response) => {
    response.writeHead(200, {
      'content-type': 'model/gltf-binary',
      'content-length': '13',
      'x-studio-artifact': 'synthetic.glb',
    });
    response.write('synthetic-');
    response.end('glb');
  });
  const port = await listen(server);
  t.after(() => close(server));
  const client = await loadClient(`http://127.0.0.1:${port}`);
  const originalArrayBuffer = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async () => { throw new Error('whole artifact buffering'); };
  t.after(() => { Response.prototype.arrayBuffer = originalArrayBuffer; });
  const artifact = await client.openStudioFile('synthetic.glb', 'sfw');
  const chunks = [];
  for await (const chunk of artifact.stream) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), 'synthetic-glb');
  assert.equal(artifact.contentType, 'model/gltf-binary');
  assert.equal(artifact.contentLength, 13);
});

test('motion submission rejects 307 redirects before forwarding either lane', async (t) => {
  let forwarded = 0;
  const target = http.createServer((request, response) => {
    forwarded += 1;
    request.resume();
    response.writeHead(202, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ id: 'redirected', status: 'queued' }));
  });
  const targetPort = await listen(target);
  const redirector = http.createServer((request, response) => {
    request.resume();
    response.writeHead(307, { location: `http://127.0.0.1:${targetPort}/capture` });
    response.end();
  });
  const redirectPort = await listen(redirector);
  t.after(async () => {
    await close(redirector);
    await close(target);
  });
  const client = await loadClient(`http://127.0.0.1:${redirectPort}`);
  for (const lane of ['sfw', 'nsfw']) {
    await assert.rejects(client.convertFile({ ...motionRequest(), lane }));
  }
  assert.equal(forwarded, 0);
});
