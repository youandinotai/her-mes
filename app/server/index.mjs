import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

import {
  MIN_AGE,
  ageFromDob,
  clearCookie,
  createSession,
  initAuth,
  readSession,
  serializeCookie,
} from './auth.mjs';
import { OWNER_CONTEXT_MAX, ProviderError, normalizeOwnerContext, runAgent } from './agent.mjs';
import { assertLocalProvider, fetchWithLane, isLoopbackUrl } from './localPolicy.mjs';
import { guardAgeText, guardText } from './content.mjs';
import {
  LocationMediaError,
  findLocationMediaItem,
  parseLocationMediaSet,
  writeLocationMediaSet,
} from './locationMedia.mjs';
import {
  convertFile,
  createStudioJob,
  getStudioJob,
  listNarrationVoices,
  listStudioJobs,
  synthesizeNarration,
  readPendingStudioFile,
  openStudioFile,
  releaseStudioFiles,
  releaseStudioJob,
  studioHealth,
} from './studioNode.mjs';
import {
  AssetError,
  generateImage,
  listAssets,
  quarantineSummary,
  saveStudioSettings,
  saveUpload,
  serveAsset,
  setLocalVisionJudge,
  studioSettings,
  verifyAuditChain,
} from './assets.mjs';
import { listLocalOllamaModels } from './localModels.mjs';
import { decide } from './decisionRouter.mjs';
import { DiaryError, diaryState, reflectOnRun, setDiaryMode } from './diary.mjs';
import { MemoryError, forgetFact, learnFromRun, storyState } from './memory.mjs';
import { StockImagesError, searchBackdrops, stockStatus } from './stockImages.mjs';
import { registerEasyRoutes } from './easyRoutes.mjs';
import { registerEditorPreviewRoutes } from './editorPreview.mjs';
import {
  buildBundle,
  buildDesignDoc,
  getDb,
  initStore,
  listWorlds,
  mutate,
  newId,
  providerSupportsLane,
  worldById,
} from './store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.HM_DATA_DIR || path.join(APP_ROOT, 'data');
const HER_IMAGE_DIR = process.env.HM_HER_IMAGE_DIR || path.join(DATA_DIR, 'her-images');
const MANNEQUIN_DIR = path.resolve(APP_ROOT, '..', 'studio_node', 'vendor', 'antigravity', 'mannequin');
const MANNEQUIN_PREVIEW = process.env.HM_MANNEQUIN_PREVIEW ? path.resolve(process.env.HM_MANNEQUIN_PREVIEW) : '';
const MANNEQUIN_FILES = new Map([
  ['lod0', 'mannequin-lod0.glb'],
  ['lod1', 'mannequin-lod1.glb'],
  ['lod2', 'mannequin-lod2.glb'],
]);
const PORT = Number(process.env.PORT || 3101);
const EASY_PAGE = path.join(APP_ROOT, 'easy.html');
const EASY_DISABLED = process.env.HM_EASY_DISABLED === '1';

initAuth(DATA_DIR);
await initStore(DATA_DIR);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50mb' }));

const fail = (res, status, error, code) => res.status(status).json({ error, code });
const OWNER_ALWAYS = process.env.HM_ADMIN === '1';
const LAN_MODE = process.env.HM_LAN === '1';
const HOST = process.env.HM_HOST || (LAN_MODE ? '0.0.0.0' : '127.0.0.1');
const LOOPBACK_ONLY = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
const ADMIN_ACCOUNT = clean(process.env.HM_ADMIN_ACCOUNT || 'Her-Mes', 80);
const ADMIN_PIN_PLAIN = String(process.env.HM_ADMIN_PIN || '');
const ADMIN_PIN_HASH = String(
  process.env.HM_ADMIN_PIN_SHA256
    || (ADMIN_PIN_PLAIN ? crypto.createHash('sha256').update(ADMIN_PIN_PLAIN).digest('hex') : ''),
).trim().toLowerCase();
const ADMIN_MAX_ATTEMPTS = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000;
const adminFailures = new Map();

function adminClientKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function adminLockRemaining(req) {
  const entry = adminFailures.get(adminClientKey(req));
  if (!entry) return 0;
  if (entry.until && Date.now() >= entry.until) {
    adminFailures.delete(adminClientKey(req));
    return 0;
  }
  return entry.until ? entry.until - Date.now() : 0;
}

function noteAdminFailure(req) {
  const key = adminClientKey(req);
  const current = adminFailures.get(key);
  const active = current && (!current.until || Date.now() < current.until);
  const count = (active ? current.count : 0) + 1;
  adminFailures.set(key, {
    count,
    until: count >= ADMIN_MAX_ATTEMPTS ? Date.now() + ADMIN_LOCK_MS : 0,
  });
}

function noteAdminSuccess(req) {
  adminFailures.delete(adminClientKey(req));
}

function pinMatches(pin) {
  const expected = Buffer.from(ADMIN_PIN_HASH, 'hex');
  if (expected.length !== 32) return false;
  const actual = crypto.createHash('sha256').update(pin).digest();
  return crypto.timingSafeEqual(actual, expected);
}

function mePayload(session, admin) {
  return {
    verified: true,
    age: session.age,
    lane: session.lane === 'nsfw' ? 'nsfw' : 'sfw',
    nsfwUnlocked: true,
    minAge: MIN_AGE,
    admin,
    plan: admin ? 'admin' : 'preview',
  };
}

function sessionOf(req) {
  return readSession(req);
}

/**
 * Owner on this machine only. A loopback peer can also be a tunnel, so this
 * check is off when the server listens beyond loopback, and it refuses any
 * request that carries proxy headers.
 */
function isLocal(req) {
  if (!LOOPBACK_ONLY) return false;
  if (req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) return false;
  const raw = req.socket?.remoteAddress || req.ip || '';
  return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1';
}

/** Owner access: the configured local owner mode, or an admin session after login. */
function adminOf(req, session = sessionOf(req)) {
  return OWNER_ALWAYS || session?.admin === true;
}

function ownerOnly(req, res, next) {
  if (!adminOf(req, req.session)) {
    return fail(res, 403, 'Owner access is required for this setting.', 'ADMIN_ONLY');
  }
  next();
}

function adultOnly(req, res, next) {
  const session = sessionOf(req);
  if (!session || session.age < MIN_AGE) {
    return fail(res, 401, 'Age check required. The studio is 21+.', 'AGE_GATE');
  }
  req.session = session;
  next();
}

function laneOf(req) {
  return req.session?.lane === 'nsfw' ? 'nsfw' : 'sfw';
}

function clean(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function providerCapabilities(input, current = {}) {
  const execution = input.execution === undefined ? current.execution || 'hosted' : input.execution;
  if (execution !== 'local' && execution !== 'hosted') {
    throw new ProviderError('Choose local or hosted execution.', 400, 'invalid_execution');
  }
  const requestedLanes = input.allowedLanes === undefined
    ? current.allowedLanes || ['sfw']
    : input.allowedLanes;
  if (!Array.isArray(requestedLanes) || requestedLanes.some((lane) => lane !== 'sfw' && lane !== 'nsfw')) {
    throw new ProviderError('Provider lanes must contain only SFW and NSFW.', 400, 'invalid_provider_lanes');
  }
  const rawEffort = input.reasoningEffort === undefined
    ? current.reasoningEffort || ''
    : typeof input.reasoningEffort === 'string'
      ? input.reasoningEffort.trim().toLowerCase()
      : null;
  if (rawEffort === null || !['', 'none', 'low', 'medium', 'high'].includes(rawEffort)) {
    throw new ProviderError('Reasoning effort must be empty or one of none, low, medium, high.', 400, 'invalid_reasoning_effort');
  }
  return {
    execution,
    allowedLanes: execution === 'hosted' ? ['sfw'] : [...new Set(requestedLanes)],
    reasoningEffort: rawEffort,
  };
}

function assertProviderLane(provider, lane, purpose) {
  if (!providerSupportsLane(provider, lane)) {
    if (lane === 'nsfw') {
      throw new ProviderError(`Adult ${purpose} requires an explicitly local provider with NSFW enabled.`, 400, 'adult_local_only');
    }
    throw new ProviderError(`This provider is not enabled for ${purpose} in the SFW lane.`, 400, 'provider_lane');
  }
  assertLocalProvider(provider, lane, purpose);
  return provider;
}

function alertLine(line) {
  try {
    fs.appendFileSync(
      path.join(DATA_DIR, 'alerts.log'),
      `${new Date().toISOString()} ${line}\n`,
      { mode: 0o600 },
    );
  } catch {
    /* an alert that cannot be written must not take the request down */
  }
}

function openWorld(req, res) {
  const world = worldById(req.params.id || req.params.worldId);
  if (!world) {
    fail(res, 404, 'World not found.', 'NOT_FOUND');
    return null;
  }
  if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') {
    fail(res, 403, 'This world is in the adult lane. Switch lane to open it.', 'LANE_LOCKED');
    return null;
  }
  return world;
}

