import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('the Buffy Easy Button MCP server handshakes, lists its tools and answers easy_status', async () => {
  const child = spawn(process.execPath, ['mcp/buffy_easy_button/server.mjs'], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = [];
  const errors = [];
  child.stderr.on('data', (chunk) => errors.push(String(chunk)));
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      errors.push(`bad json line: ${line}`);
      return;
    }
    const index = pending.findIndex((entry) => entry.id === message.id);
    if (index >= 0) {
      pending[index].resolve(message);
      pending.splice(index, 1);
    }
  });
  const rpc = (id, method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}; stderr: ${errors.join('')}`)), 15000);
      pending.push({
        id,
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const init = await rpc(1, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'easy-button-test', version: '1.0.0' },
    });
    assert.equal(init.result.serverInfo.name, 'buffy-easy-button');
    assert.ok(init.result.capabilities.tools);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const list = await rpc(2, 'tools/list', {});
    assert.deepEqual(
      list.result.tools.map((tool) => tool.name),
      ['easy_status', 'easy_ship', 'easy_preview'],
    );
    for (const tool of list.result.tools) {
      assert.equal(tool.inputSchema.type, 'object', tool.name);
      assert.ok(tool.description.length > 20, tool.name);
    }

    const port = await freePort();
    const call = await rpc(3, 'tools/call', { name: 'easy_status', arguments: { port } });
    assert.equal(call.result.isError, true, 'a down server reports an error result');
    const status = JSON.parse(call.result.content[0].text);
    assert.equal(status.light, 'red');
    assert.equal(status.ok, false);
    assert.equal(status.checks.server.ok, false);
    assert.equal(status.urls.easy, `http://127.0.0.1:${port}/easy`);

    const missing = await rpc(4, 'tools/call', { name: 'no_such_tool', arguments: {} });
    assert.equal(missing.error.code, -32602);

    const unknown = await rpc(5, 'does/not/exist', {});
    assert.equal(unknown.error.code, -32601);
  } finally {
    child.kill();
  }
});

test('the MCP server finishes in-flight tool calls before it exits when stdin closes', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['mcp/buffy_easy_button/server.mjs'], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += String(chunk);
  });
  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'pipe-test', version: '1.0.0' } },
    })}\n`,
  );
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'easy_status', arguments: { port } } })}\n`,
  );
  child.stdin.end();

  const code = await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((_, reject) => setTimeout(() => reject(new Error('the MCP server did not exit after stdin closed')), 15000)),
  ]);
  assert.equal(code, 0);
  const replies = out
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  assert.deepEqual(replies.map((reply) => reply.id).sort(), [1, 2]);
  const status = JSON.parse(replies.find((reply) => reply.id === 2).result.content[0].text);
  assert.equal(status.light, 'red');
  assert.equal(status.checks.server.ok, false);
});
