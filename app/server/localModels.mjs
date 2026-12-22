import { isLoopbackUrl } from './localPolicy.mjs';

const CACHE_MS = 60_000;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const CLOUD_TAG = /(^|[:-])cloud(?:$|[-_])/i;
const cache = new Map();

/** Loopback Ollama service used for local models and the adult vision judge. */
export function localOllamaBase() {
  const configured = process.env.HM_LOCAL_OLLAMA_URL || 'http://127.0.0.1:11434';
  return String(configured).trim().replace(/\/+$/, '');
}

/** A model name that is safe to store and carries no Ollama cloud tag. */
export function isLocalModelName(name) {
  return typeof name === 'string' && MODEL_NAME.test(name) && !CLOUD_TAG.test(name);
}

async function jsonFetch(url, init = {}, timeoutMs = 6000) {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  const raw = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON');
  }
}

async function showModel(base, name) {
  try {
    const data = await jsonFetch(`${base}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const capabilities = Array.isArray(data.capabilities) ? data.capabilities : [];
    const details = data.details || {};
    return {
      vision: capabilities.includes('vision'),
      tools: capabilities.includes('tools'),
      family: typeof details.family === 'string' ? details.family : '',
      parameterSize: typeof details.parameter_size === 'string' ? details.parameter_size : '',
    };
  } catch {
    return { vision: false, tools: false, family: '', parameterSize: '' };
  }
}

/**
 * List Ollama models on the loopback service with capability flags from
 * /api/show. Cloud-tagged models (":cloud") and tiny manifest-only entries are
 * counted as skipped and never returned, so a caller cannot pick one as a
 * local vision judge. The result is cached briefly; `force` bypasses the cache.
 */
export async function listLocalOllamaModels({ baseUrl = localOllamaBase(), force = false } = {}) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!isLoopbackUrl(base)) {
    return {
      reachable: false,
      url: base,
      error: 'Local models must come from a loopback Ollama service on this machine.',
      models: [],
    };
  }
  const hit = cache.get(base);
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  let tags;
  try {
    tags = await jsonFetch(`${base}/api/tags`);
  } catch {
    return { reachable: false, url: base, error: `Ollama is not reachable at ${base}.`, models: [] };
  }
  const entries = Array.isArray(tags.models) ? tags.models.slice(0, 80) : [];
  const skipped = { cloud: 0, unusable: 0 };
  const candidates = [];
  for (const entry of entries) {
    const name = typeof entry?.name === 'string' ? entry.name : '';
    if (!name) continue;
    if (CLOUD_TAG.test(name)) {
      skipped.cloud += 1;
      continue;
    }
    const size = Number(entry.size) || 0;
    // A real local weight file is megabytes or more; a failed or manifest-only
    // pull leaves a few hundred bytes and cannot answer a request.
    if (!isLocalModelName(name) || size < 1024 * 1024) {
      skipped.unusable += 1;
      continue;
    }
    candidates.push({ name, size });
  }
  const flagged = [];
  // /api/show reads the model manifest on disk; keep at most 4 in flight so a
  // refresh never floods the Ollama service.
  for (let i = 0; i < candidates.length; i += 4) {
    const batch = candidates.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async ({ name, size }) => {
        const flags = await showModel(base, name);
        return {
          name,
          size,
          family: flags.family,
          parameterSize: flags.parameterSize,
          vision: flags.vision,
          tools: flags.tools,
        };
      }),
    );
    flagged.push(...results);
  }
  const models = flagged
    .filter(Boolean)
    .sort((a, b) => Number(b.vision) - Number(a.vision) || a.name.localeCompare(b.name));
  const data = { reachable: true, url: base, models, skipped };
  cache.set(base, { at: Date.now(), data });
  return data;
}