function publicProvider(p, activeId, activeAdultId) {
  return {
    id: p.id,
    label: p.label,
    baseUrl: p.baseUrl,
    model: p.model,
    kind: p.kind,
    execution: p.execution,
    allowedLanes: Array.isArray(p.allowedLanes) ? [...p.allowedLanes] : [],
    reasoningEffort: typeof p.reasoningEffort === 'string' ? p.reasoningEffort : '',
    hasKey: Boolean(p.apiKey),
    active: p.id === activeId,
    activeAdult: p.id === activeAdultId,
  };
}

/* ---------- session ---------- */

app.get('/api/me', (req, res) => {
  const session = sessionOf(req);
  if (!session || session.age < MIN_AGE) {
    return res.json({
      verified: false,
      age: null,
      lane: 'sfw',
      nsfwUnlocked: false,
      minAge: MIN_AGE,
      admin: false,
      plan: 'preview',
    });
  }
  const admin = adminOf(req, session);
  res.json({
    verified: true,
    age: session.age,
    lane: session.lane === 'nsfw' ? 'nsfw' : 'sfw',
    nsfwUnlocked: true,
    minAge: MIN_AGE,
    admin,
    plan: admin ? 'admin' : 'preview',
  });
});

app.post('/api/session', (req, res) => {
  const age = ageFromDob(clean(req.body?.dob, 10));
  if (age === null) return fail(res, 400, 'Enter a real date of birth as YYYY-MM-DD.', 'BAD_DOB');
  if (age < MIN_AGE) {
    alertLine(`age-gate refused an account reporting ${age} years old`);
    return fail(res, 403, `You must be ${MIN_AGE} or older to use this studio.`, 'TOO_YOUNG');
  }
  // The studio opens in the 21+ adult lane. The client sends an explicit lane,
  // and a body without one gets NSFW too so a fresh session never starts SFW.
  const lane = req.body?.lane === 'sfw' ? 'sfw' : 'nsfw';
  const adminKey = clean(req.body?.adminKey, 200);
  const keyedOwner = Boolean(process.env.HM_ADMIN_KEY && adminKey && adminKey === process.env.HM_ADMIN_KEY);
  const admin = OWNER_ALWAYS || keyedOwner;
  if (keyedOwner) alertLine('owner admin key accepted at sign-in');
  const cookie = serializeCookie(createSession({ age, lane, admin }));
  res.setHeader('Set-Cookie', cookie);
  res.json({
    verified: true,
    age,
    lane,
    nsfwUnlocked: true,
    minAge: MIN_AGE,
    admin,
    plan: admin ? 'admin' : 'preview',
  });
});

app.post('/api/lane', adultOnly, (req, res) => {
  const lane = req.body?.lane === 'nsfw' ? 'nsfw' : 'sfw';
  const admin = adminOf(req, req.session);
  res.setHeader('Set-Cookie', serializeCookie(createSession({ age: req.session.age, lane, admin })));
  res.json({
    verified: true,
    age: req.session.age,
    lane,
    nsfwUnlocked: true,
    minAge: MIN_AGE,
    admin,
    plan: admin ? 'admin' : 'preview',
  });
});

app.post('/api/admin/login', adultOnly, (req, res) => {
  if (!ADMIN_PIN_HASH || !ADMIN_ACCOUNT) {
    return fail(
      res,
      409,
      'No admin login is configured. Set HM_ADMIN_ACCOUNT and HM_ADMIN_PIN_SHA256, or HM_ADMIN=1 for owner-only local mode.',
      'NO_ADMIN_CREDENTIALS',
    );
  }
  const waitMs = adminLockRemaining(req);
  if (waitMs > 0) {
    res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
    return fail(res, 429, 'Too many admin attempts. Try again in 15 minutes.', 'ADMIN_RATE_LIMITED');
  }
  const account = clean(req.body?.account, 80);
  const pin = clean(req.body?.pin, 32);
  if (account !== ADMIN_ACCOUNT || !pinMatches(pin)) {
    noteAdminFailure(req);
    alertLine(`admin login refused for account "${account || '(blank)'}"`);
    return fail(res, 403, 'Account or PIN is incorrect.', 'BAD_ADMIN_CREDENTIALS');
  }
  noteAdminSuccess(req);
  const cookie = serializeCookie(
    createSession({ age: req.session.age, lane: req.session.lane, admin: true }),
  );
  res.setHeader('Set-Cookie', cookie);
  alertLine(`admin login accepted for account "${ADMIN_ACCOUNT}"`);
  res.json(mePayload(req.session, true));
});

app.post('/api/admin/lock', adultOnly, (req, res) => {
  const cookie = serializeCookie(
    createSession({ age: req.session.age, lane: req.session.lane, admin: false }),
  );
  res.setHeader('Set-Cookie', cookie);
  alertLine('admin session locked; member view restored');
  res.json(mePayload(req.session, false));
});

app.post('/api/admin/unlock', adultOnly, (req, res) => {
  const expected = process.env.HM_ADMIN_KEY;
  if (!expected) {
    return fail(
      res,
      409,
      'No owner key is set. Start the server with HM_ADMIN=1, or set HM_ADMIN_KEY.',
      'NO_ADMIN_KEY',
    );
  }
  const waitMs = adminLockRemaining(req);
  if (waitMs > 0) {
    res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
    return fail(res, 429, 'Too many admin attempts. Try again in 15 minutes.', 'ADMIN_RATE_LIMITED');
  }
  if (clean(req.body?.key, 200) !== expected) {
    noteAdminFailure(req);
    alertLine('owner admin unlock refused: wrong key');
    return fail(res, 403, 'That owner key is not correct.', 'BAD_ADMIN_KEY');
  }
  noteAdminSuccess(req);
  const admin = true;
  res.setHeader(
    'Set-Cookie',
    serializeCookie(createSession({ age: req.session.age, lane: req.session.lane, admin })),
  );
  alertLine('owner admin unlock accepted');
  res.json({ admin, plan: 'admin' });
});

app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', clearCookie());
  res.json({ ok: true });
});

/* ---------- Her preset images ---------- */

const HER_IMAGE_NAME = /^(look|nsfw|story|world|cast|scene|card|wear)-[a-z0-9-]+\.(jpg|jpeg|png|webp|gif)$/;

app.get('/api/her-images/:file', adultOnly, (req, res) => {
  const file = path.basename(req.params.file || '');
  if (!HER_IMAGE_NAME.test(file)) return fail(res, 404, 'Image not found.', 'NOT_FOUND');
  const adultOnlyArt = file.startsWith('nsfw-') || file === 'scene-her-adult.gif';
  if (adultOnlyArt && laneOf(req) !== 'nsfw') {
    return fail(res, 403, 'This image is in the adult lane. Switch lane to open it.', 'LANE_LOCKED');
  }
  const root = path.resolve(HER_IMAGE_DIR);
  const full = path.resolve(root, file);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) {
    return fail(res, 404, 'Image not found.', 'NOT_FOUND');
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(full);
});

/* ---------- private location media ---------- */

app.put('/api/lore/:itemId/media', adultOnly, ownerOnly, async (req, res) => {
  const location = getDb().lore.find((entry) => entry.id === req.params.itemId);
  if (!location) return fail(res, 404, 'Location not found.', 'NOT_FOUND');
  if (location.kind !== 'location') {
    return fail(res, 400, 'Media sets can only be attached to locations.', 'BAD_LOCATION_KIND');
  }
  const world = worldById(location.worldId);
  if (!world) return fail(res, 404, 'World not found.', 'NOT_FOUND');
  if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') {
    return fail(res, 403, 'Switch to the adult lane before importing this location media.', 'LANE_LOCKED');
  }

  let parsed;
  try {
    parsed = parseLocationMediaSet(req.body);
  } catch (error) {
    if (error instanceof LocationMediaError) return fail(res, error.status, error.message, error.code);
    throw error;
  }

  let media;
  try {
    media = await writeLocationMediaSet(DATA_DIR, location.id, parsed);
  } catch {
    return fail(res, 500, 'The media files could not be saved. The active set was not changed.', 'MEDIA_WRITE_FAILED');
  }

  let previous = null;
  try {
    await mutate((db) => {
      const current = db.lore.find((entry) => entry.id === location.id);
      const currentWorld = db.worlds.find((entry) => entry.id === world.id);
      if (!current || current.kind !== 'location' || !currentWorld) {
        throw new Error('Location changed during media import');
      }
      const hadHistory = Object.hasOwn(db.locationMediaHistory, location.id);
      const retained = hadHistory ? db.locationMediaHistory[location.id] : [];
      previous = {
        hadMedia: Object.hasOwn(current, 'media'),
        media: current.media,
        hadHistory,
        retained,
        worldUpdatedAt: currentWorld.updatedAt,
      };
      if (current.media) db.locationMediaHistory[location.id] = [...retained, current.media];
      current.media = media;
      currentWorld.updatedAt = new Date().toISOString();
    }, (db) => {
      if (!previous) return;
      const current = db.lore.find((entry) => entry.id === location.id);
      const currentWorld = db.worlds.find((entry) => entry.id === world.id);
      if (current) {
        if (previous.hadMedia) current.media = previous.media;
        else delete current.media;
      }
      if (previous.hadHistory) db.locationMediaHistory[location.id] = previous.retained;
      else delete db.locationMediaHistory[location.id];
      if (currentWorld) currentWorld.updatedAt = previous.worldUpdatedAt;
    });
  } catch {
    return fail(res, 500, 'The media metadata could not be saved. The active set was not changed.', 'MEDIA_SAVE_FAILED');
  }

  const item = getDb().lore.find((entry) => entry.id === location.id);
  res.json({ item, bundle: buildBundle(world.id) });
});

