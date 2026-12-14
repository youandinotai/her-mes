import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const NODE_ROOT = process.env.STUDIO_NODE_DIR || path.resolve(APP_ROOT, '..', 'studio_node');
const BASE = (process.env.STUDIO_NODE_URL || 'http://127.0.0.1:4310').replace(/\/+$/, '');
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

async function call(pathname, { method = 'GET', body, timeout = 20000 } = {}) {
  const token = readToken();
  const headers = { 'x-studio-token': token };
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${BASE}${pathname}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new StudioError(
      `Studio node is not reachable at ${BASE}. Start it with "python studio_node/server.py". (${error.message})`,
      502,
      'NODE_DOWN',
    );
  }
  const raw = await response.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { error: raw.slice(0, 300) };
  }
  if (!response.ok) {
    throw new StudioError(data.error || `Studio node returned HTTP ${response.status}.`, response.status, 'NODE_ERROR');
  }
  return data;
}

export async function studioHealth() {
  try {
    const data = await call('/health', { timeout: 4000 });
    return { up: true, url: BASE, ...data };
  } catch (error) {
    return { up: false, url: BASE, error: error.message };
  }
}

export async function createStudioJob({ kind, world, options = {}, ageVerified = false }) {
  if (!ALLOWED.has(kind)) throw new StudioError('Unknown studio job.', 400, 'BAD_KIND');
  const data = await call('/jobs', {
    method: 'POST',
    body: { kind, world, options, ageVerified },
    timeout: 20000,
  });
  return data.job;
}

export async function convertFile({ name, mime, dataBase64, title }) {
  return call('/convert', {
    method: 'POST',
    body: {
      name,
      mime,
      dataBase64,
      options: title ? { title } : {},
    },
    timeout: 300000,
  });
}

export async function listStudioJobs() {
  const data = await call('/jobs', { timeout: 8000 });
  return data.jobs || [];
}

export async function getStudioJob(id) {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new StudioError('Bad job id.', 400, 'BAD_ID');
  const data = await call(`/jobs/${id}`, { timeout: 8000 });
  return data.job;
}

export async function readStudioFile(name) {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new StudioError('Bad file name.', 400, 'BAD_FILE');
  const token = readToken();
  let response;
  try {
    response = await fetch(`${BASE}/files/${encodeURIComponent(name)}`, {
      headers: { 'x-studio-token': token },
      signal: AbortSignal.timeout(120000),
    });
  } catch (error) {
    throw new StudioError(`Studio node file fetch failed: ${error.message}`, 502, 'NODE_DOWN');
  }
  if (!response.ok) throw new StudioError('That artifact was not found on the studio node.', 404, 'NOT_FOUND');
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, name };
}

export function studioBaseUrl() {
  return BASE;
}
