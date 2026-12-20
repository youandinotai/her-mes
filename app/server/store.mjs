import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { assertLocalProvider } from './localPolicy.mjs';

let DB = null;
let DB_FILE = null;
let writeChain = Promise.resolve();

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

export function newId() {
  return id();
}

function seedCharacter(worldId, name, age, role, summary, traits, color) {
  return {
    id: id(),
    worldId,
    name,
    age,
    role,
    summary,
    traits,
    color,
    createdAt: now(),
  };
}

function seedLore(worldId, kind, title, body, tags) {
  return { id: id(), worldId, kind, title, body, tags, createdAt: now() };
}

function seedQuest(worldId, title, act, objective, steps, reward, status) {
  return {
    id: id(),
    worldId,
    title,
    act,
    objective,
    steps,
    reward,
    status,
    createdAt: now(),
  };
}

function seedObject(worldId, name, shape, color, position, scale, note) {
  return {
    id: id(),
    worldId,
    name,
    shape,
    color,
    position,
    rotation: [0, 0, 0],
    scale,
    note,
    createdAt: now(),
  };
}

function freshDb() {
  const reach = id();
  const velvet = id();
  const kimi = id();
  const minimax = id();
  const local = id();
  return {
    version: 1,
    worlds: [
      {
        id: reach,
        title: 'The Lantern Reach',
        logline:
          'A drowned coastline lit by nine great lanterns, and the salvage crews who keep the light alive.',
        genre: 'Coastal science fantasy',
        lane: 'sfw',
        designDoc: '',
        createdAt: now(),
        updatedAt: now(),
      },
      {
        id: velvet,
        title: 'Velvet Protocol',
        logline:
          'A near-future nocturne: a night-shift signals officer, a voice in the wires, and one rule that keeps them both alive.',
        genre: 'Near-future noir',
        lane: 'nsfw',
        designDoc: '',
        createdAt: now(),
        updatedAt: now(),
      },
    ],
    lore: [
      seedLore(
        reach,
        'location',
        'The Drowned Meridian',
        'A tidal plain that shows its streets for two hours at low water. Every map of it is out of date the moment it dries.',
        ['tide', 'ruin', 'map'],
      ),
      seedLore(
        reach,
        'faction',
        'House Vey',
        'Tide-cartographers who sell safe passage by the hour. Their word is good until the water turns.',
        ['politics', 'chart', 'coast'],
      ),
      seedLore(
        reach,
        'lore',
        'The Nine Lanterns',
        'Each lantern burns a different salt. Light the ninth and the Reach answers; light it wrong and the Reach comes ashore.',
        ['ritual', 'light', 'danger'],
      ),
      seedLore(
        reach,
        'item',
        'Saltglass',
        'Lantern fuel blown into lenses. It remembers the light it last carried, which makes it a witness and a weapon.',
        ['artefact', 'light', 'memory'],
      ),
      seedLore(
        velvet,
        'location',
        'The Quiet Floor',
        'A listening room below the exchange. No signal leaves it, and nobody asks what enters.',
        ['noir', 'interior', 'signal'],
      ),
      seedLore(
        velvet,
        'faction',
        'Night Desk',
        'The shift that answers when the city stops talking. They trade in favours, timing, and deniable silence.',
        ['noir', 'faction', 'work'],
      ),
      seedLore(
        velvet,
        'lore',
        'The Velvet Line',
        'One rule, spoken once: nothing personal crosses the wire. Everything that goes wrong here started with someone breaking it.',
        ['rule', 'tension'],
      ),
    ],
    characters: [
      seedCharacter(
        reach,
        'Ione Vey',
        34,
        'Tide-cartographer',
        'Draws the coastline twice a day and trusts neither version. Calm under pressure, slow to forgive a bad chart.',
        ['precise', 'stubborn', 'salt-weather'],
        '#ff8a3d',
      ),
      seedCharacter(
        reach,
        'Rook Ansel',
        41,
        'Lantern warden',
        'Keeps the nine lights burning and counts the ships that do not come back. Dry humour, heavy silences.',
        ['steady', 'superstitious', 'kind'],
        '#5bb8c9',
      ),
      seedCharacter(
        reach,
        'Sable Orr',
        29,
        'Salvage pilot',
        'Flies a cutter held together by nerve and wire. Talks fast, lands hard, always has one more favour owed.',
        ['reckless', 'loyal', 'fast-talker'],
        '#a7d16b',
      ),
      seedCharacter(
        velvet,
        'Mara Quill',
        38,
        'Signals officer, night desk',
        'Reads voices for a living and has not trusted her own in years. Precise, guarded, warm when the room is empty.',
        ['observant', 'guarded', 'wicked humour'],
        '#ff5470',
      ),
      seedCharacter(
        velvet,
        'Dax Renner',
        43,
        'Fixer',
        'Knows the price of every door in the district. Generous with information, never with the truth.',
        ['charming', 'careful', 'transactional'],
        '#c9a227',
      ),
      seedCharacter(
        velvet,
        'Yuna Sato',
        31,
        'Wire analyst',
        'Builds the quiet rooms the Night Desk hides in. Curious to a fault and the only one who asks why.',
        ['curious', 'direct', 'technical'],
        '#7c9dff',
      ),
    ],
    quests: [
      seedQuest(
        reach,
        'Light the Ninth Lantern',
        'Act I',
        'Reach the ninth lantern before the tide turns, with enough saltglass to burn clean.',
        [
          'Hire a boat that will not ask about the cargo.',
          'Chart the drowned streets at low water.',
          'Choose which memory to burn in the lens.',
        ],
        900,
        'active',
      ),
      seedQuest(
        reach,
        'The Salt Archive',
        'Act II',
        'Recover House Vey’s lost chart room from under the Meridian before a rival crew does.',
        ['Find the archive bell', 'Flood the east stair', 'Copy three charts and leave the originals'],
        1400,
        'idea',
      ),
      seedQuest(
        velvet,
        'After Hours',
        'Act I',
        'Keep a call on the wire for one hour without logging it, and find out who is listening.',
        ['Clear the floor', 'Route the call through the backup desk', 'Decide what to burn'],
        0,
        'active',
      ),
    ],
    objects: [
      seedObject(
        reach,
        'Beacon Tower',
        'cylinder',
        '#ff8a3d',
        [0, 1.5, 0],
        1.4,
        'The ninth lantern housing.',
      ),
      seedObject(reach, 'Tide Gate', 'torus', '#5bb8c9', [-3.2, 0.8, 1.4], 1.1, 'Half-sunk gate.'),
      seedObject(reach, 'Salvage Cutter', 'box', '#a7d16b', [3.1, 0.5, -0.6], 0.9, 'Sable’s hull.'),
      seedObject(reach, 'Lantern Stone', 'sphere', '#ffe3a3', [1.6, 0.4, 2.6], 0.55, 'A spare lens.'),
      seedObject(
        velvet,
        'Glass Spire',
        'cone',
        '#ff5470',
        [0, 2.2, 0],
        1.2,
        'The exchange tower, seen from the floor.',
      ),
      seedObject(velvet, 'Wire Lotus', 'torus', '#7c9dff', [-2.8, 1, 0.4], 0.95, 'Dead relay sculpture.'),
      seedObject(velvet, 'Bar Rail', 'box', '#c9a227', [2.6, 0.45, 0.9], 1, 'Where the calls are made.'),
    ],
    providers: [
      {
        id: kimi,
        label: 'Kimi K3.1 Pro · cloud',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'kimi-k3.1-pro:cloud',
        kind: 'ollama',
        apiKey: '',
      },
      {
        id: minimax,
        label: 'MiniMax M3 · cloud',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'minimax-m3:cloud',
        kind: 'ollama',
        apiKey: '',
      },
      {
        id: local,
        label: 'Ollama local',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: '',
        kind: 'ollama',
        apiKey: '',
      },
    ],
    activeProviderId: minimax,
    activeAdultProviderId: null,
    studio: {
      judgePrimaryId: minimax,
      judgeMediatorId: kimi,
      image: { baseUrl: '', model: '', apiKey: '' },
    },
    assets: [],
    diary: { mode: 'always', skips: {}, skipLanes: {}, entries: [] },
    memory: { facts: [] },
    locationMediaHistory: {},
  };
}

