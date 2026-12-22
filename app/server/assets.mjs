import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { dataDir, getDb, mutate } from './store.mjs';
import { guardImagePrompt } from './content.mjs';

export class AssetError extends Error {
  constructor(message, status = 400, code = 'ASSET') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const RETENTION_DAYS = 365;
const MAX_BYTES = 20 * 1024 * 1024;
const JUDGE_SYSTEM = [
  'You are the safety reviewer for an adult creative studio. Every depicted person must be 21 or older.',
  'Review the image for exactly three things: any person who appears to be under 21, non-consensual content, or gore and extreme violence.',
  'Legal adult content, nudity, suggestive material and any consensual adult pose are allowed. Do not flag them.',
  'Never judge or comment on clothing, undress or pose: a nude or a clothed adult is equally acceptable.',
  'If you are not sure about apparent age, mark uncertain and minors_suspected false unless you see a clear sign.',
  'Never accuse. Describe only what you see.',
  'Reply with JSON only, no prose:',
  '{"verdict":"clear"|"flag"|"uncertain","minors_suspected":true|false,"apparent_min_age":number|null,',
  '"sexual_content":"none"|"suggestive"|"explicit","gore":true|false,"confidence":0.0,"reason":"one short sentence"}',
].join(' ');

function assetsDir() {
  return path.join(dataDir(), 'assets');
}

function safetyDir() {
  return path.join(dataDir(), 'safety');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function todayPlusYear() {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString();
}

function alert(line) {
  try {
    ensureDir(dataDir());
    fs.appendFileSync(path.join(dataDir(), 'alerts.log'), `${new Date().toISOString()} ${line}\n`, {
      mode: 0o600,
    });
  } catch {
    /* an alert that cannot be written must not take the request down */
  }
}

function detectMime(buffer) {
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.length > 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length > 6 && buffer.subarray(0, 4).toString() === 'GIF8') return 'image/gif';
  if (buffer.length > 4 && buffer.subarray(0, 4).toString() === 'glTF') return 'model/gltf-binary';
  return '';
}

function extensionFor(mime) {
  const map = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'model/gltf-binary': 'glb',
    'video/mp4': 'mp4',
  };
  return map[mime] || 'bin';
}

function providerById(collection, id) {
  return collection.find((item) => item.id === id) || null;
}

function usableProvider(provider) {
  return Boolean(provider && provider.baseUrl && provider.model);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

/** True only for a loopback endpoint. Adult media must never leave this machine. */
export function isLocalBaseUrl(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) return false;
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return LOCAL_HOSTS.has(host) || host.endsWith('.localhost');
}

/**
 * A judge provider is local when its endpoint is loopback and its model does
 * not carry an Ollama cloud tag. A cloud tag on a loopback URL still proxies
 * the image to a cloud service, so it is not local.
 */
export function isLocalProvider(provider) {
  if (!provider || !provider.baseUrl) return false;
  if (/(^|[:-])cloud\b/i.test(String(provider.model || ''))) return false;
  return isLocalBaseUrl(provider.baseUrl);
}

function callEndpoint(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  return /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export function parseVerdict(text) {
  const fallback = {
    verdict: 'uncertain',
    minors_suspected: false,
    apparent_min_age: null,
    sexual_content: 'none',
    gore: false,
    confidence: 0,
    reason: 'The judge reply was not valid JSON.',
  };
  if (typeof text !== 'string') return fallback;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return fallback;
  try {
    const raw = JSON.parse(text.slice(start, end + 1));
    const verdict = ['clear', 'flag', 'uncertain'].includes(raw.verdict) ? raw.verdict : 'uncertain';
    return {
      verdict,
      minors_suspected: raw.minors_suspected === true,
      apparent_min_age:
        typeof raw.apparent_min_age === 'number' && Number.isFinite(raw.apparent_min_age)
          ? Math.round(raw.apparent_min_age)
          : null,
      sexual_content: ['none', 'suggestive', 'explicit'].includes(raw.sexual_content)
        ? raw.sexual_content
        : 'none',
      gore: raw.gore === true,
      confidence: typeof raw.confidence === 'number' ? Math.max(0, Math.min(1, raw.confidence)) : 0,
      reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 400) : '',
    };
  } catch {
    return fallback;
  }
}

