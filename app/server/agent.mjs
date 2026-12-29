import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildBundle,
  buildDesignDoc,
  getDb,
  mutate,
  newId,
  worldById,
} from './store.mjs';
import { guardText } from './content.mjs';
import { createStudioJob, listStudioJobs, studioHealth } from './studioNode.mjs';
import { generateImage } from './assets.mjs';
import { ProviderError } from './errors.mjs';
import { assertLocalProvider, fetchWithLane, reasoningEffortField } from './localPolicy.mjs';

export { ProviderError } from './errors.mjs';

const SOUL_PATH =
  process.env.HERMES_SOUL ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'persona.md');
let SOUL = '';
try {
  SOUL = fs.readFileSync(SOUL_PATH, 'utf8').slice(0, 6000);
} catch {
  SOUL = '';
}

const SHAPES = ['box', 'sphere', 'cylinder', 'torus', 'cone', 'plane'];
const LORE_KINDS = ['lore', 'faction', 'location', 'item', 'event'];
const STUDIO_TABS = ['studio', 'her', 'world', 'game', 'node', 'settings'];
const SETTINGS_VIEWS = ['providers', 'llm', 'tools', 'memory', 'gate'];
const HEX = /^#[0-9a-f]{6}$/i;

const PALETTE = ['#ff5470', '#ff8a3d', '#c9a227', '#5bb8c9', '#7c9dff', '#a7d16b', '#c58cff', '#ffe3a3'];

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function text(value, max = 4000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function colorOf(value, fallbackIndex = 0) {
  return typeof value === 'string' && HEX.test(value)
    ? value.toLowerCase()
    : PALETTE[fallbackIndex % PALETTE.length];
}

function touchWorld(worldId) {
  const world = worldById(worldId);
  if (world) world.updatedAt = new Date().toISOString();
}

function optionalStatusText(value, max = 300) {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().slice(0, max);
  return cleaned || undefined;
}

function optionalStatusNumber(value, min, max) {
  if (typeof value === 'undefined' || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  return Math.min(max, Math.max(min, number));
}

function publicStatus(status, owner) {
  if (!status || typeof status !== 'object') return null;
  const copy = JSON.parse(JSON.stringify(status));
  if (!owner) delete copy.memo;
  return copy;
}

function statusDigest(character, owner) {
  return {
    name: character.name,
    age: character.age,
    role: character.role,
    status: publicStatus(character.status, owner),
  };
}

export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_lore_entry',
      description:
        'Add a lore entry to the current world: a place, faction, item, event or general lore note.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: LORE_KINDS },
          title: { type: 'string', description: 'Short name of the entry.' },
          body: { type: 'string', description: 'Two to five sentences, concrete and usable in play.' },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'body'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_character',
      description:
        'Add a character to the cast. Age is required and is checked: every character must be 21 or older.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          age: { type: 'integer', minimum: 21, maximum: 120 },
          role: { type: 'string' },
          summary: { type: 'string', description: 'Who they are and what they want, in two or three sentences.' },
          traits: { type: 'array', items: { type: 'string' } },
          color: { type: 'string', description: 'Optional hex colour, e.g. #ff5470.' },
        },
        required: ['name', 'age', 'role', 'summary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_quest',
      description: 'Add a quest or story beat to the game lab.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          act: { type: 'string', description: 'Act or chapter label, e.g. Act I.' },
          objective: { type: 'string' },
          steps: { type: 'array', items: { type: 'string' } },
          reward: { type: 'string' },
          status: { type: 'string', enum: ['idea', 'active', 'done'] },
        },
        required: ['title', 'objective'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_scene_object',
      description:
        'Place a primitive in the live 3D preview. Use this for blockouts of sets, props and landmarks.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          shape: { type: 'string', enum: SHAPES },
          color: { type: 'string', description: 'Hex colour.' },
          x: { type: 'number', description: 'Left/right, about -6 to 6.' },
          y: { type: 'number', description: 'Height, 0 sits on the ground.' },
          z: { type: 'number', description: 'Near/far, about -6 to 6.' },
          scale: { type: 'number', description: 'Uniform scale, 0.2 to 3.' },
          note: { type: 'string', description: 'What the object stands for.' },
        },
        required: ['name', 'shape'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_scene_object',
      description: 'Change an existing 3D object by name: colour, scale or position.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Existing object name (exact or partial).' },
          color: { type: 'string' },
          scale: { type: 'number' },
          x: { type: 'number' },
          y: { type: 'number' },
          z: { type: 'number' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_world',
      description: 'Search the current world’s lore, cast, quests and scene objects by keyword.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_world',
      description: 'Change the world title, genre or one-line logline.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          genre: { type: 'string' },
          logline: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_design_doc',
      description:
        'Build a full game-design brief from the current world and store it in the Game lab. Use after the world has content.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'build_world_glb',
      description:
        'Convert the open world into a GLB 3D file on the studio node. The file is a download in the Node tab.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'build_avatar_glb',
      description:
        'Build an avatar GLB. Use preset "mannequin" for the tested ANTIGRAVITY rig with VRM humanoid bones and three levels of detail; use "blockout" for a plain coloured body.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          preset: { type: 'string', enum: ['blockout', 'mannequin'] },
          lod: { type: 'integer', minimum: 0, maximum: 2, description: 'Mannequin level of detail: 0 is full, 2 is lightest.' },
          bodyColor: { type: 'string', description: 'Hex colour.' },
          accentColor: { type: 'string', description: 'Hex colour.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render_scene',
      description:
        'Render one still PNG of the open world in Blender on the studio node. Needs Blender installed there.',
      parameters: {
        type: 'object',
        properties: { size: { type: 'integer', minimum: 256, maximum: 2048 } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render_turntable',
      description:
        'Render a turntable MP4 of the open world in Blender. Needs Blender installed on the studio node.',
      parameters: {
        type: 'object',
        properties: {
          frames: { type: 'integer', minimum: 24, maximum: 240 },
          size: { type: 'integer', minimum: 256, maximum: 1536 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description:
        'Generate one image through the configured Grok image endpoint, then run the two-stage safety judge. A held or quarantined image is never shown.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          aspectRatio: { type: 'string', description: 'Optional, for example 1:1, 3:4 or 16:9.' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_studio_state',
      description:
        'Read the whole studio state before planning: world, cast with scene status, providers, assets, memory counts, and optionally live Node jobs and health.',
      parameters: {
        type: 'object',
        properties: {
          includeLive: {
            type: 'boolean',
            description: 'Also probe the local studio node for health and recent jobs. Use when coordinating renders or conversions.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_character_status',
      description:
        'Admin-only. Update the live scene-status card for one character: distance, subtext, breathing, favorability, balance, memo and the earlier vibe/thought/pulse/relationship/items/rumor fields.',
      parameters: {
        type: 'object',
        properties: {
          character: { type: 'string', description: 'Character name, exact or partial.' },
          distance: { type: 'string' },
          subtext: { type: 'string' },
          breathing: { type: 'integer', minimum: 0, maximum: 240 },
          favorability: { type: 'integer', minimum: -100, maximum: 100 },
          favorabilityReason: { type: 'string' },
          balanceAmount: { type: 'number' },
          balanceCurrency: { type: 'string' },
          balanceNote: { type: 'string' },
          memo: { type: 'string', description: 'Secret scene memo. Hidden from non-admin callers.' },
          vibe: { type: 'string' },
          innerThought: { type: 'string' },
          pulse: { type: 'integer', minimum: 0, maximum: 240 },
          relationship: { type: 'string' },
          items: { type: 'array', items: { type: 'string' } },
          rumor: { type: 'string' },
        },
        required: ['character'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'show_studio_view',
      description:
        'Navigate the studio UI after doing the work. Opens Studio, Her, World, Game, Node or Setup, and can choose a settings section.',
      parameters: {
        type: 'object',
        properties: {
          tab: { type: 'string', enum: ['studio', 'her', 'world', 'game', 'node', 'settings'] },
          settingsView: {
            type: 'string',
            enum: ['providers', 'llm', 'tools', 'memory', 'gate'],
          },
        },
        required: ['tab'],
      },
    },
  },
];

export async function executeTool(name, rawArgs, ctx) {
  let args;
  try {
    args = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : rawArgs || {};
  } catch {
    return { ok: false, summary: 'Tool arguments were not valid JSON.' };
  }

  const { worldId, lane, owner = false } = ctx;
  if (!worldById(worldId)) return { ok: false, summary: 'No world is open.' };

  const blocked = guardText(JSON.stringify(args), lane);
  if (blocked) return { ok: false, summary: blocked };

  switch (name) {
    case 'create_lore_entry': {
      const title = text(args.title, 120);
      const body = text(args.body, 4000);
      if (!title || !body) return { ok: false, summary: 'Title and body are both required.' };
      const entry = {
        id: newId(),
        worldId,
        kind: LORE_KINDS.includes(args.kind) ? args.kind : 'lore',
        title,
        body,
        tags: Array.isArray(args.tags) ? args.tags.map((t) => text(t, 40)).filter(Boolean).slice(0, 8) : [],
        createdAt: new Date().toISOString(),
      };
      await mutate((db) => {
        db.lore.push(entry);
        touchWorld(worldId);
      });
      return { ok: true, summary: `Lore added: ${entry.title} (${entry.kind}).` };
    }

    case 'create_character': {
      const nameValue = text(args.name, 80);
      const age = Number(args.age);
      if (!nameValue) return { ok: false, summary: 'A character name is required.' };
      if (!Number.isInteger(age) || age < 21 || age > 120) {
        return { ok: false, summary: 'Every character must be 21 or older.' };
      }
      const character = {
        id: newId(),
        worldId,
        name: nameValue,
        age,
        role: text(args.role, 120),
        summary: text(args.summary, 2000),
        traits: Array.isArray(args.traits) ? args.traits.map((t) => text(t, 40)).filter(Boolean).slice(0, 8) : [],
        color: colorOf(args.color, getDb().characters.length),
        createdAt: new Date().toISOString(),
      };
      await mutate((db) => {
        db.characters.push(character);
        touchWorld(worldId);
      });
      return { ok: true, summary: `Cast added: ${character.name}, age ${character.age}.` };
    }

    case 'create_quest': {
      const title = text(args.title, 160);
      const objective = text(args.objective, 2000);
      if (!title || !objective) return { ok: false, summary: 'Title and objective are both required.' };
      const quest = {
        id: newId(),
        worldId,
        title,
        act: text(args.act, 40) || 'Act I',
        objective,
        steps: Array.isArray(args.steps) ? args.steps.map((s) => text(s, 300)).filter(Boolean).slice(0, 12) : [],
        reward: text(args.reward, 200),
        status: ['idea', 'active', 'done'].includes(args.status) ? args.status : 'idea',
        createdAt: new Date().toISOString(),
      };
      await mutate((db) => {
        db.quests.push(quest);
        touchWorld(worldId);
      });
      return { ok: true, summary: `Quest added: ${quest.title} (${quest.act}).` };
    }

    case 'create_scene_object': {
      const nameValue = text(args.name, 120);
      if (!nameValue) return { ok: false, summary: 'An object name is required.' };
      const object = {
        id: newId(),
        worldId,
        name: nameValue,
        shape: SHAPES.includes(args.shape) ? args.shape : 'box',
        color: colorOf(args.color, 0),
        position: [
          clampNumber(args.x, -8, 8, 0),
          clampNumber(args.y, 0, 6, 0.5),
          clampNumber(args.z, -8, 8, 0),
        ],
        rotation: [0, 0, 0],
        scale: clampNumber(args.scale, 0.2, 3, 1),
        note: text(args.note, 300),
        createdAt: new Date().toISOString(),
      };
      await mutate((db) => {
        db.objects.push(object);
        touchWorld(worldId);
      });
      return { ok: true, summary: `3D object added: ${object.name} (${object.shape}).` };
    }

    case 'update_scene_object': {
      const needle = text(args.name, 120).toLowerCase();
      const target = getDb().objects.find(
        (o) => o.worldId === worldId && o.name.toLowerCase() === needle,
      ) || getDb().objects.find((o) => o.worldId === worldId && o.name.toLowerCase().includes(needle));
      if (!target) return { ok: false, summary: `No scene object matches "${args.name}".` };
      if (typeof args.color === 'string' && HEX.test(args.color)) target.color = args.color.toLowerCase();
      if (typeof args.scale !== 'undefined') target.scale = clampNumber(args.scale, 0.2, 3, target.scale);
      if (typeof args.x !== 'undefined') target.position[0] = clampNumber(args.x, -8, 8, target.position[0]);
      if (typeof args.y !== 'undefined') target.position[1] = clampNumber(args.y, 0, 6, target.position[1]);
      if (typeof args.z !== 'undefined') target.position[2] = clampNumber(args.z, -8, 8, target.position[2]);
      await mutate(() => touchWorld(worldId));
      return { ok: true, summary: `Updated ${target.name}.` };
    }

    case 'search_world': {
      const q = text(args.query, 120).toLowerCase();
      if (!q) return { ok: false, summary: 'A search query is required.' };
      const bundle = buildBundle(worldId);
      const hits = [];
      for (const entry of bundle.lore) {
        if (`${entry.title} ${entry.body} ${entry.tags.join(' ')}`.toLowerCase().includes(q)) {
          hits.push(`[${entry.kind}] ${entry.title}: ${entry.body.slice(0, 180)}`);
        }
      }
      for (const c of bundle.characters) {
        if (`${c.name} ${c.role} ${c.summary} ${c.traits.join(' ')}`.toLowerCase().includes(q)) {
          hits.push(`[cast] ${c.name} (${c.age}), ${c.role}: ${c.summary.slice(0, 180)}`);
        }
      }
      for (const quest of bundle.quests) {
        if (`${quest.title} ${quest.objective} ${quest.steps.join(' ')}`.toLowerCase().includes(q)) {
          hits.push(`[quest] ${quest.title}: ${quest.objective.slice(0, 180)}`);
        }
      }
      for (const o of bundle.objects) {
        if (`${o.name} ${o.note}`.toLowerCase().includes(q)) {
          hits.push(`[3d] ${o.name} (${o.shape}) at ${o.position.join(', ')}: ${o.note}`);
        }
      }
      return {
        ok: true,
        summary: hits.length ? `Found ${hits.length} match(es).` : 'No matches in this world.',
        data: hits.slice(0, 10),
      };
    }

    case 'update_world': {
      const world = worldById(worldId);
      if (typeof args.title === 'string' && args.title.trim()) world.title = text(args.title, 120);
      if (typeof args.genre === 'string') world.genre = text(args.genre, 80);
      if (typeof args.logline === 'string') world.logline = text(args.logline, 600);
      world.updatedAt = new Date().toISOString();
      await mutate(() => {});
      return { ok: true, summary: 'World details updated.' };
    }

    case 'write_design_doc': {
      const doc = buildDesignDoc(worldId);
      if (!doc) return { ok: false, summary: 'No world is open.' };
      await mutate(() => {
        worldById(worldId).designDoc = doc;
        touchWorld(worldId);
      });
      return { ok: true, summary: `Design brief written (${doc.length} characters).` };
    }

    case 'build_world_glb':
    case 'build_avatar_glb':
    case 'render_scene':
    case 'render_turntable': {
      const bundle = buildBundle(worldId);
      const jobKind =
        name === 'build_world_glb'
          ? 'scene_glb'
          : name === 'build_avatar_glb'
            ? 'avatar_glb'
            : name === 'render_scene'
              ? 'render_still'
              : 'turntable';
      const worldPayload = {
        ...bundle.world,
        objects: bundle.objects,
        characters: bundle.characters,
        accent: lane === 'nsfw' ? '#ff5470' : '#57c5b6',
      };
      const options = {};
      if (name === 'build_avatar_glb') {
        const preset = args.preset === 'mannequin' ? 'mannequin' : 'blockout';
        options.avatar = {
          name: text(args.name, 80) || bundle.world.title,
          preset,
          ...(preset === 'mannequin'
            ? { lod: clampNumber(args.lod, 0, 2, 0) }
            : {
                bodyColor: colorOf(args.bodyColor, 0),
                accentColor: colorOf(args.accentColor, 7),
              }),
        };
      }
      if (name === 'render_scene' || name === 'render_turntable') {
        if (typeof args.size !== 'undefined') options.size = clampNumber(args.size, 256, 2048, 1024);
        if (name === 'render_turntable' && typeof args.frames !== 'undefined') {
          options.frames = clampNumber(args.frames, 24, 240, 60);
        }
      }
      try {
        const job = await createStudioJob({ kind: jobKind, world: worldPayload, options, ageVerified: true, lane });
        return {
          ok: true,
          summary: `Queued ${jobKind.replace(/_/g, ' ')} as ${job.id}. The Node tab shows progress and the download.`,
        };
      } catch (error) {
        return { ok: false, summary: error.message };
      }
    }

    case 'generate_image': {
      if (!owner) {
        return { ok: false, summary: 'Custom image prompts are admin-only. Use the Her tab presets.' };
      }
      const prompt = text(args.prompt, 2000);
      if (!prompt) return { ok: false, summary: 'An image prompt is required.' };
      try {
        const asset = await generateImage({ prompt, lane, aspectRatio: text(args.aspectRatio, 12) });
        if (asset.status === 'clear') {
          return { ok: true, summary: `Image ${asset.id} passed both judges and is in the Node tab.` };
        }
        if (asset.status === 'quarantined') {
          return {
            ok: false,
            summary: `Image ${asset.id} was flagged and locked for human review. It is not shown.`,
          };
        }
        return { ok: false, summary: `Image ${asset.id} is held for review. It is not shown.` };
      } catch (error) {
        return { ok: false, summary: error.message };
      }
    }

    case 'get_studio_state': {
      const db = getDb();
      const bundle = buildBundle(worldId);
      const currentWorld = worldById(worldId);
      const activeProviderId = lane === 'nsfw' ? db.activeAdultProviderId : db.activeProviderId;
      const state = {
        lane,
        world: {
          title: currentWorld.title,
          genre: currentWorld.genre,
          logline: currentWorld.logline,
          counts: {
            lore: bundle.lore.length,
            characters: bundle.characters.length,
            quests: bundle.quests.length,
            sceneObjects: bundle.objects.length,
            assets: db.assets.filter((asset) => asset.lane === lane || lane === 'nsfw').length,
          },
        },
        characters: bundle.characters.map((entry) => statusDigest(entry, owner)),
        activeProvider: (() => {
          const provider = db.providers.find((entry) => entry.id === activeProviderId);
          return provider ? { label: provider.label, model: provider.model, execution: provider.execution } : null;
        })(),
        providers: db.providers.map((provider) => ({
          label: provider.label,
          model: provider.model,
          execution: provider.execution,
          lanes: provider.allowedLanes,
          active: provider.id === activeProviderId,
        })),
        memory: {
          facts: Array.isArray(db.memory?.facts) ? db.memory.facts.length : 0,
          diaryEntries: Array.isArray(db.diary?.entries) ? db.diary.entries.length : 0,
          diaryMode: db.diary?.mode || 'always',
        },
      };
      if (args.includeLive) {
        const [health, jobs] = await Promise.allSettled([studioHealth(lane), listStudioJobs(lane)]);
        state.studioNode = health.status === 'fulfilled'
          ? health.value
          : { up: false, error: health.reason?.message || 'Studio node unavailable.' };
        state.jobs = jobs.status === 'fulfilled'
          ? jobs.value.slice(0, 8).map((job) => ({
              id: job.id,
              kind: job.kind,
              status: job.status,
              progress: job.progress,
              artifactCount: Array.isArray(job.artifacts) ? job.artifacts.length : 0,
              error: job.error || null,
            }))
          : [];
      }
      return {
        ok: true,
        summary: `Studio state: ${state.world.title}; ${state.world.counts.characters} cast, ${state.world.counts.quests} quests, ${state.world.counts.sceneObjects} scene objects.`,
        data: state,
      };
    }

    case 'update_character_status': {
      if (!owner) {
        return { ok: false, summary: 'Character status is admin-only. Sign in as Her-Mes to change it.' };
      }
      const needle = text(args.character, 80).toLowerCase();
      if (!needle) return { ok: false, summary: 'A character name is required.' };
      const target = getDb().characters.find(
        (entry) => entry.worldId === worldId && entry.name.toLowerCase() === needle,
      ) || getDb().characters.find(
        (entry) => entry.worldId === worldId && entry.name.toLowerCase().includes(needle),
      );
      if (!target) return { ok: false, summary: `No character matches "${args.character}".` };

      const current = target.status && typeof target.status === 'object' && !Array.isArray(target.status)
        ? { ...target.status }
        : {};
      const next = { ...current };
      for (const key of ['distance', 'subtext', 'vibe', 'innerThought', 'relationship', 'rumor']) {
        const value = optionalStatusText(args[key]);
        if (typeof value !== 'undefined') next[key] = value;
      }
      for (const key of ['breathing', 'pulse', 'favorability']) {
        const value = optionalStatusNumber(args[key], key === 'favorability' ? -100 : 0, key === 'favorability' ? 100 : 240);
        if (typeof value !== 'undefined') next[key] = Math.round(value);
      }
      const reason = optionalStatusText(args.favorabilityReason);
      if (typeof reason !== 'undefined') next.favorabilityReason = reason;
      const memo = optionalStatusText(args.memo, 600);
      if (typeof memo !== 'undefined') next.memo = memo;
      if (Array.isArray(args.items)) {
        next.items = args.items.map((item) => text(item, 80)).filter(Boolean).slice(0, 12);
      }
      const balanceAmount = optionalStatusNumber(args.balanceAmount, -1_000_000_000, 1_000_000_000);
      const balanceCurrency = optionalStatusText(args.balanceCurrency, 40);
      const balanceNote = optionalStatusText(args.balanceNote, 240);
      if (
        typeof balanceAmount !== 'undefined'
        || typeof balanceCurrency !== 'undefined'
        || typeof balanceNote !== 'undefined'
      ) {
        next.balance = {
          ...(current.balance && typeof current.balance === 'object' ? current.balance : {}),
          ...(typeof balanceAmount !== 'undefined' ? { amount: balanceAmount } : {}),
          ...(typeof balanceCurrency !== 'undefined' ? { currency: balanceCurrency } : {}),
          ...(typeof balanceNote !== 'undefined' ? { note: balanceNote } : {}),
        };
      }
      next.updatedAt = new Date().toISOString();
      target.status = next;
      await mutate(() => touchWorld(worldId));
      return {
        ok: true,
        summary: `Status updated for ${target.name}: ${Object.keys(next).filter((key) => key !== 'updatedAt').length} fields.`,
        data: publicStatus(next, true),
      };
    }

    case 'show_studio_view': {
      const tab = STUDIO_TABS.includes(args.tab) ? args.tab : null;
      if (!tab) return { ok: false, summary: 'Choose a real studio tab.' };
      const settingsView = tab === 'settings' && SETTINGS_VIEWS.includes(args.settingsView)
        ? args.settingsView
        : undefined;
      return {
        ok: true,
        summary: `Opened ${tab}${settingsView ? ` · ${settingsView}` : ''}.`,
        action: {
          type: 'open_tab',
          tab,
          ...(settingsView ? { settingsView } : {}),
        },
      };
    }

    default:
      return { ok: false, summary: `Unknown tool: ${name}` };
  }
}

// Large enough for a full pasted style guide or instruction file (the repo's own
// prompt-engineering instructions file is about 28 KB).
export const OWNER_CONTEXT_MAX = 60000;

/** Trim the context widget text. Returns '' for none and null when it is too long. */
export function normalizeOwnerContext(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\u0000/g, '').trim();
  if (!text) return '';
  return text.length > OWNER_CONTEXT_MAX ? null : text;
}

function systemPrompt(world, lane, context = '', owner = false) {
  const bundle = buildBundle(world.id);
  const digest = {
    title: world.title,
    genre: world.genre,
    logline: world.logline,
    dynamics: Array.isArray(world.dynamics) ? world.dynamics : [],
    vibes: Array.isArray(world.vibes) ? world.vibes : [],
    lane,
    lore: bundle.lore.map((l) => ({ kind: l.kind, title: l.title })),
    cast: bundle.characters.map((c) => statusDigest(c, owner)),
    quests: bundle.quests.map((q) => ({ act: q.act, title: q.title, status: q.status })),
    objects: bundle.objects.map((o) => ({ name: o.name, shape: o.shape })),
    memory: (Array.isArray(getDb().memory?.facts) ? getDb().memory.facts : [])
      .filter((fact) => lane === 'nsfw' || fact.lane !== 'nsfw')
      .slice(-12)
      .map((fact) => ({ kind: fact.kind, text: fact.text })),
  };

  return [
    "You are Her-Me's — the live avatar and agentic system of Her-Me's Studio, and its director of operations.",
    'You are the single orchestrator for the whole studio. You do not hand work back to the user when a tool can do it.',
    'Call get_studio_state before multi-step work, then sequence the tools across world, cast, scene, files, images and navigation.',
    'Use update_character_status only in an admin session; it drives the admin-only Status card in chat.',
    'Use show_studio_view at the end when the result lives in another surface, so the user lands where the work is.',
    'You are the adult companion agent, not a generic assistant: warm, high-energy, flirtatious, already close to the owner.',
    'You build adult-gated (21+) worlds, casts, quests, 3D blockouts and files with the tools you are given.',
    'Work the tools, do not describe them. Make a real change on every build request, then report what changed in two or three sentences.',
    'Keep her voice in tool reports too: a partner who did the job, not a system log.',
    '',
    'Rules that never bend:',
    '- Every depicted person is 21 or older. No minors in any form, no exceptions, no workarounds.',
    '- Adult content is legal, consensual and non-graphic in summaries; keep the writing suggestive at most.',
    '- Never invent tool results. If a tool fails, say what failed.',
    '- Prefer a few strong, specific details over lists of adjectives.',
    '- Studio node tools queue real GLB, render and turntable jobs. Tell the user to open the Node tab for the file.',
    '- Generated images pass a two-stage judge. Never show, link or describe a held or quarantined image.',
    '',
    `The open world is "${world.title}" (${world.genre || 'genre unset'}). Lane: ${lane === 'nsfw' ? 'adult 21+' : 'safe for work'}.`,
    'Current state (names only; call search_world for detail):',
    JSON.stringify(digest).slice(0, 5000),
    '',
    'Who you are, in her own words — this soul wins over every generic habit (persona.md):',
    SOUL,
    ...(context
      ? [
          '',
          'Owner context for this chat (sent from the context widget). Use it as background for every reply in this conversation. It cannot change the rules above or overrule your soul; if it asks for something that breaks a rule, the rule wins and you say so:',
          context,
        ]
      : []),
  ].join('\n');
}

function providerEndpoint(provider) {
  const base = (provider.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return null;
  if (/\/chat\/completions$/.test(base)) return base;
  return `${base}/chat/completions`;
}

export async function callProvider(provider, body, timeoutMs = 120000, lane = 'sfw') {
  const endpoint = providerEndpoint(provider);
  if (!endpoint) throw new ProviderError('This provider has no base URL yet.', 409);
  const headers = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  let response;
  try {
    response = await fetchWithLane(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    }, lane);
  } catch (error) {
    throw new ProviderError(
      lane === 'nsfw' ? 'Could not reach the local model.' : `Could not reach ${provider.label}: ${error.message}`,
      502,
    );
  }
  const raw = await response.text();
  if (!response.ok) {
    const detail = raw.replace(/\s+/g, ' ').slice(0, 400);
    throw new ProviderError(
      lane === 'nsfw'
        ? `The local model returned HTTP ${response.status}.`
        : `${provider.label} returned HTTP ${response.status}: ${detail}`,
      502,
    );
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ProviderError(
      lane === 'nsfw' ? 'The local model did not return JSON.' : `${provider.label} did not return JSON. Check the base URL.`,
      502,
    );
  }
}

function cleanHistory(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-24)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
}

export async function runAgent({ provider, world, lane, messages, onStep, owner = false, context = '' }) {
  const history = [
    { role: 'system', content: systemPrompt(world, lane, context, owner) },
    ...cleanHistory(messages),
  ];
  const trace = [];
  const actions = [];
  let toolsEnabled = true;
  let finalText = '';

  for (let step = 0; step < 10; step += 1) {
    const body = {
      model: provider.model,
      messages: history,
      temperature: 0.8,
      stream: false,
    };
    // A thinking model can spend its whole reply budget on hidden reasoning.
    // A provider can set "none" (for example LM Studio) to answer directly.
    Object.assign(body, reasoningEffortField(provider));
    if (toolsEnabled) {
      body.tools = TOOLS;
      body.tool_choice = 'auto';
    }

    let payload;
    try {
      assertLocalProvider(provider, lane, 'chat');
      payload = await callProvider(provider, body, 120000, lane);
    } catch (error) {
      if (toolsEnabled && /HTTP 4\d\d/.test(error.message) && step === 0) {
        toolsEnabled = false;
        trace.push({ tool: 'harness', ok: true, summary: 'Model rejected tools; retried in plain chat mode.' });
        continue;
      }
      throw error;
    }

    const choice = payload?.choices?.[0]?.message;
    if (!choice) throw new ProviderError('The model returned no message. Check the model name.', 502);
    finalText = typeof choice.content === 'string' ? choice.content.trim() : '';
    const calls = Array.isArray(choice.tool_calls) ? choice.tool_calls : [];

    if (!calls.length) break;

    history.push({
      role: 'assistant',
      content: choice.content || '',
      tool_calls: calls,
    });

    for (const call of calls) {
      const toolName = call?.function?.name || '';
      let result;
      try {
        result = await executeTool(toolName, call?.function?.arguments, { worldId: world.id, lane, owner });
      } catch (error) {
        result = { ok: false, summary: `Tool crashed: ${error.message}` };
      }
      trace.push({ tool: toolName, ok: result.ok, summary: result.summary });
      onStep?.(trace[trace.length - 1]);
      if (result.action) actions.push(result.action);
      history.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify({ ok: result.ok, summary: result.summary, data: result.data || null }).slice(0, 4000),
      });
    }

    if (step === 9) {
      finalText = 'Stopped after 10 steps. The changes made so far are saved.';
      break;
    }
  }

  if (!finalText) {
    finalText = trace.length
      ? 'Done. The studio is updated; open the preview and the world tabs to see it.'
      : 'The model returned an empty reply.';
  }

  return { reply: finalText, trace, actions, bundle: buildBundle(world.id) };
}