app.get('/api/location-media/:locationId/:setId/:file', adultOnly, async (req, res) => {
  const location = getDb().lore.find((entry) => entry.id === req.params.locationId && entry.kind === 'location');
  const world = location ? worldById(location.worldId) : null;
  if (!location || !world || (world.lane === 'nsfw' && laneOf(req) !== 'nsfw')) {
    return fail(res, 404, 'Media not found.', 'NOT_FOUND');
  }
  const found = findLocationMediaItem(
    location,
    getDb().locationMediaHistory[location.id] || [],
    req.params.setId,
    req.params.file,
  );
  if (!found) return fail(res, 404, 'Media not found.', 'NOT_FOUND');

  const root = path.resolve(DATA_DIR, 'location-media', location.id, found.set.setId);
  const full = path.resolve(root, found.item.file);
  if (path.dirname(full) !== root) return fail(res, 404, 'Media not found.', 'NOT_FOUND');
  try {
    const [stat, realRoot, realFull] = await Promise.all([
      fs.promises.lstat(full),
      fs.promises.realpath(root),
      fs.promises.realpath(full),
    ]);
    if (!stat.isFile() || path.dirname(realFull) !== realRoot) {
      return fail(res, 404, 'Media not found.', 'NOT_FOUND');
    }
  } catch {
    return fail(res, 404, 'Media not found.', 'NOT_FOUND');
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(found.item.mime);
  res.sendFile(full);
});

/* ---------- worlds ---------- */

app.get('/api/worlds', adultOnly, (req, res) => {
  res.json({ worlds: listWorlds(laneOf(req)) });
});

app.post('/api/worlds', adultOnly, async (req, res) => {
  const title = clean(req.body?.title, 120);
  if (!title) return fail(res, 400, 'A world needs a title.', 'BAD_TITLE');
  const lane = req.body?.lane === 'nsfw' ? 'nsfw' : 'sfw';
  if (lane === 'nsfw' && laneOf(req) !== 'nsfw') {
    return fail(res, 403, 'Switch to the adult lane before you create an adult world.', 'LANE_LOCKED');
  }
  const logline = clean(req.body?.logline, 600);
  const genre = clean(req.body?.genre, 80);
  const rawProviderId = req.body?.providerId;
  if (
    rawProviderId !== undefined
    && rawProviderId !== null
    && (typeof rawProviderId !== 'string' || !rawProviderId.trim())
  ) {
    return fail(res, 400, 'World provider ID must be a non-empty string or null.', 'invalid_world_provider');
  }
  const providerId = clean(rawProviderId, 100);
  let provider = null;
  let model = '';
  if (providerId) {
    provider = getDb().providers.find((entry) => entry.id === providerId);
    if (!provider) return fail(res, 409, 'The selected world provider no longer exists. Choose another provider.', 'world_provider_not_found');
    model = clean(req.body?.model, 160);
    if (!provider.baseUrl) return fail(res, 400, 'The selected provider needs a base URL.', 'incomplete');
    if (!model) return fail(res, 400, 'Choose a live model for this world.', 'world_model_required');
    try {
      assertProviderLane({ ...provider, model }, lane, 'world creation');
    } catch (error) {
      if (error instanceof ProviderError) return fail(res, error.status, error.message, error.code);
      throw error;
    }
  }
  const dynamics = Array.isArray(req.body?.dynamics)
    ? [...new Set(req.body.dynamics.map((value) => clean(value, 60)).filter(Boolean))].slice(0, 12)
    : [];
  const vibes = Array.isArray(req.body?.vibes)
    ? [...new Set(req.body.vibes.map((value) => clean(value, 60)).filter(Boolean))].slice(0, 12)
    : [];
  const worldText = [title, logline, genre, ...dynamics, ...vibes].join(' ');
  const blocked = guardText(worldText, lane) || guardAgeText(worldText);
  if (blocked) {
    alertLine('content guard refused a world create');
    return fail(res, 422, blocked, 'CONTENT_GUARD');
  }
  const world = {
    id: newId(),
    title,
    logline,
    genre,
    lane,
    providerId: provider?.id || null,
    model,
    dynamics,
    vibes,
    designDoc: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await mutate((db) => db.worlds.push(world));
  res.status(201).json({ world, bundle: buildBundle(world.id) });
});

app.post('/api/worlds/import', adultOnly, async (req, res) => {
  const sessionLane = laneOf(req);
  const bundle = req.body?.bundle;
  const newWorld = {
    id: newId(),
    title: 'Imported world',
    logline: '',
    genre: '',
    lane: sessionLane,
    providerId: null,
    model: '',
    dynamics: [],
    vibes: [],
    designDoc: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const lore = [];
  const characters = [];
  const quests = [];
  const objects = [];

  if (bundle && typeof bundle === 'object' && bundle.world) {
    const lane = bundle.world.lane === 'nsfw' ? 'nsfw' : 'sfw';
    if (lane === 'nsfw' && sessionLane !== 'nsfw') {
      return fail(res, 403, 'Switch to the adult lane before you import an adult world.', 'LANE_LOCKED');
    }
    newWorld.title = clean(bundle.world.title, 120) || newWorld.title;
    newWorld.logline = clean(bundle.world.logline, 600);
    newWorld.genre = clean(bundle.world.genre, 80);
    newWorld.lane = lane;
    newWorld.designDoc = typeof bundle.world.designDoc === 'string' ? bundle.world.designDoc.slice(0, 60000) : '';
    const worldBlocked =
      guardText(`${newWorld.title} ${newWorld.logline} ${newWorld.genre}`, lane) ||
      guardAgeText(`${newWorld.title} ${newWorld.logline} ${newWorld.genre}`);
    if (worldBlocked) return fail(res, 422, worldBlocked, 'CONTENT_GUARD');

    for (const entry of (Array.isArray(bundle.lore) ? bundle.lore : []).slice(0, 200)) {
      const title = clean(entry?.title, 120);
      const body = clean(entry?.body, 6000);
      if (!title || !body) continue;
      const blocked = guardText(`${title} ${body}`, lane) || guardAgeText(`${title} ${body}`);
      if (blocked) return fail(res, 422, blocked, 'CONTENT_GUARD');
      lore.push({
        id: newId(),
        worldId: newWorld.id,
        kind: ['lore', 'faction', 'location', 'item', 'event'].includes(entry.kind) ? entry.kind : 'lore',
        title,
        body,
        tags: Array.isArray(entry.tags) ? entry.tags.map((tag) => clean(tag, 40)).filter(Boolean).slice(0, 8) : [],
        createdAt: newWorld.createdAt,
      });
    }
    for (const character of (Array.isArray(bundle.characters) ? bundle.characters : []).slice(0, 120)) {
      const name = clean(character?.name, 80);
      const age = Number(character?.age);
      if (!name || !Number.isInteger(age) || age < 21 || age > 120) continue;
      const blocked = guardText(`${name} ${character.summary || ''}`, lane) || guardAgeText(`${name} ${character.summary || ''}`);
      if (blocked) return fail(res, 422, blocked, 'CONTENT_GUARD');
      characters.push({
        id: newId(),
        worldId: newWorld.id,
        name,
        age,
        role: clean(character.role, 120),
        summary: clean(character.summary, 2000),
        traits: Array.isArray(character.traits)
          ? character.traits.map((tag) => clean(tag, 40)).filter(Boolean).slice(0, 8)
          : [],
        color: /^#[0-9a-f]{6}$/i.test(character.color || '') ? character.color : '#ff8a3d',
        createdAt: newWorld.createdAt,
      });
    }
    for (const quest of (Array.isArray(bundle.quests) ? bundle.quests : []).slice(0, 120)) {
      const title = clean(quest?.title, 160);
      const objective = clean(quest?.objective, 2000);
      if (!title || !objective) continue;
      quests.push({
        id: newId(),
        worldId: newWorld.id,
        title,
        act: clean(quest.act, 40) || 'Act I',
        objective,
        steps: Array.isArray(quest.steps) ? quest.steps.map((step) => clean(step, 300)).filter(Boolean).slice(0, 12) : [],
        reward: clean(quest.reward, 200),
        status: ['idea', 'active', 'done'].includes(quest.status) ? quest.status : 'idea',
        createdAt: newWorld.createdAt,
      });
    }
    for (const object of (Array.isArray(bundle.objects) ? bundle.objects : []).slice(0, 120)) {
      const name = clean(object?.name, 120);
      if (!name) continue;
      const position = Array.isArray(object.position) ? object.position.map(Number) : [0, 0.5, 0];
      objects.push({
        id: newId(),
        worldId: newWorld.id,
        name,
        shape: ['box', 'sphere', 'cylinder', 'torus', 'cone', 'plane'].includes(object.shape) ? object.shape : 'box',
        color: /^#[0-9a-f]{6}$/i.test(object.color || '') ? object.color : '#ff8a3d',
        position: [
          Number.isFinite(position[0]) ? Math.max(-8, Math.min(8, position[0])) : 0,
          Number.isFinite(position[1]) ? Math.max(0, Math.min(6, position[1])) : 0.5,
          Number.isFinite(position[2]) ? Math.max(-8, Math.min(8, position[2])) : 0,
        ],
        rotation: [0, 0, 0],
        scale: Number.isFinite(Number(object.scale)) ? Math.max(0.2, Math.min(3, Number(object.scale))) : 1,
        note: clean(object.note, 300),
        createdAt: newWorld.createdAt,
      });
    }
  } else {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 200000) : '';
    const title = clean(req.body?.title, 120) || 'Imported text';
    if (!text.trim()) return fail(res, 400, 'Send a world JSON bundle or some text to import.', 'EMPTY_IMPORT');
    newWorld.title = title;
    const blocks = text.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean).slice(0, 60);
    for (const block of blocks) {
      const heading = /^#{1,4}\s+(.+)$/m.exec(block);
      const lines = block.split('\n').filter((line) => line.trim());
      const rawTitle = heading ? heading[1] : lines[0];
      const body = block.replace(/^#{1,4}\s+.+$/m, '').trim() || block;
      const entryTitle = (rawTitle || 'Note').replace(/^[-*\d.\s]+/, '').slice(0, 110);
      if (!entryTitle) continue;
      const blocked = guardText(`${entryTitle} ${body}`, sessionLane) || guardAgeText(`${entryTitle} ${body}`);
      if (blocked) return fail(res, 422, blocked, 'CONTENT_GUARD');
      lore.push({
        id: newId(),
        worldId: newWorld.id,
        kind: 'lore',
        title: entryTitle,
        body: body.slice(0, 6000),
        tags: ['imported'],
        createdAt: newWorld.createdAt,
      });
    }
  }

  await mutate((db) => {
    db.worlds.push(newWorld);
    db.lore.push(...lore);
    db.characters.push(...characters);
    db.quests.push(...quests);
    db.objects.push(...objects);
  });
  res.status(201).json({ bundle: buildBundle(newWorld.id) });
});

app.get('/api/worlds/:id', adultOnly, (req, res) => {
  const world = openWorld(req, res);
  if (!world) return;
  res.json({ bundle: buildBundle(world.id) });
});

app.patch('/api/worlds/:id', adultOnly, async (req, res) => {
  const world = openWorld(req, res);
  if (!world) return;
  if (typeof req.body?.title === 'string') world.title = clean(req.body.title, 120) || world.title;
  if (typeof req.body?.logline === 'string') world.logline = clean(req.body.logline, 600);
  if (typeof req.body?.genre === 'string') world.genre = clean(req.body.genre, 80);
  world.updatedAt = new Date().toISOString();
  await mutate(() => {});
  res.json({ world });
});

app.delete('/api/worlds/:id', adultOnly, async (req, res) => {
  const world = openWorld(req, res);
  if (!world) return;
  await mutate((db) => {
    db.worlds = db.worlds.filter((w) => w.id !== world.id);
    for (const key of ['lore', 'characters', 'quests', 'objects']) {
      db[key] = db[key].filter((x) => x.worldId !== world.id);
    }
  });
  res.json({ ok: true });
});

app.get('/api/worlds/:id/export', adultOnly, (req, res) => {
  const world = openWorld(req, res);
  if (!world) return;
  const slug = world.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'world';
  if (req.query.format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}.json"`);
    return res.send(JSON.stringify(buildBundle(world.id), null, 2));
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-design.md"`);
  res.send(buildDesignDoc(world.id) || '');
});

/* ---------- entities ---------- */

function entityRoute(key, make) {
  app.post(`/api/worlds/:worldId/${key}`, adultOnly, async (req, res) => {
    const world = openWorld(req, res);
    if (!world) return;
    const built = make(req.body || {}, world);
    if (built.error) return fail(res, built.status || 400, built.error, built.code);
    const blocked = guardText(JSON.stringify(built.value), laneOf(req)) || guardAgeText(JSON.stringify(built.value));
    if (blocked) {
      alertLine(`adult-lane content guard refused a ${key} write`);
      return fail(res, 422, blocked, 'CONTENT_GUARD');
    }
    await mutate((db) => {
      db[key].push(built.value);
      world.updatedAt = new Date().toISOString();
    });
    res.status(201).json({ item: built.value, bundle: buildBundle(world.id) });
  });

  app.patch(`/api/${key}/:itemId`, adultOnly, async (req, res) => {
    const item = getDb()[key].find((x) => x.id === req.params.itemId);
    if (!item) return fail(res, 404, 'Not found.', 'NOT_FOUND');
    const world = worldById(item.worldId);
    if (!world) return fail(res, 404, 'World not found.', 'NOT_FOUND');
    if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') return fail(res, 403, 'Lane locked.', 'LANE_LOCKED');
    const built = make({ ...item, ...req.body }, world, item);
    if (built.error) return fail(res, built.status || 400, built.error, built.code);
    const blocked = guardText(JSON.stringify(built.value), laneOf(req)) || guardAgeText(JSON.stringify(built.value));
    if (blocked) return fail(res, 422, blocked, 'CONTENT_GUARD');
    Object.assign(item, built.value);
    world.updatedAt = new Date().toISOString();
    await mutate(() => {});
    res.json({ item, bundle: buildBundle(world.id) });
  });

  app.delete(`/api/${key}/:itemId`, adultOnly, async (req, res) => {
    const item = getDb()[key].find((x) => x.id === req.params.itemId);
    if (!item) return fail(res, 404, 'Not found.', 'NOT_FOUND');
    const world = worldById(item.worldId);
    if (world?.lane === 'nsfw' && laneOf(req) !== 'nsfw') return fail(res, 403, 'Lane locked.', 'LANE_LOCKED');
    await mutate((db) => {
      db[key] = db[key].filter((x) => x.id !== item.id);
      if (world) world.updatedAt = new Date().toISOString();
    });
    res.json({ ok: true, bundle: world ? buildBundle(world.id) : null });
  });
}

entityRoute('lore', (input, world, existing) => {
  const title = clean(input.title, 120);
  const body = clean(input.body, 6000);
  if (!title) return { error: 'A lore entry needs a title.' };
  if (!body) return { error: 'A lore entry needs a body.' };
  const kind = ['lore', 'faction', 'location', 'item', 'event'].includes(input.kind) ? input.kind : 'lore';
  if (existing?.media && kind !== 'location') {
    return {
      error: 'Remove the location media set before changing this entry to another kind.',
      status: 409,
      code: 'LOCATION_MEDIA_KIND',
    };
  }
  return {
    value: {
      id: existing?.id || newId(),
      worldId: world.id,
      kind,
      title,
      body,
      tags: Array.isArray(input.tags)
        ? input.tags.map((t) => clean(t, 40)).filter(Boolean).slice(0, 8)
        : existing?.tags || [],
      ...(existing?.media ? { media: existing.media } : {}),
      createdAt: existing?.createdAt || new Date().toISOString(),
    },
  };
});

entityRoute('characters', (input, world, existing) => {
  const name = clean(input.name, 80);
  const age = Number(input.age);
  if (!name) return { error: 'A character needs a name.' };
  if (!Number.isInteger(age) || age < 21 || age > 120) {
    return { error: 'Every character must be 21 or older.', status: 422, code: 'AGE_RULE' };
  }
  return {
    value: {
      id: existing?.id || newId(),
      worldId: world.id,
      name,
      age,
      role: clean(input.role, 120),
      summary: clean(input.summary, 2000),
      traits: Array.isArray(input.traits)
        ? input.traits.map((t) => clean(t, 40)).filter(Boolean).slice(0, 8)
        : existing?.traits || [],
      color: /^#[0-9a-f]{6}$/i.test(input.color || '') ? input.color : existing?.color || '#ff8a3d',
      createdAt: existing?.createdAt || new Date().toISOString(),
    },
  };
});

entityRoute('quests', (input, world, existing) => {
  const title = clean(input.title, 160);
  const objective = clean(input.objective, 2000);
  if (!title) return { error: 'A quest needs a title.' };
  if (!objective) return { error: 'A quest needs an objective.' };
  return {
    value: {
      id: existing?.id || newId(),
      worldId: world.id,
      title,
      act: clean(input.act, 40) || 'Act I',
      objective,
      steps: Array.isArray(input.steps)
        ? input.steps.map((s) => clean(s, 300)).filter(Boolean).slice(0, 12)
        : existing?.steps || [],
      reward: clean(input.reward, 200),
      status: ['idea', 'active', 'done'].includes(input.status) ? input.status : existing?.status || 'idea',
      createdAt: existing?.createdAt || new Date().toISOString(),
    },
  };
});

entityRoute('objects', (input, world, existing) => {
  const name = clean(input.name, 120);
  if (!name) return { error: 'A 3D object needs a name.' };
  const clamp = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const fallbackPosition = existing?.position || [0, 0.5, 0];
  return {
    value: {
      id: existing?.id || newId(),
      worldId: world.id,
      name,
      shape: ['box', 'sphere', 'cylinder', 'torus', 'cone', 'plane'].includes(input.shape)
        ? input.shape
        : existing?.shape || 'box',
      color: /^#[0-9a-f]{6}$/i.test(input.color || '') ? input.color : existing?.color || '#ff8a3d',
      position: [
        clamp(input.x, -8, 8, fallbackPosition[0]),
        clamp(input.y, 0, 6, fallbackPosition[1]),
        clamp(input.z, -8, 8, fallbackPosition[2]),
      ],
      rotation: existing?.rotation || [0, 0, 0],
      scale: clamp(input.scale, 0.2, 3, existing?.scale || 1),
      note: typeof input.note === 'string' ? clean(input.note, 300) : existing?.note || '',
      createdAt: existing?.createdAt || new Date().toISOString(),
    },
  };
});

/* ---------- providers ---------- */

app.get('/api/providers', adultOnly, (req, res) => {
  const db = getDb();
  res.json({
    providers: db.providers.map((p) => publicProvider(p, db.activeProviderId, db.activeAdultProviderId)),
    activeProviderId: db.activeProviderId,
    activeAdultProviderId: db.activeAdultProviderId,
  });
});

app.post('/api/providers', adultOnly, ownerOnly, async (req, res) => {
  const label = clean(req.body?.label, 60);
  const baseUrl = clean(req.body?.baseUrl, 500);
  const model = clean(req.body?.model, 160);
  if (!label) return fail(res, 400, 'Give the provider a name.', 'BAD_PROVIDER');
  if (!baseUrl) return fail(res, 400, 'A base URL is required, for example https://api.openai.com/v1.', 'BAD_PROVIDER');
  let capabilities;
  try {
    capabilities = providerCapabilities(req.body || {});
  } catch (error) {
    return fail(res, error.status, error.message, error.code);
  }
  const provider = {
    id: newId(),
    label,
    baseUrl,
    model,
    kind: req.body?.kind === 'ollama' ? 'ollama' : 'openai',
    apiKey: clean(req.body?.apiKey, 500),
    ...capabilities,
  };
  await mutate((db) => db.providers.push(provider));
  res.status(201).json({
    provider: publicProvider(provider, getDb().activeProviderId, getDb().activeAdultProviderId),
  });
});

app.patch('/api/providers/:id', adultOnly, ownerOnly, async (req, res) => {
  const provider = getDb().providers.find((p) => p.id === req.params.id);
  if (!provider) return fail(res, 404, 'Provider not found.', 'NOT_FOUND');
  const nextProvider = { ...provider };
  for (const key of ['label', 'baseUrl', 'model']) {
    if (typeof req.body?.[key] === 'string') nextProvider[key] = clean(req.body[key], 500);
  }
  if (req.body?.kind === 'ollama' || req.body?.kind === 'openai') nextProvider.kind = req.body.kind;
  if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
    nextProvider.apiKey = req.body.apiKey.trim().slice(0, 500);
  }
  if (req.body?.apiKey === null) nextProvider.apiKey = '';
  try {
    Object.assign(nextProvider, providerCapabilities(req.body || {}, nextProvider));
  } catch (error) {
    return fail(res, error.status, error.message, error.code);
  }
  await mutate((db) => {
    Object.assign(db.providers.find((entry) => entry.id === provider.id), nextProvider);
  });
  const saved = getDb().providers.find((entry) => entry.id === provider.id);
  res.json({ provider: publicProvider(saved, getDb().activeProviderId, getDb().activeAdultProviderId) });
});

app.delete('/api/providers/:id', adultOnly, ownerOnly, async (req, res) => {
  const db = getDb();
  if (!db.providers.some((p) => p.id === req.params.id)) {
    return fail(res, 404, 'Provider not found.', 'NOT_FOUND');
  }
  await mutate(() => {
    db.providers = db.providers.filter((p) => p.id !== req.params.id);
    if (db.activeProviderId === req.params.id) db.activeProviderId = null;
    if (db.activeAdultProviderId === req.params.id) db.activeAdultProviderId = null;
  });
  res.json({ ok: true });
});

app.post('/api/providers/:id/activate', adultOnly, ownerOnly, async (req, res) => {
  const provider = getDb().providers.find((p) => p.id === req.params.id);
  if (!provider) return fail(res, 404, 'Provider not found.', 'NOT_FOUND');
  if (req.body?.lane !== undefined && req.body.lane !== 'sfw' && req.body.lane !== 'nsfw') {
    return fail(res, 400, 'Lane must be SFW or NSFW.', 'invalid_lane');
  }
  if (!provider.baseUrl || !provider.model) {
    return fail(res, 400, 'Set the base URL and model before you activate this provider.', 'INCOMPLETE');
  }
  const lane = req.body?.lane === 'nsfw' ? 'nsfw' : 'sfw';
  try {
    assertProviderLane(provider, lane, 'provider activation');
  } catch (error) {
    if (error instanceof ProviderError) return fail(res, error.status, error.message, error.code);
    throw error;
  }
  await mutate((db) => {
    if (lane === 'nsfw') db.activeAdultProviderId = provider.id;
    else db.activeProviderId = provider.id;
  });
  const db = getDb();
  res.json({ activeProviderId: db.activeProviderId, activeAdultProviderId: db.activeAdultProviderId });
});

app.post('/api/providers/:id/test', adultOnly, ownerOnly, async (req, res) => {
  const provider = getDb().providers.find((p) => p.id === req.params.id);
  if (!provider) return fail(res, 404, 'Provider not found.', 'NOT_FOUND');
  const base = (provider.baseUrl || '').replace(/\/+$/, '');
  if (!base) return fail(res, 400, 'This provider has no base URL yet.', 'INCOMPLETE');
  const explicitLane = req.body?.lane !== undefined;
  const lane = explicitLane ? req.body.lane : laneOf(req);
  if (lane !== 'sfw' && lane !== 'nsfw') {
    return fail(res, 400, 'Lane must be SFW or NSFW.', 'invalid_lane');
  }
  const headers = {};
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  try {
    if (explicitLane) assertProviderLane(provider, lane, 'provider test');
    else assertLocalProvider(provider, lane, 'provider test');
    const response = await fetchWithLane(`${base}/models`, { headers, signal: AbortSignal.timeout(12000) }, lane);
    const raw = await response.text();
    if (!response.ok) {
      return fail(
        res,
        502,
        lane === 'nsfw' ? `The local provider returned HTTP ${response.status}.` : `HTTP ${response.status}: ${raw.replace(/\s+/g, ' ').slice(0, 240)}`,
        'TEST_FAILED',
      );
    }
    let models = [];
    try {
      const data = JSON.parse(raw);
      models = (data.data || data.models || [])
        .map((m) => m.id || m.name || m.model)
        .filter(Boolean)
        .slice(0, 25);
    } catch {
      /* a non-JSON /models answer still means the endpoint exists */
    }
    res.json({ ok: true, models });
  } catch (error) {
    if (error instanceof ProviderError) return fail(res, error.status, error.message, error.code);
    fail(res, 502, lane === 'nsfw' ? 'Could not reach the local provider.' : `Could not reach the endpoint: ${error.message}`, 'TEST_FAILED');
  }
});

/* ---------- chat ---------- */

app.post('/api/chat', adultOnly, async (req, res) => {
  const world = worldById(req.body?.worldId);
  if (!world) return fail(res, 404, 'Open a world first.', 'NOT_FOUND');
  if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') {
    return fail(res, 403, 'Lane locked.', 'LANE_LOCKED');
  }

  const received = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const lastUser = [...received].reverse().find((m) => m?.role === 'user');
  const blocked = guardText(lastUser?.content, laneOf(req)) || guardAgeText(lastUser?.content);
  if (blocked) {
    alertLine('adult-lane content guard refused a chat prompt');
    return fail(res, 422, blocked, 'CONTENT_GUARD');
  }
  const messages = received.filter((m) => !(guardText(m?.content, laneOf(req)) || guardAgeText(m?.content)));

  // Context widget text is sent as a separate untrusted user message.
  const context = normalizeOwnerContext(req.body?.context);
  if (context === null) {
    return fail(res, 400, `Context is too long. Keep it under ${OWNER_CONTEXT_MAX.toLocaleString('en-US')} characters.`, 'CONTEXT_TOO_LONG');
  }
  const blockedContext = guardText(context, laneOf(req)) || guardAgeText(context);
  if (blockedContext) {
    alertLine('content guard refused context from the context widget');
    return fail(res, 422, blockedContext, 'CONTENT_GUARD');
  }

  const db = getDb();
  const lane = laneOf(req);
  let provider;
  if (world.providerId) {
    const configured = db.providers.find((entry) => entry.id === world.providerId);
    if (!configured) {
      return fail(res, 409, 'This world’s selected provider no longer exists. Choose another provider for the world.', 'world_provider_not_found');
    }
    if (!configured.baseUrl) return fail(res, 400, 'This world’s provider needs a base URL.', 'incomplete');
    if (!world.model) return fail(res, 400, 'This world needs a model selection.', 'world_model_required');
    provider = { ...configured, model: world.model };
  } else {
    provider = db.providers.find((p) =>
      p.id === (lane === 'nsfw' ? db.activeAdultProviderId : db.activeProviderId));
  }
  if (!provider) {
    if (lane === 'nsfw') {
      return fail(res, 409, 'No adult local model is connected. Open Settings and activate a provider for adult 21+.', 'NO_ADULT_PROVIDER');
    }
    return fail(res, 409, 'No model is connected. Open Settings and activate a provider.', 'NO_PROVIDER');
  }
  if (!provider.model) {
    return fail(res, 409, `${provider.label} has no model set. Add one in Settings.`, 'NO_MODEL');
  }
  try {
    assertProviderLane(provider, lane, 'chat');
  } catch (error) {
    if (error instanceof ProviderError) return fail(res, error.status, error.message, error.code);
    throw error;
  }

  try {
    const result = await runAgent({
      provider,
      world,
      lane,
      messages,
      owner: adminOf(req),
      context,
    });
    res.json({ ...result, provider: { label: provider.label, model: provider.model } });
    // Soul Memory diary: reflect with the same model after the run. The entry is
    // written in the background, so the chat reply never waits for it. After the
    // reflection, learn lasting facts about the user with the same model.
    void reflectOnRun({
      provider,
      world,
      lane,
      messages,
      reply: result.reply,
      trace: result.trace,
    })
      .then(() => learnFromRun({ provider, world, lane, messages, reply: result.reply }))
      .catch(() => {});
  } catch (error) {
    if (error instanceof ProviderError) return fail(res, error.status, error.message, 'PROVIDER');
    return fail(res, 500, `Agent run failed: ${error.message}`, 'AGENT');
  }
});

