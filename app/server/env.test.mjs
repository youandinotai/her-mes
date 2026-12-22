import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('studio node client defaults to the literal loopback URL on port 4311', async () => {
  const original = process.env.STUDIO_NODE_URL;
  delete process.env.STUDIO_NODE_URL;
  try {
    const node = await import(`./studioNode.mjs?env-default=${Date.now()}`);
    assert.equal(node.studioBaseUrl(), 'http://127.0.0.1:4311');
  } finally {
    if (original === undefined) delete process.env.STUDIO_NODE_URL;
    else process.env.STUDIO_NODE_URL = original;
  }
});

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** True when another process already listens on the studio's default loopback port. */
function portBusy(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const finish = (busy) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(750, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

test('Express defaults to loopback port 3101 and preserves the closed SFW gate', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-env-default-'));
  // The live studio preview also uses 3101. When it is up, the default-port child
  // cannot bind; its bind error must still name the literal default address.
  const busyBeforeSpawn = await portBusy(3101);
  const env = {
    ...process.env,
    HM_DATA_DIR: dataDir,
    HM_HER_IMAGE_DIR: path.join(dataDir, 'her-images'),
    HM_SECRET: 'test-only-session-secret',
    NODE_ENV: 'test',
  };
  for (const name of [
    'PORT', 'HM_HOST', 'HM_LAN', 'HM_ADMIN', 'HM_ADMIN_KEY',
    'STUDIO_NODE_URL', 'STUDIO_TOKEN', 'OMNIROUTE_API_KEY',
    'HM_NEGATIVE_PROMPTS_FILE',
  ]) {
    delete env[name];
  }

  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: APP_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  try {
    if (busyBeforeSpawn) {
      for (let attempt = 0; attempt < 120 && child.exitCode === null && child.signalCode === null; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        assert.notEqual(child.exitCode, 0, `default server exited cleanly while port 3101 was busy: ${stdout}${stderr}`);
        assert.match(stderr, /EADDRINUSE/);
        assert.match(stderr, /http:\/\/127\.0\.0\.1:3101/);

        // The closed SFW gate still runs, on a free port with a fresh data dir.
        const gatePort = await freePort();
        const gateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-env-gate-'));
        const gate = spawn(process.execPath, ['server/index.mjs'], {
          cwd: APP_ROOT,
          env: {
            ...env,
            PORT: String(gatePort),
            HM_DATA_DIR: gateDir,
            HM_HER_IMAGE_DIR: path.join(gateDir, 'her-images'),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        try {
          let gateStatus;
          for (let attempt = 0; attempt < 120; attempt += 1) {
            if (gate.exitCode !== null || gate.signalCode !== null) break;
            try {
              const response = await fetch(`http://127.0.0.1:${gatePort}/api/status`);
              if (response.ok) {
                gateStatus = await response.json();
                break;
              }
            } catch { /* starting */ }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          assert.equal(gate.exitCode, null, 'the free-port gate server exited early');
          assert.equal(gateStatus?.ok, true, 'the free-port gate server did not start');
          assert.equal(gateStatus.minAge, 21);
          const gateMe = await fetch(`http://127.0.0.1:${gatePort}/api/me`).then((response) => response.json());
          assert.equal(gateMe.verified, false);
          assert.equal(gateMe.lane, 'sfw');
          assert.equal(gateMe.nsfwUnlocked, false);
        } finally {
          if (gate.exitCode === null && gate.signalCode === null) {
            const exited = new Promise((resolve) => gate.once('exit', resolve));
            gate.kill();
            await exited;
          }
          await fs.rm(gateDir, { recursive: true, force: true });
        }
        t.diagnostic('port 3101 is held by the running studio; the default was verified through the bind error and the closed SFW gate on a free port.');
        return;
      }
      // The port was freed between the probe and the spawn: fall through to the live check.
    }

    let status;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try {
        const response = await fetch('http://127.0.0.1:3101/api/status');
        if (response.ok) {
          status = await response.json();
          break;
        }
      } catch { /* the default listener is still starting */ }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(child.exitCode, null, `default server exited: ${stdout}${stderr}`);
    assert.equal(status?.ok, true, `default server did not start: ${stdout}${stderr}`);
    assert.equal(status.minAge, 21);
    assert.match(stdout, /http:\/\/127\.0\.0\.1:3101/);

    const me = await fetch('http://127.0.0.1:3101/api/me').then((response) => response.json());
    assert.equal(me.verified, false);
    assert.equal(me.lane, 'sfw');
    assert.equal(me.nsfwUnlocked, false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
