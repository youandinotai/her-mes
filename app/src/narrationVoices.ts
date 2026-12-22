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

export function applyNarrationVoiceCatalog({ active, catalog, setError, setVoices, setVoiceId }: {
  active: boolean;
  catalog: NarrationVoice[];
  setError: (value: string) => void;
  setVoices: (value: NarrationVoice[]) => void;
  setVoiceId: (update: (current: NarrationVoice['id']) => NarrationVoice['id']) => void;
}) {
  if (!active) return;
  setError('');
  setVoices(catalog);
  setVoiceId((current) => catalog.length > 0 && !catalog.some((voice) => voice.id === current)
    ? catalog[0].id
    : current);
}
