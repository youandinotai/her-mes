import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { TOOLS, executeTool, runAgent } from './agent.mjs';
import * as store from './store.mjs';

let dataDir;
let world;
let character;

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-orchestrator-'));
  await store.initStore(dataDir);
  world = {
    id: 'world-orchestrator',
    title: 'The Glass Court',
    genre: 'political fantasy',
    logline: 'A queen holds a court that is already planning her replacement.',
    lane: 'sfw',
    providerId: null,
    model: '',
    dynamics: [],
    vibes: [],
    designDoc: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  store.getDb().worlds.push(world);
  character = {
    id: 'cast-miranda',
    worldId: world.id,
    name: 'Miranda',
    age: 34,
    role: 'Wary courtier',
    summary: 'She is polite in public and keeps a written escape plan in her sleeve.',
    traits: ['watchful', 'private'],
    color: '#ff5470',
    createdAt: new Date().toISOString(),
  };
  store.getDb().characters.push(character);
  await store.mutate(() => {});
});

after(async () => {
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

function toolNames() {
  return TOOLS.map((entry) => entry.function.name);
}

test('the orchestrator exposes state, scene-status, and UI-navigation tools', () => {
  for (const name of ['get_studio_state', 'update_character_status', 'show_studio_view']) {
    assert.ok(toolNames().includes(name), `${name} is available`);
  }
});

test('status writes are admin-only and persist on the character', async () => {
  const refused = await executeTool(
    'update_character_status',
    JSON.stringify({ character: 'Miranda', distance: '40 feet to the stairwell', favorability: -8, memo: 'Escape plan in the collar' }),
    { worldId: world.id, lane: 'sfw', owner: false },
  );
  assert.equal(refused.ok, false);
  assert.match(refused.summary, /admin/i);

  const updated = await executeTool(
    'update_character_status',
    JSON.stringify({
      character: 'Miranda',
      distance: '40 feet to the stairwell',
      subtext: 'Compliance hiding an escape plan',
      breathing: 26,
      favorability: -8,
      favorabilityReason: 'She heard a test',
      balanceAmount: 340,
      balanceCurrency: 'gold crowns',
      balanceNote: 'Unpaid; collar deposit forfeited if she flees',
      memo: 'Escape plan scratched into the collar',
    }),
    { worldId: world.id, lane: 'sfw', owner: true },
  );
  assert.equal(updated.ok, true, updated.summary);
  const saved = store.getDb().characters.find((entry) => entry.id === character.id);
  assert.equal(saved.status.distance, '40 feet to the stairwell');
  assert.equal(saved.status.breathing, 26);
  assert.equal(saved.status.favorability, -8);
  assert.equal(saved.status.balance.amount, 340);
  assert.equal(saved.status.memo, 'Escape plan scratched into the collar');
});

test('studio state hides the secret memo from non-admin callers', async () => {
  const guest = await executeTool('get_studio_state', '{}', {
    worldId: world.id,
    lane: 'sfw',
    owner: false,
  });
  assert.equal(guest.ok, true);
  assert.equal(guest.data.world.title, 'The Glass Court');
  assert.equal(guest.data.characters[0].status.memo, undefined);

  const owner = await executeTool('get_studio_state', '{}', {
    worldId: world.id,
    lane: 'sfw',
    owner: true,
  });
  assert.equal(owner.data.characters[0].status.memo, 'Escape plan scratched into the collar');
});

test('show_studio_view returns a real navigation action', async () => {
  const result = await executeTool('show_studio_view', JSON.stringify({ tab: 'world' }), {
    worldId: world.id,
    lane: 'sfw',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.action, { type: 'open_tab', tab: 'world' });
});

test('runAgent carries a tool-produced UI action back to the client', async () => {
  let call = 0;
  const providerServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      call += 1;
      if (call === 1) {
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: '',
              tool_calls: [{
                id: 'call-view',
                type: 'function',
                function: { name: 'show_studio_view', arguments: JSON.stringify({ tab: 'world' }) },
              }],
            },
          }],
        }));
        return;
      }
      res.end(JSON.stringify({ choices: [{ message: { content: 'The World tab is open.' } }] }));
    });
  });
  await new Promise((resolve) => providerServer.listen(0, '127.0.0.1', resolve));
  try {
    const provider = {
      label: 'test loopback',
      baseUrl: `http://127.0.0.1:${providerServer.address().port}/v1`,
      model: 'test-model',
      execution: 'local',
      allowedLanes: ['sfw'],
      reasoningEffort: '',
    };
    const result = await runAgent({
      provider,
      world,
      lane: 'sfw',
      messages: [{ role: 'user', content: 'Open the World tab.' }],
      owner: false,
    });
    assert.equal(result.reply, 'The World tab is open.');
    assert.deepEqual(result.actions, [{ type: 'open_tab', tab: 'world' }]);
    assert.equal(result.trace[0].tool, 'show_studio_view');
  } finally {
    await new Promise((resolve) => providerServer.close(resolve));
  }
});
