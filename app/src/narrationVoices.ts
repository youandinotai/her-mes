import type { Lane, NarrationVoice } from './types';

type VoiceLoader = () => Promise<NarrationVoice[]>;

const catalogs = new Map<Lane, Promise<NarrationVoice[]>>();

export function loadNarrationVoiceCatalog(
  lane: Lane,
  loader: VoiceLoader,
): Promise<NarrationVoice[]> {
  const cached = catalogs.get(lane);
  if (cached) return cached;
  const request = Promise.resolve().then(loader);
  catalogs.set(lane, request);
  request.catch(() => {
    if (catalogs.get(lane) === request) catalogs.delete(lane);
  });
  return request;
}
