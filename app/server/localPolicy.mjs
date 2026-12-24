import fs from 'node:fs/promises';
import path from 'node:path';

import { AssetError, ProviderError } from './errors.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1']);

export function isLoopbackUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    // WHATWG normalizes IPv4 aliases, so validate the source hostname too.
    const source = /^https?:\/\/([^/:?#]+)(?::\d*)?(?:[/?#]|$)/i.exec(value.trim());
    if (!source || !LOOPBACK_HOSTS.has(source[1])) return false;
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return LOOPBACK_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

function policyError(purpose, message) {
  return purpose === 'chat' || purpose === 'agent' || purpose.startsWith('provider')
    ? new ProviderError(message, 400, 'adult_local_only')
    : new AssetError(message, 400, 'adult_local_only');
}

export function assertLocalProvider(provider, lane, purpose = 'provider') {
  if (lane !== 'nsfw') return provider;
  if (!provider || !isLoopbackUrl(provider.baseUrl)) {
    throw policyError(purpose, `Adult ${purpose} requires a configured loopback provider on this machine.`);
  }
  if (typeof provider.model === 'string' && /:cloud(?:$|[-_])/i.test(provider.model.trim())) {
    throw policyError(purpose, `Adult ${purpose} requires a local model, not a cloud model.`);
  }
  return provider;
}

/** Optional reasoning_effort field for a thinking-model provider that sets one. */
export function reasoningEffortField(provider) {
  return provider && typeof provider.reasoningEffort === 'string' && provider.reasoningEffort
    ? { reasoning_effort: provider.reasoningEffort }
    : {};
}

export function assertLocalImageResult(result, lane) {
  if (lane !== 'nsfw') return result;
  if (!result || typeof result !== 'object') {
    throw new AssetError('Adult image generation returned no local image.', 502, 'adult_local_only');
  }
  if (typeof result.b64_json === 'string' && result.b64_json) return result;
  if (typeof result.base64 === 'string' && result.base64) return result;
  if (typeof result.data === 'string' && result.data.startsWith('data:image/')) return result;
  if (typeof result.url === 'string' && isLoopbackUrl(result.url)) return result;
  throw new AssetError('Adult image results must be local data or a loopback URL.', 502, 'adult_local_only');
}

export function fetchWithLane(url, options = {}, lane) {
  // A local endpoint is trusted only for the current request. Never let it
  // redirect an adult payload, image, or bearer token to another origin.
  return fetch(url, lane === 'nsfw' ? { ...options, redirect: 'error' } : options);
}

/**
 * Read the operator's private list without ever including its contents in an
 * error, response, or log. Missing files simply mean no additional negatives.
 */
export async function readNegativePrompts() {
  const filename = process.env.HM_NEGATIVE_PROMPTS_FILE || path.resolve(process.cwd(), 'data', 'negative-prompts.json');
  let raw;
  try {
    raw = await fs.readFile(filename, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw new AssetError('The local negative-prompt file could not be read.', 400, 'negative_prompt_file');
  }
  try {
    const parsed = JSON.parse(raw);
    const values = Array.isArray(parsed) ? parsed : parsed?.negativePrompts;
    if (!Array.isArray(values) || values.some((value) => typeof value !== 'string')) throw new Error('invalid');
    return values.filter((value) => value.trim()).map((value) => value.trim());
  } catch {
    throw new AssetError('The local negative-prompt file has an invalid format.', 400, 'negative_prompt_file');
  }
}
