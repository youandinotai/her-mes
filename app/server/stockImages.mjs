/**
 * Safe-lane stock photo backdrops.
 *
 * Searches Pexels (PEXELS_API_KEY) or, as a fallback, Unsplash
 * (UNSPLASH_ACCESS_KEY) for background photos. The keys stay on this server:
 * no return value or error message ever contains a key. The safe lane is the
 * only caller; adult-lane requests are refused by the route, not here.
 *
 * Results are cached in memory for 60 minutes (at most 100 entries). A failed
 * request is never cached, and a Pexels failure never silently falls back to
 * Unsplash.
 */

export const STOCK_PROVIDERS = ['pexels', 'unsplash'];

const PEXELS_URL = 'https://api.pexels.com/v1/search';
const UNSPLASH_URL = 'https://api.unsplash.com/search/photos';
const ORIENTATIONS = new Set(['landscape', 'portrait', 'squarish']);
const DEFAULT_ACCENT = '#3a2340';
const MAX_QUERY = 80;
const MAX_PER_PAGE = 12;
const DEFAULT_PER_PAGE = 6;
const TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX = 100;

export class StockImagesError extends Error {
  constructor(message, status = 502, code = 'UPSTREAM') {
    super(message);
    this.name = 'StockImagesError';
    this.status = status;
    this.code = code;
  }
}

const cache = new Map();

function envKey(env, name) {
  const raw = env && typeof env[name] === 'string' ? env[name].trim() : '';
  return raw;
}

function unsplashKey(env) {
  return envKey(env, 'UNSPLASH_ACCESS_KEY') || envKey(env, 'UNSPLASH_API_KEY');
}

/** Which stock providers have a server key. Never returns the key values. */
export function stockStatus(env = process.env) {
  return {
    pexels: Boolean(envKey(env, 'PEXELS_API_KEY')),
    unsplash: Boolean(unsplashKey(env)),
  };
}

export function clearBackdropCache() {
  cache.clear();
}

function cleanQuery(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY)
    .trim();
}