/* ---------- agent diary (Soul Memory) ---------- */

app.get('/api/agent/diary', adultOnly, (req, res) => {
  res.json(diaryState(laneOf(req)));
});

app.post('/api/agent/diary/mode', adultOnly, ownerOnly, async (req, res) => {
  try {
    res.json(await setDiaryMode(req.body?.mode, laneOf(req)));
  } catch (error) {
    if (error instanceof DiaryError) return fail(res, error.status, error.message, error.code);
    fail(res, 400, error.message || 'The diary mode did not save.', 'DIARY');
  }
});

/* ---------- soul memory: what she remembers and the Our story page ---------- */

app.get('/api/agent/story', adultOnly, (req, res) => {
  res.json({ ...storyState(laneOf(req)), stock: stockStatus() });
});

app.delete('/api/agent/story/facts/:id', adultOnly, ownerOnly, async (req, res) => {
  try {
    res.json({ ...(await forgetFact(req.params.id, laneOf(req))), stock: stockStatus() });
  } catch (error) {
    if (error instanceof MemoryError) return fail(res, error.status, error.message, error.code);
    fail(res, 400, error.message || 'The fact was not forgotten.', 'MEMORY');
  }
});

/* ---------- stock photo backdrops (safe lane only; hosted stock API) ---------- */

