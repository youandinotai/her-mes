import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchWithLane, isLoopbackUrl } from './localPolicy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const NODE_ROOT = process.env.STUDIO_NODE_DIR || path.resolve(APP_ROOT, '..', 'studio_node');
const BASE = (process.env.STUDIO_NODE_URL || 'http://127.0.0.1:4311').replace(/\/+$/, '');
const ALLOWED = new Set(['scene_glb', 'avatar_glb', 'render_still', 'turntable', 'vrm']);

export class StudioError extends Error {
  constructor(message, status = 502, code = 'STUDIO_NODE') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readToken() {
  if (process.env.STUDIO_TOKEN) return process.env.STUDIO_TOKEN.trim();
  try {
    return fs.readFileSync(path.join(NODE_ROOT, '.token'), 'utf8').trim();
  } catch {
    return '';
  }
}

function assertLocalStudioNode(lane) {
  if (lane === 'nsfw' && !isLoopbackUrl(BASE)) {
    throw new StudioError('Adult studio work requires a loopback studio node on this machine.', 400, 'adult_local_only');
  }
}

async function call(pathname, { method = 'GET', body, timeout = 20000, lane = 'sfw' } = {}) {
  assertLocalStudioNode(lane);
  const token = readToken();
  const headers = { 'x-studio-token': token, 'x-studio-lane': lane === 'nsfw' ? 'nsfw' : 'sfw' };
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetchWithLane(`${BASE}${pathname}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    }, lane);
  } catch (error) {
    throw new StudioError(
      lane === 'nsfw'
        ? 'The local studio node could not be reached.'
        : `Studio node is not reachable at ${BASE}. Start it with "python studio_node/server.py". (${error.message})`,
      502,
      'NODE_DOWN',
    );
  }
  const raw = await response.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { error: lane === 'nsfw' ? 'The local studio node returned invalid JSON.' : raw.slice(0, 300) };
  }
  if (!response.ok) {
    throw new StudioError(
      lane === 'nsfw' ? `The local studio node returned HTTP ${response.status}.` : data.error || `Studio node returned HTTP ${response.status}.`,
      response.status,
      'NODE_ERROR',
    );
  }
  return data;
}

export async function studioHealth(lane) {
  try {
    const data = await call('/health', { timeout: 4000, lane });
    return { up: true, url: BASE, ...data };
  } catch (error) {
    if (lane === 'nsfw' && !isLoopbackUrl(BASE)) {
      return { up: false, error: error.message };
    }
    return lane === 'nsfw' ? { up: false, error: error.message } : { up: false, url: BASE, error: error.message };
  }
}

export async function createStudioJob({ kind, world, options = {}, ageVerified = false, lane }) {
  if (!ALLOWED.has(kind)) throw new StudioError('Unknown studio job.', 400, 'BAD_KIND');
  const data = await call('/jobs', {
    method: 'POST',
    body: { kind, world, options, ageVerified },
    timeout: 20000,
    lane,
  });
  return data.job;
}

export async function convertFile({ name, mime, dataBase64, title, provenance, license, tags, lane }) {
  const options = {};
  if (title) options.title = title;
  if (provenance) options.provenance = provenance;
  if (license) options.license = license;
  if (Array.isArray(tags) && tags.length) options.tags = tags;
  return call('/convert', {
    method: 'POST',
    body: {
      name,
      mime,
      dataBase64,
      lane: lane === 'nsfw' ? 'nsfw' : 'sfw',
      options,
    },
    timeout: 300000,
    lane,
  });
}

export async function listStudioJobs(lane) {
  const data = await call('/jobs', { timeout: 8000, lane });
  return data.jobs || [];
}

export async function getStudioJob(id, lane) {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new StudioError('Bad job id.', 400, 'BAD_ID');
  const data = await call(`/jobs/${id}`, { timeout: 8000, lane });
  return data.job;
}

async function readStudioArtifact(name, lane, pending) {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new StudioError('Bad file name.', 400, 'BAD_FILE');
  assertLocalStudioNode(lane);
  const token = readToken();
  let response;
  try {
    response = await fetchWithLane(`${BASE}/${pending ? 'pending' : 'files'}/${encodeURIComponent(name)}`, {
      headers: { 'x-studio-token': token, 'x-studio-lane': lane === 'nsfw' ? 'nsfw' : 'sfw' },
      signal: AbortSignal.timeout(120000),
    }, lane);
  } catch (error) {
    throw new StudioError(
      lane === 'nsfw' ? 'The local studio artifact could not be read.' : `Studio node file fetch failed: ${error.message}`,
      502,
      'NODE_DOWN',
    );
  }
  if (!response.ok) throw new StudioError('That artifact was not found on the studio node.', 404, 'NOT_FOUND');
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, name };
}

export async function readStudioFile(name, lane = 'sfw') {
  return readStudioArtifact(name, lane, false);
}

export async function readPendingStudioFile(name, lane = 'sfw') {
  return readStudioArtifact(name, lane, true);
}

export async function releaseStudioFiles(names, lane = 'sfw') {
  if (!Array.isArray(names) || !names.length || names.some((name) => !/^[A-Za-z0-9._-]+$/.test(name))) {
    throw new StudioError('Bad artifact release list.', 400, 'BAD_FILE');
  }
  return call('/release', { method: 'POST', body: { names, lane: lane === 'nsfw' ? 'nsfw' : 'sfw' }, timeout: 30000, lane });
}

export function studioBaseUrl() {
  return BASE;
}