export async function initStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  DB_FILE = path.join(dataDir, 'studio.json');
  try {
    const raw = await fsp.readFile(DB_FILE, 'utf8');
    DB = JSON.parse(raw);
    for (const key of ['worlds', 'lore', 'characters', 'quests', 'objects', 'providers', 'assets']) {
      if (!Array.isArray(DB[key])) DB[key] = [];
    }
    if (typeof DB.activeProviderId === 'undefined') DB.activeProviderId = null;
    if (migrate(DB)) await persist();
  } catch {
    DB = freshDb();
    migrate(DB);
    await persist();
  }
  return DB_FILE;
}

export function providerSupportsLane(provider, lane) {
  if (!provider || (lane !== 'sfw' && lane !== 'nsfw')) return false;
  if (lane === 'nsfw') {
    return provider.execution === 'local'
      && Array.isArray(provider.allowedLanes)
      && provider.allowedLanes.includes('nsfw');
  }
  return Array.isArray(provider.allowedLanes)
    ? provider.allowedLanes.includes('sfw')
    : provider.execution !== 'local';
}

function adultProviderEligible(provider) {
  if (!providerSupportsLane(provider, 'nsfw')) return false;
  try {
    assertLocalProvider(provider, 'nsfw', 'provider');
    return true;
  } catch {
    return false;
  }
}