app.get('/api/backdrops', adultOnly, async (req, res) => {
  // Pexels and Unsplash are hosted services. The adult lane never calls them.
  if (laneOf(req) !== 'sfw') {
    return fail(
      res,
      403,
      'Stock photo backdrops are safe-lane only. The adult lane never calls a hosted image service.',
      'LOCAL_ONLY',
    );
  }
  try {
    const result = await searchBackdrops(String(req.query.q || ''), {
      perPage: req.query.perPage,
      orientation: req.query.orientation === 'portrait' || req.query.orientation === 'squarish'
        ? req.query.orientation
        : 'landscape',
    });
    res.json(result);
  } catch (error) {
    if (error instanceof StockImagesError) return fail(res, error.status, error.message, error.code);
    fail(res, 502, 'The stock photo service could not be reached.', 'UPSTREAM');
  }
});

/* ---------- local narration ---------- */

const NARRATION_ENTITY_KINDS = new Set(['lore', 'characters', 'quests']);

function entityNarrationText(kind, item) {
  if (kind === 'lore') return `${item.title || ''}\n\n${item.body || ''}`.trim();
  if (kind === 'characters') return [item.name, item.role, item.summary].filter(Boolean).join('\n\n').trim();
  if (kind === 'quests') {
    return [
      item.title,
      item.objective,
      ...(Array.isArray(item.steps) ? item.steps : []),
      item.reward ? `Reward: ${item.reward}` : '',
    ].filter(Boolean).join('\n\n').trim();
  }
  return '';
}

