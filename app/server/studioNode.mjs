import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { fetchWithLane, isLoopbackUrl } from './localPolicy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const NODE_ROOT = process.env.STUDIO_NODE_DIR || path.resolve(APP_ROOT, '..', 'studio_node');
const BASE = (process.env.STUDIO_NODE_URL || 'http://127.0.0.1:4311').replace(/\/+$/, '');
const ALLOWED = new Set(['scene_glb', 'avatar_glb', 'render_still', 'turntable', 'vrm']);
const NARRATION_VOICES = new Set(['af_heart', 'af_bella']);
const MAX_NARRATION_LENGTH = 12000;
export const MAX_NARRATION_WAV_BYTES = 64 * 1024 * 1024;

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

function assertMotionStudioNode() {
  let url;
  try { url = new URL(BASE); } catch { /* handled below */ }
  if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw new StudioError('Motion conversion requires the literal 127.0.0.1 studio node on this machine.', 400, 'motion_local_only');
  }
}

async function call(pathname, { method = 'GET', body, timeout = 20000, lane = 'sfw', redirect } = {}) {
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
      ...(redirect ? { redirect } : {}),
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

export async function convertFile({ name, mime, dataBase64, title, provenance, license, tags, mode = 'card', chunkFrames, device, lane }) {
  const options = {};
  if (title) options.title = title;
  if (provenance) options.provenance = provenance;
  if (license) options.license = license;
  if (Array.isArray(tags) && tags.length) options.tags = tags;
  if (mode === 'motion') {
    assertMotionStudioNode();
    options.mode = 'motion';
    options.chunkFrames = chunkFrames;
    options.device = device;
  }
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
    ...(mode === 'motion' ? { redirect: 'error' } : {}),
  });
}

export async function listStudioJobs(lane) {
  const data = await call('/jobs', { timeout: 8000, lane });
  return Array.isArray(data) ? data : data.jobs || [];
}

export async function getStudioJob(id, lane) {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new StudioError('Bad job id.', 400, 'BAD_ID');
  const data = await call(`/jobs/${id}`, { timeout: 8000, lane });
  return data.job || data;
}

const MAX_BUFFERED_ARTIFACT_BYTES = 16 * 1024 * 1024;

async function openStudioArtifact(name, lane, pending) {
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
  if (!response.ok || !response.body) {
    try { await response.body?.cancel(); } catch { /* already closed */ }
    throw new StudioError('That artifact was not found on the studio node.', 404, 'NOT_FOUND');
  }
  const declared = Number(response.headers.get('content-length'));
  return {
    stream: Readable.fromWeb(response.body),
    name,
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    contentLength: Number.isSafeInteger(declared) && declared >= 0 ? declared : null,
  };
}