function clampPerPage(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_PER_PAGE;
  return Math.min(MAX_PER_PAGE, Math.max(1, Math.trunc(number)));
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function httpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function hexColor(value, fallback = DEFAULT_ACCENT) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

function dimension(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
}

function mapPexelsPhoto(photo) {
  const src = photo && typeof photo.src === 'object' && photo.src ? photo.src : {};
  const imageUrl = httpUrl(src.large2x) || httpUrl(src.large) || httpUrl(src.original);
  if (!photo || photo.id === undefined || photo.id === null || !imageUrl) return null;
  const photographer = text(photo.photographer, 80);
  return {
    id: `pexels-${String(photo.id)}`,
    provider: 'pexels',
    alt: text(photo.alt, 200) || photographer || 'Stock photo backdrop',
    width: dimension(photo.width),
    height: dimension(photo.height),
    thumbUrl: httpUrl(src.medium) || httpUrl(src.large) || imageUrl,
    imageUrl,
    photographer,
    photographerUrl: httpUrl(photo.photographer_url),
    pageUrl: httpUrl(photo.url),
    accent: hexColor(photo.avg_color),
  };
}

function mapUnsplashPhoto(photo) {
  const urls = photo && typeof photo.urls === 'object' && photo.urls ? photo.urls : {};
  const imageUrl = httpUrl(urls.regular) || httpUrl(urls.full) || httpUrl(urls.small);
  if (!photo || photo.id === undefined || photo.id === null || !imageUrl) return null;
  const user = photo.user && typeof photo.user === 'object' ? photo.user : {};
  const photographer = text(user.name, 80);
  return {
    id: `unsplash-${String(photo.id)}`,
    provider: 'unsplash',
    alt: text(photo.alt_description, 200) || text(photo.description, 200) || photographer || 'Stock photo backdrop',
    width: dimension(photo.width),
    height: dimension(photo.height),
    thumbUrl: httpUrl(urls.small) || imageUrl,
    imageUrl,
    photographer,
    photographerUrl: httpUrl(user.links?.html),
    pageUrl: httpUrl(photo.links?.html),
    accent: hexColor(photo.color),
  };
}

async function requestJson(url, options, fetchImpl, label) {
  let response;
  try {
    response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new StockImagesError(`${label} could not be reached. Try again in a moment.`, 502, 'UPSTREAM');
  }
  if (!response || !response.ok) {
    const status = response && Number.isInteger(response.status) && response.status > 0 ? response.status : 502;
    throw new StockImagesError(`${label} returned HTTP ${status}. Try again later.`, 502, 'UPSTREAM');
  }
  try {
    return await response.json();
  } catch {
    throw new StockImagesError(`${label} sent an unreadable answer.`, 502, 'UPSTREAM');
  }
}

async function searchPexels({ query, perPage, orientation, key, fetchImpl }) {
  const params = new URLSearchParams({
    query,
    per_page: String(perPage),
    orientation,
  });
  const payload = await requestJson(
    `${PEXELS_URL}?${params.toString()}`,
    { headers: { Authorization: key } },
    fetchImpl,
    'Pexels',
  );
  const listed = Array.isArray(payload?.photos) ? payload.photos : [];
  return {
    provider: 'pexels',
    query,
    photos: listed.slice(0, perPage).map(mapPexelsPhoto).filter(Boolean),
  };
}

async function searchUnsplash({ query, perPage, orientation, key, fetchImpl }) {
  const params = new URLSearchParams({
    query,
    per_page: String(perPage),
    orientation,
  });
  const payload = await requestJson(
    `${UNSPLASH_URL}?${params.toString()}`,
    { headers: { Authorization: `Client-ID ${key}` } },
    fetchImpl,
    'Unsplash',
  );
  const listed = Array.isArray(payload?.results) ? payload.results : [];
  return {
    provider: 'unsplash',
    query,
    photos: listed.slice(0, perPage).map(mapUnsplashPhoto).filter(Boolean),
  };
}

function cloneResult(result) {
  return { ...result, photos: result.photos.map((photo) => ({ ...photo })) };
}

function cacheGet(cacheKey) {
  const hit = cache.get(cacheKey);
  if (!hit) return null;
  if (Date.now() - hit.at >= CACHE_TTL_MS) {
    cache.delete(cacheKey);
    return null;
  }
  return hit.result;
}

function cacheSet(cacheKey, result) {
  if (!cache.has(cacheKey) && cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(cacheKey, { at: Date.now(), result });
}

/**
 * Search stock photo backdrops. Returns photo URLs and attribution data only;
 * no key value is ever included. Throws StockImagesError on any failure.
 */
export async function searchBackdrops(
  query,
  { perPage = DEFAULT_PER_PAGE, orientation = 'landscape', fetchImpl = fetch, env = process.env } = {},
) {
  const clean = cleanQuery(query);
  if (!clean) {
    throw new StockImagesError('Type a few words to search for a backdrop.', 400, 'BAD_QUERY');
  }
  if (!ORIENTATIONS.has(orientation)) {
    throw new StockImagesError('Orientation must be landscape, portrait or squarish.', 400, 'BAD_QUERY');
  }
  const size = clampPerPage(perPage);
  const status = stockStatus(env);
  if (!status.pexels && !status.unsplash) {
    throw new StockImagesError(
      'No stock photo key is set on the server. Add PEXELS_API_KEY or UNSPLASH_ACCESS_KEY.',
      409,
      'NO_STOCK_KEY',
    );
  }

  const provider = status.pexels ? 'pexels' : 'unsplash';
  const cacheKey = `${provider}|${clean.toLowerCase()}|${size}|${orientation}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cloneResult(cached);

  const options = { query: clean, perPage: size, orientation, fetchImpl };
  const result = provider === 'pexels'
    ? await searchPexels({ ...options, key: envKey(env, 'PEXELS_API_KEY') })
    : await searchUnsplash({ ...options, key: unsplashKey(env) });

  cacheSet(cacheKey, result);
  return cloneResult(result);
}