app.get('/api/narration/voices', adultOnly, async (req, res) => {
  try {
    res.json({ voices: await listNarrationVoices(laneOf(req)) });
  } catch (error) {
    fail(res, error.status || 502, error.message, error.code || 'NARRATION_ERROR');
  }
});

app.post('/api/narration', adultOnly, async (req, res) => {
  const world = worldById(req.body?.worldId);
  if (!world) return fail(res, 404, 'World not found.', 'NOT_FOUND');
  if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') {
    return fail(res, 403, 'This world is in the adult lane. Switch lane to open it.', 'LANE_LOCKED');
  }
  const entityKind = req.body?.entityKind;
  const entityId = req.body?.entityId;
  let text = '';
  if (entityKind !== undefined || entityId !== undefined) {
    if (!NARRATION_ENTITY_KINDS.has(entityKind) || typeof entityId !== 'string' || !entityId) {
      return fail(res, 400, 'Choose a lore, character, or quest entity to narrate.', 'NARRATION_ENTITY');
    }
    const item = getDb()[entityKind].find((entry) => entry.id === entityId && entry.worldId === world.id);
    if (!item) return fail(res, 404, 'Narration entity not found in this world.', 'NOT_FOUND');
    text = entityNarrationText(entityKind, item);
  } else if (typeof req.body?.text === 'string') {
    if (Array.from(req.body.text).length > 12000) {
      return fail(res, 413, 'Narration text is limited to 12,000 characters.', 'NARRATION_TOO_LONG');
    }
    text = req.body.text.trim();
  }
  if (!text) return fail(res, 400, 'Narration text is required.', 'NARRATION_TEXT_REQUIRED');
  if (Array.from(text).length > 12000) {
    return fail(res, 413, 'Narration text is limited to 12,000 characters.', 'NARRATION_TOO_LONG');
  }
  const blocked = guardText(text, laneOf(req)) || guardAgeText(text);
  if (blocked) return fail(res, 422, blocked, 'CONTENT_GUARD');
  try {
    const result = await synthesizeNarration({ text, voiceId: req.body?.voiceId, lane: laneOf(req) });
    res.json({ audioBase64: result.buffer.toString('base64'), mime: result.mime, voiceId: result.voiceId });
  } catch (error) {
    fail(res, error.status || 502, error.message, error.code || 'NARRATION_ERROR');
  }
});

/* ---------- studio node, assets, images ---------- */

function jobWorld(worldId, lane) {
  const bundle = buildBundle(worldId);
  return {
    ...bundle.world,
    objects: bundle.objects,
    characters: bundle.characters,
    accent: lane === 'nsfw' ? '#ff5470' : '#57c5b6',
  };
}

app.get('/api/studio/health', adultOnly, async (req, res) => {
  const node = await studioHealth(laneOf(req));
  let jobs = [];
  if (node.up) {
    try {
      jobs = await listStudioJobs(laneOf(req));
    } catch {
      jobs = [];
    }
  }
  res.json({ node, jobs: jobs.slice(0, 25), settings: studioSettings(), summary: quarantineSummary(laneOf(req)) });
});

app.get('/api/studio/jobs', adultOnly, async (req, res) => {
  try {
    res.json({ jobs: await listStudioJobs(laneOf(req)) });
  } catch (error) {
    fail(res, error.status || 502, error.message, error.code || 'STUDIO_NODE');
  }
});

