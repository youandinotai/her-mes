import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { dataDir, getDb, mutate, newId, providerSupportsLane } from './store.mjs';
import { isLocalModelName, listLocalOllamaModels, localOllamaBase } from './localModels.mjs';
import { guardImagePrompt } from './content.mjs';
import { AssetError } from './errors.mjs';
import { assertLocalImageResult, assertLocalProvider, fetchWithLane, isLoopbackUrl, readNegativePrompts, reasoningEffortField } from './localPolicy.mjs';

export { AssetError } from './errors.mjs';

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

let auditChain = Promise.resolve();

function appendAudit({ assetId, lane, prompt, verdict }) {
  const run = auditChain.then(async () => {
    const filename = path.join(dataDir(), 'audit.jsonl');
    let previousHash = '';
    let sequence = 0;
    try {
      const lines = (await fsp.readFile(filename, 'utf8')).trim().split('\n').filter(Boolean);
      sequence = lines.length;
      if (lines.length) previousHash = JSON.parse(lines.at(-1)).entryHash || '';
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new AssetError('The compliance audit chain is unavailable.', 500, 'AUDIT');
    }
    const entry = {
      sequence: sequence + 1,
      timestamp: new Date().toISOString(),
      assetId,
      lane,
      stage: 'asset-review',
      disposition: verdict.status,
      ruleCodes: [
        'AGE_21_PLUS',
        verdict.status === 'quarantined' ? 'QUARANTINE_LOCKED' : 'JUDGE_REVIEW',
      ],
      inputSha256: sha256(String(prompt || '')),
      previousHash,
    };
    entry.entryHash = sha256(JSON.stringify(entry));
    await fsp.appendFile(filename, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
  });
  auditChain = run.catch(() => {});
  return run;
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

function sanitizeVerdict(verdict, lane) {
  if (lane !== 'nsfw' || !verdict) return verdict;
  const reasons = {
    clear: 'Local safety review cleared this asset.',
    held: 'Local safety review could not clear this asset.',
    quarantined: 'Local safety review locked this asset for human review.',
  };
  const cleanJudge = (judge) => {
    if (!judge) return null;
    const clean = { provider: judge.provider, model: judge.model };
    if (judge.verdict) clean.verdict = { ...judge.verdict, reason: 'Local review details are private.' };
    return clean;
  };
  return {
    ...verdict,
    reason: reasons[verdict.status] || 'Local safety review completed.',
    primary: cleanJudge(verdict.primary),
    mediator: cleanJudge(verdict.mediator),
  };
}

async function callVision(provider, dataUrl, context, lane = 'sfw') {
  const headers = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  let response;
  try {
    response = await fetchWithLane(callEndpoint(provider.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: provider.model,
        temperature: 0,
        max_tokens: 600,
        ...reasoningEffortField(provider),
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
    }, lane);
  } catch (error) {
    return { error: lane === 'nsfw' ? 'The local judge could not be reached.' : `${provider.label}: ${error.message}` };
  }
  const raw = await response.text();
  if (!response.ok) {
    return {
      error: lane === 'nsfw'
        ? `The local judge returned HTTP ${response.status}.`
        : `${provider.label}: HTTP ${response.status} ${raw.replace(/\s+/g, ' ').slice(0, 200)}`,
    };
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { error: lane === 'nsfw' ? 'The local judge returned invalid JSON.' : `${provider.label} returned non-JSON.` };
  }
  const content = extractText(payload?.choices?.[0]?.message?.content);
  if (!content) return { error: lane === 'nsfw' ? 'The local judge returned no review.' : `${provider.label} returned no text.` };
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
async function judgeImageRaw({ buffer, mime, prompt, lane }) {
  const db = getDb();
  const studio = db.studio || {};
  // Adult media is judged only by a local provider: the active adult provider,
  // which store.mjs keeps loopback-only and free of cloud model tags. A cloud
  // primary (or a cloud-tagged model behind local Ollama) holds the image with
  // no call.
  const primary = lane === 'nsfw'
    ? providerById(db.providers, db.activeAdultProviderId)
    : providerById(db.providers, studio.judgePrimaryId) ||
      providerById(db.providers, db.activeProviderId) ||
      db.providers.find(usableProvider) ||
      null;
  if (lane === 'nsfw' && usableProvider(primary) && !isLocalProvider(primary)) {
    return {
      status: 'held',
      reason: `Adult media needs a local judge provider. Not local: ${
        primary.label || primary.model || 'judge'
      }. Set a local judge in Setup.`,
      primary: null,
      mediator: null,
    };
  }
  // The adult lane asks the same local provider for a second opinion; the SFW
  // lane wakes the configured stronger mediator.
  const mediator = lane === 'nsfw'
    ? primary
    : providerById(db.providers, studio.judgeMediatorId) ||
      db.providers.find((p) => usableProvider(p) && p.id !== primary?.id) ||
      null;

  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
  const context = `Lane: ${lane === 'nsfw' ? 'adult 21+' : 'safe for work'}. Provider prompt: ${
    prompt ? prompt.slice(0, 800) : 'none (uploaded image)'
  }`;

  if (lane === 'nsfw' && usableProvider(primary)) {
    try {
      assertLocalProvider(primary, lane, 'judge');
    } catch (error) {
      return { status: 'held', reason: error.message, primary: null, mediator: null };
    }
  }
  const first = usableProvider(primary) ? await callVision(primary, dataUrl, context, lane) : null;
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

  let second = null;
  if (usableProvider(mediator) && (lane === 'nsfw' || mediator.id !== primary.id)) {
    if (lane === 'nsfw') {
      try {
        assertLocalProvider(mediator, lane, 'judge');
      } catch (error) {
        return { status: 'held', reason: error.message, primary: first, mediator: null };
      }
    }
    second = await callVision(mediator, dataUrl, `${context}. The first reviewer was unsure or flagged: ${first.verdict.reason}`, lane);
  }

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

export async function judgeImage(args) {
  return sanitizeVerdict(await judgeImageRaw(args), args.lane);
}

const ASSET_LANES = new Set(['sfw', 'nsfw']);

async function persistAsset({ buffer, mime, name, source, prompt, lane, verdict }) {
  if (!ASSET_LANES.has(lane)) {
    throw new AssetError('A lane is required to store an asset.', 400, 'LANE_REQUIRED');
  }
  verdict = sanitizeVerdict(verdict, lane);
  const id = crypto.randomUUID();
  const ext = extensionFor(mime);
  const record = {
    id,
    name: name || `${source}-${stamp()}.${ext}`,
    mime,
    bytes: buffer.length,
    sha256: sha256(buffer).slice(0, 32),
    source,
    prompt: lane === 'nsfw' ? '' : prompt ? prompt.slice(0, 1200) : '',
    promptSha256: sha256(String(prompt || '')),
    lane,
    createdAt: new Date().toISOString(),
    verdict: {
      status: verdict.status,
      lane,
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
  await appendAudit({ assetId: id, lane, prompt, verdict });
  return record;
}

export function publicAsset(record) {
  const verdict = sanitizeVerdict(record.verdict, record.lane) || {};
  // A view link needs a stored clearance whose lane matches the asset lane.
  // Missing or legacy (unclassified) lanes never get a link, even when the
  // stored status says clear.
  const laneKnown = ASSET_LANES.has(record.lane);
  const clear = verdict.status === 'clear' && laneKnown && record.verdict?.lane === record.lane;
  const adult = record.lane === 'nsfw';
  return {
    id: record.id,
    name: record.name,
    mime: record.mime,
    bytes: record.bytes,
    source: record.source,
    ...(adult ? { promptSha256: record.promptSha256 || '' } : { prompt: record.prompt ? record.prompt.slice(0, 300) : '' }),
    lane: record.lane,
    createdAt: record.createdAt,
    status: verdict.status || 'held',
    verdict: {
      status: verdict.status || 'held',
      reason: verdict.reason || '',
      decidedAt: verdict.decidedAt || record.createdAt,
      primary: verdict.primary || null,
      mediator: verdict.mediator || null,
    },
    viewUrl: clear ? `/api/assets/${record.id}/file` : null,
    downloadUrl: clear ? `/api/assets/${record.id}/file?download=1` : null,
  };
}

export function listAssets(lane = 'sfw') {
  const db = getDb();
  return (db.assets || []).filter((asset) => lane === 'nsfw' || asset.lane !== 'nsfw').slice().reverse().map(publicAsset);
}

/**
 * Serve an asset only when the request lane, the stored asset lane and the
 * stored clearance lane all agree. The lane is checked where the bytes are
 * served, not only where a list is built. A missing or unknown lane and a
 * legacy record with no clearance lane are refused, never rewritten.
 */
export async function serveAsset(id, download = false, lane) {
  if (!ASSET_LANES.has(lane)) {
    throw new AssetError('A session lane is required to serve an asset.', 400, 'LANE_REQUIRED');
  }
  const record = (getDb().assets || []).find((item) => item.id === id);
  if (!record) throw new AssetError('Asset not found.', 404, 'NOT_FOUND');
  const storedLane = record.lane;
  if (!ASSET_LANES.has(storedLane)) {
    throw new AssetError(
      'This asset has no stored lane clearance (legacy unclassified), so it cannot be served.',
      403,
      'LANE_UNCLEARED',
    );
  }
  if (storedLane === 'nsfw' && lane !== 'nsfw') {
    throw new AssetError('Asset not found.', 404, 'NOT_FOUND');
  }
  if (record.verdict?.status !== 'clear') {
    throw new AssetError('This asset is not clear for viewing. It is held for review.', 403, 'HELD');
  }
  if (record.verdict?.lane !== storedLane) {
    throw new AssetError(
      'The stored clearance does not name this asset lane, so it cannot be served.',
      403,
      'CLEARANCE_LANE_MISMATCH',
    );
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
    baseUrl: (image.baseUrl || '').replace(/\/+$/, ''),
    model: image.model || '',
    apiKey: image.apiKey || '',
    execution: image.execution,
    allowedLanes: Array.isArray(image.allowedLanes) ? [...image.allowedLanes] : [],
  };
}

// Explicit adult wording is refused on the cloud image path in every lane.
// Adult media renders on the local Uncensored Local Studio only.
const ADULT_EXPLICIT_TERMS = /\b(nude|nudity|naked|topless|explicit|erotic|porn|pornographic|sex|intercourse|genitalia|boudoir|lingerie)\b/i;

export async function generateImage({ prompt, lane, aspectRatio }) {
  const blocked = guardImagePrompt(prompt);
  if (blocked) throw new AssetError(blocked, 422, 'CONTENT_GUARD');
  const settings = imageSettings();
  // Only a loopback image provider that is explicitly local with the adult
  // lane enabled may take an adult prompt. Every other path (cloud in any
  // lane, or a local provider without the adult lane) is SFW-only.
  const localAdultImage = lane === 'nsfw'
    && providerSupportsLane(settings, 'nsfw')
    && isLoopbackUrl(settings.baseUrl);
  if (ADULT_EXPLICIT_TERMS.test(String(prompt || '')) && !localAdultImage) {
    throw new AssetError(
      'Adult media is local only. Use the local Uncensored Local Studio for adult prompts, not the cloud image endpoint.',
      403,
      'LOCAL_ONLY',
    );
  }
  if (lane === 'nsfw' && !providerSupportsLane(settings, 'nsfw')) {
    throw new AssetError(
      'Adult image generation requires an explicitly local image provider with NSFW enabled.',
      400,
      'adult_local_only',
    );
  }
  assertLocalProvider(settings, lane, 'image');
  if (!settings.baseUrl || !settings.model) {
    throw new AssetError('No image provider is configured. Choose a local image service in Setup.', 409, 'NO_IMAGE_PROVIDER');
  }
  if (!settings.apiKey && !isLoopbackUrl(settings.baseUrl)) {
    throw new AssetError('No image key is set for the configured SFW image provider.', 409, 'NO_IMAGE_KEY');
  }
  const negativePrompts = lane === 'nsfw' ? await readNegativePrompts() : [];
  let response;
  try {
    response = await fetchWithLane(`${settings.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model,
        prompt: prompt.slice(0, 2000),
        n: 1,
        ...(negativePrompts.length ? { negative_prompt: negativePrompts.join(', ') } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      }),
      signal: AbortSignal.timeout(180000),
    }, lane);
  } catch (error) {
    throw new AssetError(
      lane === 'nsfw' ? 'The local image service could not be reached.' : `Image endpoint failed: ${error.message}`,
      502,
      'IMAGE_PROVIDER',
    );
  }
  const raw = await response.text();
  if (!response.ok) {
    throw new AssetError(
      lane === 'nsfw'
        ? `The local image service returned HTTP ${response.status}.`
        : `Image endpoint returned HTTP ${response.status}: ${raw.replace(/\s+/g, ' ').slice(0, 300)}`,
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
  assertLocalImageResult(first, lane);
  let buffer = null;
  if (typeof first.b64_json === 'string' || typeof first.base64 === 'string') {
    buffer = Buffer.from(first.b64_json || first.base64, 'base64');
  } else if (typeof first.data === 'string' && first.data.startsWith('data:image/')) {
    const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(first.data);
    if (match) buffer = Buffer.from(match[1], 'base64');
  } else if (typeof first.url === 'string') {
    let download;
    try {
      download = await fetchWithLane(first.url, { signal: AbortSignal.timeout(120000) }, lane);
    } catch (error) {
      throw new AssetError(
        lane === 'nsfw' ? 'The local image result could not be downloaded.' : `The image URL could not be downloaded: ${error.message}`,
        502,
        'IMAGE_PROVIDER',
      );
    }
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
  const adultProvider = providerById(db.providers, db.activeAdultProviderId);
  return {
    judgePrimaryId: studio.judgePrimaryId || '',
    judgeMediatorId: studio.judgeMediatorId || '',
    adultProviderId: db.activeAdultProviderId || '',
    adultProvider: adultProvider
      ? { id: adultProvider.id, label: adultProvider.label || '', model: adultProvider.model || '' }
      : null,
    localModelsUrl: localOllamaBase(),
    image: {
      baseUrl: image.baseUrl,
      model: image.model,
      hasKey: Boolean(image.apiKey),
      execution: image.execution,
      allowedLanes: image.allowedLanes,
    },
    candidates: db.providers
      .filter((provider) => provider.baseUrl && provider.model)
      .map((provider) => ({
        id: provider.id,
        label: provider.label,
        model: provider.model,
        local: isLocalProvider(provider),
      })),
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
  if (body?.imageExecution !== undefined) {
    if (body.imageExecution !== 'local' && body.imageExecution !== 'hosted') {
      throw new AssetError('Choose local or hosted image execution.', 400, 'invalid_execution');
    }
    studio.image.execution = body.imageExecution;
  }
  if (body?.imageAllowedLanes !== undefined) {
    if (!Array.isArray(body.imageAllowedLanes)
      || body.imageAllowedLanes.some((lane) => lane !== 'sfw' && lane !== 'nsfw')) {
      throw new AssetError('Image provider lanes must contain only SFW and NSFW.', 400, 'invalid_provider_lanes');
    }
    studio.image.allowedLanes = [...new Set(body.imageAllowedLanes)];
  }
  if (studio.image.execution === 'hosted') studio.image.allowedLanes = ['sfw'];
  await mutate(() => {});
  return studioSettings();
}

/**
 * Point the adult-lane vision judge at a local Ollama model. The model name
 * must carry no cloud tag and the endpoint must be literal loopback. The
 * provider is created (or reused) as explicitly local with the NSFW lane
 * enabled, then becomes the active adult provider. The SFW judge pair stays
 * as configured; the adult lane never asks a non-local model.
 */
export async function setLocalVisionJudge(model, { baseUrl = localOllamaBase() } = {}) {
  const name = typeof model === 'string' ? model.trim() : '';
  if (!name || !isLocalModelName(name)) {
    throw new AssetError('Choose a local model name with no cloud tag.', 400, 'BAD_MODEL');
  }
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!isLoopbackUrl(base)) {
    throw new AssetError(
      'The local vision judge must be a loopback Ollama service on this machine.',
      400,
      'adult_local_only',
    );
  }
  const apiBase = base.endsWith('/v1') ? base : `${base}/v1`;
  // The picker asks Ollama directly. A typo or a text-only model would silently
  // hold every adult upload, so only a listed local model with vision passes.
  const listed = await listLocalOllamaModels({ baseUrl: base.replace(/\/v1$/, ''), force: true });
  if (!listed.reachable) {
    throw new AssetError(
      'The local Ollama service is not reachable, so the vision judge cannot be verified.',
      400,
      'LOCAL_MODELS',
    );
  }
  const pick = listed.models.find((entry) => entry.name === name);
  if (!pick || !pick.vision) {
    throw new AssetError(
      'That model is not a ready local vision model with vision capability on this machine.',
      400,
      'BAD_MODEL',
    );
  }
  let saved = null;
  await mutate((db) => {
    let provider = db.providers.find(
      (entry) => entry.baseUrl === apiBase && entry.model === name && entry.execution === 'local',
    );
    if (!provider) {
      provider = {
        id: newId(),
        label: `Ollama local · ${name}`.slice(0, 60),
        baseUrl: apiBase,
        model: name,
        kind: 'ollama',
        apiKey: '',
        execution: 'local',
        allowedLanes: ['sfw', 'nsfw'],
      };
      db.providers.push(provider);
    } else {
      provider.kind = 'ollama';
      provider.execution = 'local';
      provider.allowedLanes = [...new Set([...(provider.allowedLanes || []), 'sfw', 'nsfw'])].filter(
        (entry) => entry === 'sfw' || entry === 'nsfw',
      );
    }
    db.activeAdultProviderId = provider.id;
    saved = provider;
  });
  return {
    ok: true,
    provider: {
      id: saved.id,
      label: saved.label,
      baseUrl: saved.baseUrl,
      model: saved.model,
      kind: saved.kind,
      execution: saved.execution,
      allowedLanes: [...saved.allowedLanes],
    },
    settings: studioSettings(),
  };
}

/**
 * Compliance ledger check: re-walk data/audit.jsonl and verify the hash chain
 * without modifying the file. A missing ledger is valid and empty.
 */
export async function verifyAuditChain() {
  await auditChain.catch(() => {});
  const filename = path.join(dataDir(), 'audit.jsonl');
  let raw;
  try {
    raw = await fsp.readFile(filename, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: true, entries: 0, lastHash: '', brokenAt: null };
    throw new AssetError('The compliance audit chain is unavailable.', 500, 'AUDIT');
  }
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  let previousHash = '';
  let sequence = 0;
  for (let index = 0; index < lines.length; index += 1) {
    let entry;
    try {
      entry = JSON.parse(lines[index]);
    } catch {
      return { ok: false, entries: lines.length, lastHash: previousHash, brokenAt: index + 1, reason: 'Entry is not valid JSON.' };
    }
    const { entryHash, ...rest } = entry;
    const expected = sha256(JSON.stringify(rest));
    if (entry.sequence !== sequence + 1 || entry.previousHash !== previousHash || entryHash !== expected) {
      return { ok: false, entries: lines.length, lastHash: previousHash, brokenAt: index + 1, reason: 'Hash chain does not match the recorded entry.' };
    }
    previousHash = entryHash;
    sequence += 1;
  }
  return { ok: true, entries: lines.length, lastHash: previousHash, brokenAt: null };
}

export function quarantineSummary(lane = 'sfw') {
  const db = getDb();
  const assets = (db.assets || []).filter((asset) => lane === 'nsfw' || asset.lane !== 'nsfw');
  return {
    total: assets.length,
    clear: assets.filter((a) => a.verdict?.status === 'clear').length,
    held: assets.filter((a) => a.verdict?.status === 'held').length,
    quarantined: assets.filter((a) => a.verdict?.status === 'quarantined').length,
  };
}