function sanitizeAdultSelection(db) {
  if (!db.activeAdultProviderId) return false;
  const provider = db.providers.find((entry) => entry.id === db.activeAdultProviderId);
  if (adultProviderEligible(provider)) return false;
  db.activeAdultProviderId = null;
  return true;
}

function normalizeImageCapabilities(db) {
  const image = db.studio.image;
  let changed = false;
  const validExecution = image.execution === 'local' || image.execution === 'hosted';
  if (!validExecution || !Array.isArray(image.allowedLanes)) {
    image.execution = 'hosted';
    image.allowedLanes = ['sfw'];
    return true;
  }
  const allowedLanes = image.execution === 'hosted'
    ? ['sfw']
    : [...new Set(image.allowedLanes.filter((lane) => lane === 'sfw' || lane === 'nsfw'))];
  if (JSON.stringify(image.allowedLanes) !== JSON.stringify(allowedLanes)) changed = true;
  image.allowedLanes = allowedLanes;
  return changed;
}

function normalizeCapabilities(db) {
  let changed = false;
  for (const provider of db.providers) {
    const validExecution = provider.execution === 'local' || provider.execution === 'hosted';
    if (!validExecution || !Array.isArray(provider.allowedLanes)) {
      if (provider.execution !== 'hosted' || JSON.stringify(provider.allowedLanes) !== JSON.stringify(['sfw'])) {
        changed = true;
      }
      provider.execution = 'hosted';
      provider.allowedLanes = ['sfw'];
      continue;
    }
    const allowedLanes = provider.execution === 'hosted'
      ? ['sfw']
      : [...new Set(provider.allowedLanes.filter((lane) => lane === 'sfw' || lane === 'nsfw'))];
    if (JSON.stringify(provider.allowedLanes) !== JSON.stringify(allowedLanes)) changed = true;
    provider.allowedLanes = allowedLanes;
    const effort = typeof provider.reasoningEffort === 'string' ? provider.reasoningEffort.trim().toLowerCase() : '';
    const reasoningEffort = ['none', 'low', 'medium', 'high'].includes(effort) ? effort : '';
    if (provider.reasoningEffort !== reasoningEffort) {
      provider.reasoningEffort = reasoningEffort;
      changed = true;
    }
  }
  return changed;
}

