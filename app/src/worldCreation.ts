import type { Lane, Provider } from './types';

export const LANE_OPTIONS = [
  {
    value: 'nsfw',
    label: 'NSFW · Adult 21+',
    description: 'Explicit local execution only. Hosted providers are never eligible.',
  },
  {
    value: 'sfw',
    label: 'SFW',
    description: 'Safe-for-work stories with an eligible local or SFW cloud provider.',
  },
] as const;

export const CHIP_GROUPS = [
  {
    id: 'genres',
    label: 'Genre / world type',
    options: ['Romance', 'Fantasy', 'Sci-fi', 'Mystery', 'Slice of life', 'Adventure'],
  },
  {
    id: 'dynamics',
    label: 'Story dynamics',
    options: ['Slow burn', 'Enemies to lovers', 'Found family', 'Power exchange', 'Mystery box', 'Cozy'],
  },
  {
    id: 'vibes',
    label: 'Vibes',
    options: ['Tender', 'Dark', 'Playful', 'Cinematic', 'Intense', 'Dreamlike'],
  },
] as const;

export function toggleChip(values: string[], value: string): string[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
}

function isLoopback(baseUrl: string): boolean {
  try {
    // WHATWG normalizes IPv4 aliases, so validate the source hostname too.
    const source = /^https?:\/\/([^/:?#]+)(?::\d*)?(?:[/?#]|$)/i.exec(baseUrl.trim());
    if (!source || source[1] !== '127.0.0.1') return false;
    const url = new URL(baseUrl);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function filterProvidersForLane(providers: Provider[], lane: Lane): Provider[] {
  return providers.filter((provider) => {
    if (!provider.allowedLanes?.includes(lane)) return false;
    if (lane === 'nsfw') {
      return provider.execution === 'local' && isLoopback(provider.baseUrl);
    }
    return provider.execution === 'local' || provider.execution === 'hosted';
  });
}

export function providerRouteLabel(provider: Provider): 'Local' | 'SFW cloud' {
  return provider.execution === 'local' ? 'Local' : 'SFW cloud';
}
