import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let child;
let base;
let dataDir;
let cookie;
let previewBytes;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-mannequin-preview-'));
  const previewPath = path.join(dataDir, 'owner-preview.glb');
  previewBytes = Buffer.concat([Buffer.from('glTF'), Buffer.from('owner-preview-override')]);
  await fs.writeFile(previewPath, previewBytes);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HM_HOST: '127.0.0.1',
      HM_DATA_DIR: dataDir,
      HM_MANNEQUIN_PREVIEW: previewPath,
      HM_SECRET: 'test-only-session-secret',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/status`);
      if (response.ok) { ready = true; break; }
    } catch { /* server is still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'test server starts');
  const session = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dob: '1990-01-01', lane: 'sfw' }),
  });
  assert.equal(session.status, 200);
  cookie = session.headers.get('set-cookie').split(';', 1)[0];
});

after(async () => {
  if (child && !child.killed) child.kill();
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

test('owner-configured preview replaces only lod1 without changing the source asset', async () => {
  const preview = await fetch(`${base}/api/studio/mannequin/lod1`, { headers: { Cookie: cookie } });
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('content-type') || '', /model\/gltf-binary/);
  assert.equal(Buffer.from(await preview.arrayBuffer()).equals(previewBytes), true);

  const original = await fetch(`${base}/api/studio/mannequin/lod0`, { headers: { Cookie: cookie } });
  assert.equal(original.status, 200);
  const originalBytes = Buffer.from(await original.arrayBuffer());
  assert.equal(originalBytes.equals(previewBytes), false);
  assert.equal(originalBytes.subarray(0, 4).toString(), 'glTF');

  const source = await fs.readFile(path.join(APP_ROOT, '..', 'studio_node', 'vendor', 'antigravity', 'mannequin', 'mannequin-lod1.glb'));
  assert.equal(source.equals(previewBytes), false);
});