function normalizeDiary(db) {
  let changed = false;
  if (!db.diary || typeof db.diary !== 'object' || Array.isArray(db.diary)) {
    db.diary = { mode: 'always', skips: {}, entries: [] };
    changed = true;
  }
  if (db.diary.mode !== 'always' && db.diary.mode !== 'meaningful') {
    db.diary.mode = 'always';
    changed = true;
  }
  if (!Array.isArray(db.diary.entries)) {
    db.diary.entries = [];
    changed = true;
  }
  if (!db.diary.skips || typeof db.diary.skips !== 'object' || Array.isArray(db.diary.skips)) {
    db.diary.skips = {};
    changed = true;
  }
  if (!db.diary.skipLanes || typeof db.diary.skipLanes !== 'object' || Array.isArray(db.diary.skipLanes)) {
    db.diary.skipLanes = {};
    changed = true;
  }
  return changed;
}

function normalizeMemory(db) {
  let changed = false;
  if (!db.memory || typeof db.memory !== 'object' || Array.isArray(db.memory)) {
    db.memory = { facts: [] };
    changed = true;
  }
  if (!Array.isArray(db.memory.facts)) {
    db.memory.facts = [];
    changed = true;
  }
  return changed;
}

function normalizeWorldRouting(db) {
  let changed = false;
  for (const world of db.worlds) {
    if (typeof world.providerId !== 'string' || !world.providerId) {
      if (world.providerId !== null) changed = true;
      world.providerId = null;
      if (world.model !== '') changed = true;
      world.model = '';
    } else if (typeof world.model !== 'string') {
      world.model = '';
      changed = true;
    }
    for (const key of ['dynamics', 'vibes']) {
      if (!Array.isArray(world[key])) {
        world[key] = [];
        changed = true;
      }
    }
  }
  return changed;
}

/** Keep the model list honest: two cloud models plus local Ollama. */
function migrate(db) {
  let changed = false;
  if (!db.locationMediaHistory || typeof db.locationMediaHistory !== 'object' || Array.isArray(db.locationMediaHistory)) {
    db.locationMediaHistory = {};
    changed = true;
  }
  for (const [locationId, sets] of Object.entries(db.locationMediaHistory)) {
    if (!Array.isArray(sets)) {
      db.locationMediaHistory[locationId] = [];
      changed = true;
    }
  }
  if (db.activeAdultProviderId === undefined) {
    db.activeAdultProviderId = null;
    changed = true;
  }
  const legacy = ['https://api.openai.com/v1', 'https://openrouter.ai/api/v1', 'https://api.x.ai/v1'];
  const before = db.providers.length;
  db.providers = db.providers.filter(
    (provider) => !(legacy.includes(provider.baseUrl) && !provider.apiKey),
  );
  if (db.providers.length !== before) changed = true;

  const ensure = (label, model) => {
    if (db.providers.some((provider) => provider.model === model)) return null;
    const provider = {
      id: id(),
      label,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model,
      kind: 'ollama',
      apiKey: '',
    };
    db.providers.push(provider);
    changed = true;
    return provider;
  };
  const kimi = ensure('Kimi K3.1 Pro · cloud', 'kimi-k3.1-pro:cloud');
  const minimax = ensure('MiniMax M3 · cloud', 'minimax-m3:cloud');
  if (!db.providers.some((provider) => provider.label === 'Ollama local')) {
    db.providers.push({
      id: id(),
      label: 'Ollama local',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: '',
      kind: 'ollama',
      apiKey: '',
    });
    changed = true;
  }

  db.studio = db.studio && typeof db.studio === 'object' ? db.studio : {};
  const kimiNow = db.providers.find((provider) => provider.model === 'kimi-k3.1-pro:cloud');
  const minimaxNow = db.providers.find((provider) => provider.model === 'minimax-m3:cloud');
  if (!db.studio.judgePrimaryId && minimaxNow) {
    db.studio.judgePrimaryId = minimaxNow.id;
    changed = true;
  }
  if (!db.studio.judgeMediatorId && kimiNow) {
    db.studio.judgeMediatorId = kimiNow.id;
    changed = true;
  }
  if (!db.studio.image || (db.studio.image.baseUrl === 'https://api.x.ai/v1' && !db.studio.image.apiKey)) {
    db.studio.image = { baseUrl: '', model: '', apiKey: '' };
    changed = true;
  }
  if (!db.activeProviderId) {
    db.activeProviderId = minimaxNow?.id || db.providers[0]?.id || null;
    changed = true;
  }
  if (normalizeDiary(db)) changed = true;
  if (normalizeMemory(db)) changed = true;
  if (normalizeImageCapabilities(db)) changed = true;
  if (normalizeCapabilities(db)) changed = true;
  if (normalizeWorldRouting(db)) changed = true;
  if (sanitizeAdultSelection(db)) changed = true;
  return changed;
}