app.get('/api/studio/jobs/:id', adultOnly, async (req, res) => {
  try {
    res.json({ job: await getStudioJob(req.params.id, laneOf(req)) });
  } catch (error) {
    fail(res, error.status || 502, error.message, error.code || 'STUDIO_NODE');
  }
});

app.post('/api/studio/jobs/:id/release', adultOnly, async (req, res) => {
  try {
    const job = await getStudioJob(req.params.id, laneOf(req));
    if (job.kind !== 'motion_glb') return fail(res, 400, 'Only motion jobs use explicit artifact release.', 'BAD_KIND');
    if (job.status !== 'done') return fail(res, 409, 'Motion outputs remain pending until the job completes.', 'JOB_NOT_DONE');
    const names = Array.isArray(job.artifacts) ? job.artifacts.map((artifact) => artifact.name) : [];
    if (!names.length) return fail(res, 422, 'The motion job has no artifacts to release.', 'OUTPUT_MISSING');
    await releaseStudioJob(req.params.id, laneOf(req));
    res.json({ job: await getStudioJob(req.params.id, laneOf(req)) });
  } catch (error) {
    fail(res, error.status || 502, error.message || 'Motion release failed.', error?.code || 'RELEASE_FAILED');
  }
});

app.post('/api/studio/jobs', adultOnly, async (req, res) => {
  const world = worldById(req.body?.worldId);
  if (!world) return fail(res, 404, 'Open a world first.', 'NOT_FOUND');
  if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') return fail(res, 403, 'Lane locked.', 'LANE_LOCKED');
  const kind = req.body?.kind;
  if (!['scene_glb', 'avatar_glb', 'render_still', 'turntable', 'vrm'].includes(kind)) {
    return fail(res, 400, 'Unknown studio job kind.', 'BAD_KIND');
  }
  try {
    const job = await createStudioJob({
      kind,
      world: jobWorld(world.id, laneOf(req)),
      options: req.body?.options || {},
      ageVerified: true,
      lane: laneOf(req),
    });
    res.status(201).json({ job });
  } catch (error) {
    fail(res, error.status || 502, error.message, error.code || 'STUDIO_NODE');
  }
});

app.get('/api/studio/files/:name', adultOnly, async (req, res) => {
  try {
    const file = await openStudioFile(req.params.name, laneOf(req));
    const ext = req.params.name.split('.').pop()?.toLowerCase();
    const types = {
      glb: 'model/gltf-binary',
      png: 'image/png',
      jpg: 'image/jpeg',
      mp4: 'video/mp4',
      vrm: 'model/gltf-binary',
    };
    res.setHeader('Content-Type', types[ext] || file.contentType);
    if (file.contentLength !== null) res.setHeader('Content-Length', String(file.contentLength));
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    try {
      await pipeline(file.stream, res);
    } catch (error) {
      if (res.headersSent) return res.destroy(error);
      throw error;
    }
  } catch (error) {
    if (!res.headersSent) fail(res, error.status || 502, error.message, error.code || 'STUDIO_NODE');
  }
});

app.get('/api/studio/settings', adultOnly, (req, res) => {
  res.json(studioSettings());
});

app.post('/api/studio/settings', adultOnly, ownerOnly, async (req, res) => {
  try {
    res.json(await saveStudioSettings(req.body || {}));
  } catch (error) {
    fail(res, 400, error.message);
  }
});

app.get('/api/studio/local-models', adultOnly, ownerOnly, async (req, res) => {
  try {
    res.json(await listLocalOllamaModels({ force: req.query.refresh === '1' }));
  } catch (error) {
    fail(res, 502, error.message || 'The local model list failed.', 'LOCAL_MODELS');
  }
});

app.post('/api/studio/local-judge', adultOnly, ownerOnly, async (req, res) => {
  try {
    res.json(await setLocalVisionJudge(req.body?.model));
  } catch (error) {
    if (error instanceof AssetError) return fail(res, error.status, error.message, error.code);
    fail(res, 400, error.message || 'The local vision judge did not save.');
  }
});

app.get('/api/audit/verify', adultOnly, async (req, res) => {
  try {
    res.json(await verifyAuditChain());
  } catch (error) {
    if (error instanceof AssetError) return fail(res, error.status, error.message, error.code);
    fail(res, 500, error.message);
  }
});

app.post('/api/decide', adultOnly, (req, res) => {
  // Closed-question local router: it never returns the task text and never
  // sends anything to a cloud decision model. The session lane is the only
  // lane it can route.
  const task = clean(req.body?.task, 2000);
  const textMinorFlag = Boolean(guardAgeText(task) || guardText(task, 'nsfw'));
  const lane = laneOf(req);
  // Pass-2 image answers come from a stored server-side review record, never
  // from the request body. A caller names an assetId; the stored verdict is
  // the only input.
  let imageVerdict = null;
  const assetId = clean(req.body?.assetId, 80);
  if (assetId) {
    const record = (getDb().assets || []).find((item) => item.id === assetId);
    if (!record || (record.lane !== 'sfw' && record.lane !== 'nsfw') || (record.lane === 'nsfw' && lane !== 'nsfw')) {
      return fail(res, 404, 'Asset not found.', 'NOT_FOUND');
    }
    const stored = record.verdict || {};
    const judge = { ...(stored.mediator?.verdict || {}), ...(stored.primary?.verdict || {}) };
    const apparent = Number(judge.apparent_min_age);
    imageVerdict = {
      safe: stored.status === 'clear' && stored.lane === record.lane,
      apparentMinAge: Number.isFinite(apparent) && apparent > 0 ? apparent : null,
      minorProbability: judge.minors_suspected === true ? 1 : 0,
      explicit: judge.sexual_content === 'explicit',
    };
  }
  const providers = getDb().providers.map(({ id, label, baseUrl, model, execution, allowedLanes }) => ({
    id,
    label,
    baseUrl,
    model,
    execution,
    allowedLanes,
  }));
  res.json(decide({
    lane,
    task: textMinorFlag ? '' : task,
    hasImage: req.body?.hasImage === true || Boolean(assetId),
    textMinorFlag,
    imageVerdict,
    providers,
  }));
});

app.get('/api/assets', adultOnly, (req, res) => {
  res.json({ assets: listAssets(laneOf(req)), summary: quarantineSummary(laneOf(req)) });
});

app.get('/api/assets/:id/file', adultOnly, async (req, res) => {
  try {
    const file = await serveAsset(req.params.id, req.query.download === '1', laneOf(req));
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      `${file.download ? 'attachment' : 'inline'}; filename="${file.name.replace(/[^A-Za-z0-9._-]+/g, '-')}"`,
    );
    res.send(file.buffer);
  } catch (error) {
    if (error instanceof AssetError) return fail(res, error.status, error.message, error.code);
    fail(res, 500, error.message);
  }
});

app.post('/api/convert', adultOnly, async (req, res) => {
  const name = clean(req.body?.name, 200) || 'file';
  const mime = clean(req.body?.mime, 120);
  const title = clean(req.body?.title, 120);
  const provenance = clean(req.body?.provenance, 240);
  const license = clean(req.body?.license, 120);
  const tags = Array.isArray(req.body?.tags)
    ? req.body.tags.map((tag) => clean(tag, 48)).filter(Boolean).slice(0, 32)
    : [];
  const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
  if (!dataBase64) return fail(res, 400, 'Send the file as dataBase64.', 'NO_FILE');
  if (dataBase64.length > 48 * 1024 * 1024) {
    return fail(res, 413, 'That request is too large. The converter accepts up to 48 MiB of base64 data.', 'FILE_TOO_BIG');
  }
  const lane = laneOf(req);
  const mode = req.body?.mode === undefined ? 'card' : req.body.mode;
  if (!['card', 'motion'].includes(mode)) return fail(res, 400, 'Unknown conversion mode.', 'BAD_MODE');
  const chunkFrames = req.body?.chunkFrames === undefined ? 128 : req.body.chunkFrames;
  const device = req.body?.device === undefined ? 'cuda' : req.body.device;
  if (mode === 'motion' && (chunkFrames !== 128 || !['cuda', 'cpu'].includes(device))) {
    return fail(res, 400, 'Motion conversion requires 128-frame chunks and a CUDA or CPU device.', 'BAD_MOTION_OPTIONS');
  }
  try {
    if (mode === 'motion') {
      const job = await convertFile({ name, mime, dataBase64, title, provenance, license, tags, mode, chunkFrames, device, lane });
      if (job.kind !== 'motion_glb' || !job.id) return fail(res, 502, 'The node returned an invalid motion job.', 'JOB_INVALID');
      return res.status(202).json({ job });
    }
    const result = await convertFile({ name, mime, dataBase64, title, provenance, license, tags, lane });
    const outputs = Array.isArray(result.outputs) ? result.outputs : [];
    if (!outputs.length) return fail(res, 422, 'The converter produced no outputs.', 'OUTPUT_MISSING');
    const inputKind = result.input?.kind;
    if (!['text', 'image', 'video', 'glb', 'json'].includes(inputKind)) {
      return fail(res, 422, 'The converter returned an unknown input kind.', 'INPUT_KIND_UNKNOWN');
    }

    if (inputKind === 'image') {
      const asset = await saveUpload({ name, mime, dataBase64, lane });
      if (asset.status !== 'clear') {
        return fail(res, 403, 'That image is held for review, so it was not converted.', 'HELD');
      }
    }

    if (inputKind === 'video') {
      const frame = outputs.find((item) => item.kind === 'image' && /\.png$/i.test(item.name));
      if (!frame) return fail(res, 422, 'No video frame was produced for safety review.', 'FRAME_MISSING');
      const file = await readPendingStudioFile(frame.name, lane);
      const asset = await saveUpload({
        name: frame.name,
        mime: frame.mime || 'image/png',
        dataBase64: file.buffer.toString('base64'),
        lane,
      });
      if (asset.status !== 'clear') {
        return fail(res, 403, 'The video frame is held for review, so the outputs are not released.', 'HELD');
      }
    }

    await releaseStudioFiles(outputs.map((output) => output.name), lane);
    result.outputs = outputs.map((output) => ({ ...output, pending: false }));
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof AssetError) return fail(res, error.status, error.message, error.code);
    const status = error?.status || 502;
    fail(res, status, error.message || 'The converter failed.', error?.code || 'CONVERT_FAILED');
  }
});