async function readStudioArtifact(name, lane, pending) {
  const artifact = await openStudioArtifact(name, lane, pending);
  if (artifact.contentLength > MAX_BUFFERED_ARTIFACT_BYTES) {
    artifact.stream.destroy();
    throw new StudioError('The buffered artifact exceeds its 16 MiB limit.', 413, 'ARTIFACT_TOO_LARGE');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of artifact.stream) {
    size += chunk.length;
    if (size > MAX_BUFFERED_ARTIFACT_BYTES) {
      artifact.stream.destroy();
      throw new StudioError('The buffered artifact exceeds its 16 MiB limit.', 413, 'ARTIFACT_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  return { buffer: Buffer.concat(chunks, size), name };
}

export async function openStudioFile(name, lane = 'sfw') {
  return openStudioArtifact(name, lane, false);
}

export async function readStudioFile(name, lane = 'sfw') {
  return readStudioArtifact(name, lane, false);
}

export async function readPendingStudioFile(name, lane = 'sfw') {
  return readStudioArtifact(name, lane, true);
}

export async function releaseStudioJob(id, lane = 'sfw') {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new StudioError('Bad job id.', 400, 'BAD_ID');
  return call(`/jobs/${id}/release`, { method: 'POST', body: {}, timeout: 30000, lane });
}

export async function releaseStudioFiles(names, lane = 'sfw') {
  if (!Array.isArray(names) || !names.length || names.some((name) => !/^[A-Za-z0-9._-]+$/.test(name))) {
    throw new StudioError('Bad artifact release list.', 400, 'BAD_FILE');
  }
  return call('/release', { method: 'POST', body: { names, lane: lane === 'nsfw' ? 'nsfw' : 'sfw' }, timeout: 30000, lane });
}

function assertLocalNarrationNode(lane) {
  assertLocalStudioNode(lane);
  if (!isLoopbackUrl(BASE)) {
    throw new StudioError('Local narration requires a loopback studio node on this machine.', 400, 'narration_local_only');
  }
}

export async function listNarrationVoices(lane = 'sfw') {
  assertLocalNarrationNode(lane);
  const data = await call('/tts/voices', { timeout: 8000, lane, redirect: 'error' });
  return Array.isArray(data.voices) ? data.voices : [];
}

export async function synthesizeNarration({ text, voiceId, lane = 'sfw' }) {
  assertLocalNarrationNode(lane);
  if (typeof text !== 'string' || !text.trim()) {
    throw new StudioError('Narration text is required.', 400, 'NARRATION_TEXT_REQUIRED');
  }
  if (Array.from(text).length > MAX_NARRATION_LENGTH) {
    throw new StudioError('Narration text is limited to 12,000 characters.', 413, 'NARRATION_TOO_LONG');
  }
  if (!NARRATION_VOICES.has(voiceId)) {
    throw new StudioError('Unknown narration voice.', 400, 'NARRATION_VOICE_UNKNOWN');
  }
  let response;
  try {
    response = await fetchWithLane(`${BASE}/tts`, {
      method: 'POST',
      headers: {
        'x-studio-token': readToken(),
        'x-studio-lane': lane === 'nsfw' ? 'nsfw' : 'sfw',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: text.trim(), voiceId }),
      signal: AbortSignal.timeout(600000),
      redirect: 'error',
    }, lane);
  } catch (error) {
    throw new StudioError(
      lane === 'nsfw' ? 'The local narration node could not be reached.' : `Local narration is not reachable at ${BASE}. (${error.message})`,
      502,
      'NODE_DOWN',
    );
  }
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_NARRATION_WAV_BYTES) {
    try { await response.body?.cancel(); } catch { /* the size error remains authoritative */ }
    throw new StudioError('Local narration WAV audio is limited to 64 MiB.', 413, 'NARRATION_TOO_LARGE');
  }
  let buffer;
  let reader;
  try {
    reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > MAX_NARRATION_WAV_BYTES) {
        try { await reader.cancel(); } catch { /* the size error remains authoritative */ }
        throw new StudioError('Local narration WAV audio is limited to 64 MiB.', 413, 'NARRATION_TOO_LARGE');
      }
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
    buffer = Buffer.concat(chunks, total);
  } catch (error) {
    if (error instanceof StudioError) throw error;
    try { await reader?.cancel(); } catch { /* preserve the generic response error */ }
    throw new StudioError('The local narration response could not be read.', 502, 'NODE_DOWN');
  } finally {
    try { reader?.releaseLock(); } catch { /* no further reads remain */ }
  }
  if (!response.ok) {
    let message = `Local narration returned HTTP ${response.status}.`;
    if (lane !== 'nsfw') {
      try { message = JSON.parse(buffer.toString('utf8')).error || message; } catch { /* binary or invalid error body */ }
    }
    throw new StudioError(message, response.status, 'NARRATION_ERROR');
  }
  if (buffer.length < 44 || buffer.subarray(0, 4).toString() !== 'RIFF' || buffer.subarray(8, 12).toString() !== 'WAVE') {
    throw new StudioError('The local narration node returned invalid WAV audio.', 502, 'NARRATION_INVALID_WAV');
  }
  return { buffer, mime: 'audio/wav', voiceId };
}

export function studioBaseUrl() {
  return BASE;
}