export function getDb() {
  if (!DB) throw new Error('Store not initialized');
  return DB;
}

export function dataDir() {
  return path.dirname(DB_FILE);
}

async function persist() {
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(DB, null, 2), 'utf8');
  await fsp.rename(tmp, DB_FILE);
}

/** Serialize writes so two requests cannot interleave a read-modify-write. */
export function mutate(fn, rollback) {
  const run = writeChain.then(async () => {
    try {
      const result = await fn(DB);
      sanitizeAdultSelection(DB);
      await persist();
      return result;
    } catch (error) {
      if (rollback) rollback(DB);
      throw error;
    }
  });
  writeChain = run.catch(() => {});
  return run;
}

export function worldById(worldId) {
  return DB.worlds.find((w) => w.id === worldId) || null;
}

export function listWorlds(lane) {
  return DB.worlds
    .filter((w) => (lane === 'nsfw' ? true : w.lane !== 'nsfw'))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

export function buildBundle(worldId) {
  const world = worldById(worldId);
  if (!world) return null;
  return {
    world,
    lore: DB.lore.filter((x) => x.worldId === worldId),
    characters: DB.characters.filter((x) => x.worldId === worldId),
    quests: DB.quests.filter((x) => x.worldId === worldId),
    objects: DB.objects.filter((x) => x.worldId === worldId),
  };
}

/** Markdown game-design brief generated from the world state. */
export function buildDesignDoc(worldId) {
  const b = buildBundle(worldId);
  if (!b) return null;
  const { world } = b;
  const lines = [
    `# ${world.title}`,
    '',
    `**Genre:** ${world.genre || 'Unset'}  `,
    `**Lane:** ${world.lane === 'nsfw' ? 'Adult (21+)' : 'Safe for work'}  `,
    `**Logline:** ${world.logline || 'Unset'}`,
    '',
    '## Cast',
    '',
  ];
  if (!b.characters.length) lines.push('_No cast yet._');
  for (const c of b.characters) {
    lines.push(`- **${c.name}** — ${c.role || 'role open'} (${c.age}). ${c.summary}`);
    if (c.traits.length) lines.push(`  - Traits: ${c.traits.join(', ')}`);
  }
  lines.push('', '## Lore', '');
  if (!b.lore.length) lines.push('_No lore yet._');
  for (const l of b.lore) {
    lines.push(`### ${l.title} (${l.kind})`, '', l.body, '');
  }
  lines.push('## Quests', '');
  if (!b.quests.length) lines.push('_No quests yet._');
  for (const q of b.quests) {
    lines.push(`### ${q.act} — ${q.title} [${q.status}]`, '', q.objective, '');
    q.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    if (q.reward) lines.push('', `Reward: ${q.reward}`, '');
  }
  lines.push('## 3D Scene', '');
  if (!b.objects.length) lines.push('_No scene objects yet._');
  for (const o of b.objects) {
    lines.push(
      `- **${o.name}** — ${o.shape}, colour ${o.color}, at [${o.position.join(', ')}], scale ${o.scale}. ${o.note}`,
    );
  }
  lines.push(
    '',
    '## Build notes',
    '',
    '- Preview the scene in the 3D panel; shapes are primitives, so the layout is a blockout, not final art.',
    '- Quest steps are written as playable beats: one verb per step.',
    '- Adult lane content is gated at 21+ and every character must be 21 or older.',
  );
  return lines.join('\n');
}