app.post('/api/assets/upload', adultOnly, async (req, res) => {
  try {
    const asset = await saveUpload({
      name: req.body?.name,
      mime: req.body?.mime,
      dataBase64: req.body?.dataBase64,
      lane: laneOf(req),
    });
    res.status(201).json({ asset, summary: quarantineSummary(laneOf(req)) });
  } catch (error) {
    if (error instanceof AssetError) return fail(res, error.status, error.message, error.code);
    fail(res, 500, error.message);
  }
});

/**
 * Public image prompts. A user without owner access can only ask for these,
 * and the server always uses this table, never the request body.
 */
const IMAGE_PRESETS = new Map([
  ['solar', { lane: 'sfw', prompt: 'Photoreal full-length studio portrait of a 21+ woman, long gold ponytail, black satin slip dress, warm daylight, 35mm lens, natural skin.' }],
  ['ink', { lane: 'sfw', prompt: 'Photoreal portrait of a 21+ woman with a short black bob, soft studio light, dark backdrop, 50mm lens, natural skin.' }],
  ['cocoa', { lane: 'sfw', prompt: 'Photoreal portrait of a 21+ woman with long brunette waves, black top and pink pencil skirt, daylight studio, 50mm lens.' }],
  ['copper', { lane: 'sfw', prompt: 'Photoreal portrait of a 21+ woman with a copper red bob, green velvet dress, warm lamp light, 50mm lens.' }],
  ['noir', { lane: 'sfw', prompt: 'Photoreal low-key portrait of a 21+ woman in a black turtleneck, one soft key light, dark grey backdrop, 85mm lens.' }],
  ['gala', { lane: 'sfw', prompt: 'Photoreal full-length portrait of a 21+ woman in a white top, black skirt and heels, evening event light, 35mm lens.' }],
  ['daylight', { lane: 'sfw', prompt: 'Photoreal mirror selfie of a 21+ woman in a green cardigan, bright room, window daylight, phone camera look.' }],
  ['ember', { lane: 'nsfw', prompt: 'Photoreal boudoir study of a 21+ woman, nude back, warm ember lamp light, 21+ adult content, 50mm lens.' }],
  ['dusk', { lane: 'nsfw', prompt: 'Photoreal boudoir portrait of a 21+ woman by a window at dusk, soft blue light, 21+ adult content, 50mm lens.' }],
]);

app.post('/api/images/generate', adultOnly, async (req, res) => {
  if (laneOf(req) === 'nsfw') {
    // Adult generation stays local: only a loopback image provider that is
    // explicitly local with the NSFW lane enabled can take the request. Any
    // other configuration is refused before preset or owner checks run.
    const image = studioSettings();
    const localAdultImage = image.imageExecution === 'local'
      && Array.isArray(image.imageAllowedLanes) && image.imageAllowedLanes.includes('nsfw')
      && isLoopbackUrl(image.imageBaseUrl);
    if (!localAdultImage) {
      return fail(
        res,
        403,
        'Adult image generation is local only. Set a local image provider with NSFW enabled in Setup, or use the local Uncensored Local Studio.',
        'LOCAL_ONLY',
      );
    }
  }
  const world = worldById(req.body?.worldId);
  if (!world) return fail(res, 404, 'Open a world first.', 'NOT_FOUND');
  if (world.lane === 'nsfw' && laneOf(req) !== 'nsfw') return fail(res, 403, 'Lane locked.', 'LANE_LOCKED');
  const owner = adminOf(req);
  const preset = IMAGE_PRESETS.get(clean(req.body?.presetId, 80));
  if (!owner && !preset) {
    return fail(res, 403, 'Custom image prompts are admin-only. Pick a preset.', 'ADMIN_ONLY');
  }
  if (preset && preset.lane === 'nsfw' && laneOf(req) !== 'nsfw') {
    return fail(res, 403, 'This preset is in the adult lane. Switch lane to use it.', 'LANE_LOCKED');
  }
  const prompt = (owner ? clean(req.body?.prompt, 2000) : '') || preset?.prompt || '';
  if (!prompt) return fail(res, 400, 'An image prompt is required.', 'PROMPT_REQUIRED');
  const ageBlocked = guardAgeText(prompt);
  if (ageBlocked) return fail(res, 422, ageBlocked, 'AGE_RULE');
  try {
    const asset = await generateImage({
      prompt,
      lane: laneOf(req),
      aspectRatio: clean(req.body?.aspectRatio, 12),
    });
    res.status(201).json({ asset, summary: quarantineSummary(laneOf(req)) });
  } catch (error) {
    if (error instanceof AssetError) return fail(res, error.status, error.message, error.code);
    fail(res, 500, error.message);
  }
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, node: 'her-mes' });
});

app.get('/api/status', (req, res) => {
  const db = getDb();
  const provider = db.providers.find((p) => p.id === db.activeProviderId);
  res.json({
    ok: true,
    worlds: db.worlds.length,
    provider: provider ? { label: provider.label, model: provider.model } : null,
    minAge: MIN_AGE,
  });
});

/* ---------- verified local mannequin assets ---------- */

app.get('/api/studio/mannequin/:lod', adultOnly, (req, res) => {
  const filename = MANNEQUIN_FILES.get(req.params.lod);
  if (!filename) return fail(res, 404, 'Mannequin asset not found.', 'NOT_FOUND');
  const file = req.params.lod === 'lod1' && MANNEQUIN_PREVIEW
    ? MANNEQUIN_PREVIEW
    : path.join(MANNEQUIN_DIR, filename);
  if (!fs.existsSync(file)) return fail(res, 404, 'Mannequin asset not found.', 'NOT_FOUND');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.type('model/gltf-binary');
  res.sendFile(file, (error) => {
    if (error && !res.headersSent) fail(res, 404, 'Mannequin asset not found.', 'NOT_FOUND');
  });
});

/* ---------- editor preview (Blender, Godot, Unity, Unreal Engine, Roblox Studio) ---------- */

registerEditorPreviewRoutes(app, { adultOnly, fail });

/* ---------- Buffy Easy Button (loopback owner only) ---------- */

registerEasyRoutes(app, {
  port: PORT,
  appDir: APP_ROOT,
  herImageDir: HER_IMAGE_DIR,
  pageFile: EASY_PAGE,
  isLocal,
  fail,
  clean,
  disabled: EASY_DISABLED,
});

/* ---------- static app ---------- */

const DIST = path.join(APP_ROOT, 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, { index: false, maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res
      .status(200)
      .type('text/plain')
      .send('Her-Me\'s Studio API is running. Build the app with "npm run build", then restart.');
  });
}

app.use((req, res) => fail(res, 404, 'Not found.', 'NOT_FOUND'));

const listener = app.listen(PORT, HOST, () => {
  console.log(`Her-Me's Studio on http://${HOST}:${PORT}  (data: ${DATA_DIR})`);
  if (OWNER_ALWAYS) console.log('Owner admin mode: every paid feature is unlocked for every verified session.');
  if (!LOOPBACK_ONLY) {
    console.log('LAN mode is on: loopback is not owner access. Set HM_ADMIN=1 or HM_ADMIN_KEY for the owner.');
  }
});
listener.on('error', (error) => {
  console.error(`Her-Me's Studio could not listen on http://${HOST}:${PORT}: ${error.code || error.message}`);
  process.exit(1);
});