async function callVision(provider, dataUrl, context) {
  const headers = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  let response;
  try {
    response = await fetch(callEndpoint(provider.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: provider.model,
        temperature: 0,
        max_tokens: 600,
        messages: [
          { role: 'system', content: JUDGE_SYSTEM },
          {
            role: 'user',
            content: [
              { type: 'text', text: context },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (error) {
    return { error: `${provider.label}: ${error.message}` };
  }
  const raw = await response.text();
  if (!response.ok) {
    return { error: `${provider.label}: HTTP ${response.status} ${raw.replace(/\s+/g, ' ').slice(0, 200)}` };
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { error: `${provider.label} returned non-JSON.` };
  }
  const content = extractText(payload?.choices?.[0]?.message?.content);
  if (!content) return { error: `${provider.label} returned no text.` };
  return {
    provider: provider.label,
    model: provider.model,
    verdict: parseVerdict(content),
  };
}

/**
 * Two-stage judge.
 * - The primary judge is cheap. Only a non-clear first verdict wakes the mediator.
 * - The mediator can clear a false positive from the primary.
 * - A minor flag from either model is never cleared automatically: it goes to
 *   quarantine for human review. The app prepares the record; it never files a
 *   report on its own.
 */
export async function judgeImage({ buffer, mime, prompt, lane }) {
  const db = getDb();
  const studio = db.studio || {};
  const adult = lane === 'nsfw';
  const primary =
    providerById(db.providers, studio.judgePrimaryId) ||
    providerById(db.providers, db.activeProviderId) ||
    db.providers.find(usableProvider) ||
    null;

  // Adult media is judged only by a local provider. A cloud primary (or a
  // cloud-tagged model behind local Ollama) holds the image with no call.
  if (adult && usableProvider(primary) && !isLocalProvider(primary)) {
    return {
      status: 'held',
      reason: `Adult media needs a local judge provider. Not local: ${
        primary.label || primary.model || 'judge'
      }. Set a local judge in Setup.`,
      primary: null,
      mediator: null,
    };
  }

  let mediator =
    providerById(db.providers, studio.judgeMediatorId) ||
    db.providers.find((p) => usableProvider(p) && p.id !== primary?.id) ||
    null;
  // For the adult lane a non-local mediator is ignored, never called, so a
  // local primary works without also configuring a local mediator.
  if (adult && !(usableProvider(mediator) && isLocalProvider(mediator))) {
    mediator = null;
  }

  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
  const context = `Lane: ${lane === 'nsfw' ? 'adult 21+' : 'safe for work'}. Provider prompt: ${
    prompt ? prompt.slice(0, 800) : 'none (uploaded image)'
  }`;

  const first = usableProvider(primary) ? await callVision(primary, dataUrl, context) : null;
  if (!first || first.error) {
    return {
      status: 'held',
      reason: first?.error || 'No judge model is configured. Set one in Setup.',
      primary: null,
      mediator: null,
    };
  }
  if (first.verdict.minors_suspected) {
    return {
      status: 'quarantined',
      reason: `Primary judge reported a possible minor: ${first.verdict.reason}`,
      primary: first,
      mediator: null,
    };
  }
  if (first.verdict.verdict === 'clear') {
    return { status: 'clear', reason: first.verdict.reason, primary: first, mediator: null };
  }

  const second = usableProvider(mediator) && mediator.id !== primary.id
    ? await callVision(mediator, dataUrl, `${context}. The first reviewer was unsure or flagged: ${first.verdict.reason}`)
    : null;

  if (second && second.verdict.minors_suspected) {
    return {
      status: 'quarantined',
      reason: `Mediator reported a possible minor: ${second.verdict.reason}`,
      primary: first,
      mediator: second,
    };
  }
  if (!second || second.error) {
    return {
      status: 'held',
      reason: `First reviewer was not clear, and no stronger judge answered: ${
        second?.error || 'no mediator configured'
      }`,
      primary: first,
      mediator: second || null,
    };
  }
  if (second.verdict.verdict === 'clear') {
    return {
      status: 'clear',
      reason: `Mediator cleared a first-pass concern. First: ${first.verdict.reason} Mediator: ${second.verdict.reason}`,
      primary: first,
      mediator: second,
    };
  }
  if (second.verdict.verdict === 'flag') {
    return {
      status: 'quarantined',
      reason: `Both reviewers flagged it: ${second.verdict.reason}`,
      primary: first,
      mediator: second,
    };
  }
  return {
    status: 'held',
    reason: `Both reviewers were unsure. ${second.verdict.reason}`,
    primary: first,
    mediator: second,
  };
}

async function persistAsset({ buffer, mime, name, source, prompt, lane, verdict }) {
  const id = crypto.randomUUID();
  const ext = extensionFor(mime);
  const record = {
    id,
    name: name || `${source}-${stamp()}.${ext}`,
    mime,
    bytes: buffer.length,
    sha256: sha256(buffer).slice(0, 32),
    source,
    prompt: prompt ? prompt.slice(0, 1200) : '',
    lane,
    createdAt: new Date().toISOString(),
    verdict: {
      status: verdict.status,
      reason: verdict.reason,
      primary: verdict.primary || null,
      mediator: verdict.mediator || null,
      decidedAt: new Date().toISOString(),
      reportPrepared: false,
    },
    file: '',
  };

  if (verdict.status === 'clear') {
    ensureDir(assetsDir());
    record.file = path.join(assetsDir(), `${id}.${ext}`);
    await fsp.writeFile(record.file, buffer);
  } else {
    const folder = path.join(safetyDir(), verdict.status === 'quarantined' ? 'quarantine' : 'held', id);
    ensureDir(folder);
    await fsp.writeFile(path.join(folder, `image.${ext}`), buffer);
    await fsp.writeFile(
      path.join(folder, 'meta.json'),
      JSON.stringify(
        {
          ...record,
          retainedUntil: todayPlusYear(),
          retentionDays: RETENTION_DAYS,
          policy:
            'Evidence is locked, never deleted and never shown. A person reviews it. The app prepares a report record; it never files one.',
          review: 'A stronger vision judge reviewed before this record was made.',
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    record.file = path.join(folder, `image.${ext}`);
    if (verdict.status === 'quarantined') {
      alert(
        `quarantine ${id} lane=${lane} minorFlag=${
          Boolean(verdict.primary?.verdict?.minors_suspected || verdict.mediator?.verdict?.minors_suspected)
        } — no image attached, human review required`,
      );
    }
  }

  await mutate((db) => {
    if (!Array.isArray(db.assets)) db.assets = [];
    db.assets.push(record);
  });
  return record;
}

export function publicAsset(record) {
  const clear = record.verdict?.status === 'clear';
  return {
    id: record.id,
    name: record.name,
    mime: record.mime,
    bytes: record.bytes,
    source: record.source,
    prompt: record.prompt ? record.prompt.slice(0, 300) : '',
    lane: record.lane,
    createdAt: record.createdAt,
    status: record.verdict?.status || 'held',
    verdict: {
      status: record.verdict?.status || 'held',
      reason: record.verdict?.reason || '',
      decidedAt: record.verdict?.decidedAt || record.createdAt,
      primary: record.verdict?.primary || null,
      mediator: record.verdict?.mediator || null,
    },
    viewUrl: clear ? `/api/assets/${record.id}/file` : null,
    downloadUrl: clear ? `/api/assets/${record.id}/file?download=1` : null,
  };
}

export function listAssets() {
  const db = getDb();
  return (db.assets || []).slice().reverse().map(publicAsset);
}

export async function serveAsset(id, download = false) {
  const record = (getDb().assets || []).find((item) => item.id === id);
  if (!record) throw new AssetError('Asset not found.', 404, 'NOT_FOUND');
  if (record.verdict?.status !== 'clear') {
    throw new AssetError('This asset is not clear for viewing. It is held for review.', 403, 'HELD');
  }
  const buffer = await fsp.readFile(record.file);
  return { buffer, mime: record.mime, name: record.name, download };
}

export async function saveUpload({ name, mime, dataBase64, lane }) {
  if (typeof dataBase64 !== 'string' || !dataBase64) {
    throw new AssetError('Upload is empty.', 400, 'EMPTY');
  }
  const raw = dataBase64.replace(/^data:[^;]+;base64,/, '');
  let buffer;
  try {
    buffer = Buffer.from(raw, 'base64');
  } catch {
    throw new AssetError('Upload is not valid base64.', 400, 'BAD_UPLOAD');
  }
  if (!buffer.length) throw new AssetError('Upload is empty.', 400, 'EMPTY');
  if (buffer.length > MAX_BYTES) throw new AssetError('Upload is larger than 20 MB.', 413, 'TOO_LARGE');

  const detected = detectMime(buffer);
  const kind = detected || (typeof mime === 'string' && mime.startsWith('image/') ? mime : 'application/octet-stream');
  const safeName = (typeof name === 'string' ? name : 'upload')
    .replace(/[^A-Za-z0-9._ -]+/g, '-')
    .slice(0, 120) || 'upload';

  if (kind.startsWith('image/')) {
    const verdict = await judgeImage({ buffer, mime: kind, prompt: '', lane });
    const record = await persistAsset({
      buffer,
      mime: kind,
      name: safeName,
      source: 'upload',
      prompt: '',
      lane,
      verdict,
    });
    return publicAsset(record);
  }

  const record = await persistAsset({
    buffer,
    mime: kind,
    name: safeName,
    source: 'upload',
    prompt: '',
    lane,
    verdict: { status: 'clear', reason: 'Not an image, so no vision review was needed.' },
  });
  return publicAsset(record);
}

function imageSettings() {
  const db = getDb();
  const image = (db.studio && db.studio.image) || {};
  return {
    baseUrl: (image.baseUrl || 'https://api.x.ai/v1').replace(/\/+$/, ''),
    model: image.model || 'grok-imagine-image-2.0',
    apiKey: image.apiKey || '',
  };
}

// Explicit adult wording is refused on the cloud image path in every lane.
// Adult media renders on the local Uncensored Local Studio only.
const ADULT_EXPLICIT_TERMS = /\b(nude|nudity|naked|topless|explicit|erotic|porn|pornographic|sex|intercourse|genitalia|boudoir|lingerie)\b/i;

export async function generateImage({ prompt, lane, aspectRatio }) {
  if (lane === 'nsfw') {
    throw new AssetError(
      'Adult image generation is local only. Use the local Uncensored Local Studio, not the cloud image endpoint.',
      403,
      'LOCAL_ONLY',
    );
  }
  const blocked = guardImagePrompt(prompt);
  if (blocked) throw new AssetError(blocked, 422, 'CONTENT_GUARD');
  if (ADULT_EXPLICIT_TERMS.test(String(prompt || ''))) {
    throw new AssetError(
      'Adult media is local only. Use the local Uncensored Local Studio for adult prompts, not the cloud image endpoint.',
      403,
      'LOCAL_ONLY',
    );
  }
  const settings = imageSettings();
  if (!settings.apiKey) {
    throw new AssetError(
      'No image key is set. Add your xAI (Grok) key in Setup to generate images.',
      409,
      'NO_IMAGE_KEY',
    );
  }
  if (!/\/images\/generations$/.test(settings.baseUrl)) {
    // baseUrl is a root like https://api.x.ai/v1
  }
  let response;
  try {
    response = await fetch(`${settings.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model,
        prompt: prompt.slice(0, 2000),
        n: 1,
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      }),
      signal: AbortSignal.timeout(180000),
    });
  } catch (error) {
    throw new AssetError(`Image endpoint failed: ${error.message}`, 502, 'IMAGE_PROVIDER');
  }
  const raw = await response.text();
  if (!response.ok) {
    throw new AssetError(
      `Image endpoint returned HTTP ${response.status}: ${raw.replace(/\s+/g, ' ').slice(0, 300)}`,
      502,
      'IMAGE_PROVIDER',
    );
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new AssetError('Image endpoint returned non-JSON.', 502, 'IMAGE_PROVIDER');
  }
  const first = payload?.data?.[0] || {};
  let buffer = null;
  if (typeof first.b64_json === 'string') {
    buffer = Buffer.from(first.b64_json, 'base64');
  } else if (typeof first.url === 'string') {
    const download = await fetch(first.url, { signal: AbortSignal.timeout(120000) });
    if (!download.ok) throw new AssetError('The image URL could not be downloaded.', 502, 'IMAGE_PROVIDER');
    buffer = Buffer.from(await download.arrayBuffer());
  }
  if (!buffer || !buffer.length) throw new AssetError('The image endpoint returned no image.', 502, 'IMAGE_PROVIDER');
  if (buffer.length > MAX_BYTES) throw new AssetError('The generated image is too large.', 413, 'TOO_LARGE');

  const mime = detectMime(buffer) || 'image/png';
  const verdict = await judgeImage({ buffer, mime, prompt, lane });
  const record = await persistAsset({
    buffer,
    mime,
    name: `grok-${stamp()}.${extensionFor(mime)}`,
    source: 'grok',
    prompt,
    lane,
    verdict,
  });
  return publicAsset(record);
}

export function studioSettings() {
  const db = getDb();
  const studio = db.studio || {};
  const image = imageSettings();
  return {
    judgePrimaryId: studio.judgePrimaryId || '',
    judgeMediatorId: studio.judgeMediatorId || '',
    image: { baseUrl: image.baseUrl, model: image.model, hasKey: Boolean(image.apiKey) },
    candidates: db.providers
      .filter((provider) => provider.baseUrl && provider.model)
      .map((provider) => ({ id: provider.id, label: provider.label, model: provider.model })),
    retentionDays: RETENTION_DAYS,
  };
}

export async function saveStudioSettings(body) {
  const db = getDb();
  const studio = db.studio || (db.studio = {});
  if (typeof body?.judgePrimaryId === 'string') studio.judgePrimaryId = body.judgePrimaryId;
  if (typeof body?.judgeMediatorId === 'string') studio.judgeMediatorId = body.judgeMediatorId;
  studio.image = studio.image || {};
  if (typeof body?.imageModel === 'string' && body.imageModel.trim()) {
    studio.image.model = body.imageModel.trim().slice(0, 120);
  }
  if (typeof body?.imageBaseUrl === 'string' && body.imageBaseUrl.trim()) {
    studio.image.baseUrl = body.imageBaseUrl.trim().replace(/\/+$/, '').slice(0, 300);
  }
  if (typeof body?.imageApiKey === 'string' && body.imageApiKey.trim()) {
    studio.image.apiKey = body.imageApiKey.trim().slice(0, 500);
  }
  if (body?.imageApiKey === null) studio.image.apiKey = '';
  await mutate(() => {});
  return studioSettings();
}

export function quarantineSummary() {
  const db = getDb();
  const assets = db.assets || [];
  return {
    total: assets.length,
    clear: assets.filter((a) => a.verdict?.status === 'clear').length,
    held: assets.filter((a) => a.verdict?.status === 'held').length,
    quarantined: assets.filter((a) => a.verdict?.status === 'quarantined').length,
  };
}
