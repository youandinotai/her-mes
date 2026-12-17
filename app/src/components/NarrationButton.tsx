import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { Lane, NarrationEntityKind, NarrationVoice } from '../types';
import { loadNarrationVoiceCatalog } from '../narrationVoices';

type Props = {
  worldId: string;
  lane: Lane;
  entityKind: NarrationEntityKind;
  entityId: string;
  label: string;
  onError?: (message: string) => void;
};

function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'Local narration is unavailable.';
}

export function NarrationButton({ worldId, lane, entityKind, entityId, label, onError }: Props) {
  const [voices, setVoices] = useState<NarrationVoice[]>([]);
  const [voiceId, setVoiceId] = useState<NarrationVoice['id']>('af_heart');
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const releaseAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current = null;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    loadNarrationVoiceCatalog(lane, () => api.narrationVoices().then((result) => result.voices))
      .then((catalog) => {
        if (!active) return;
        setVoices(catalog);
        setVoiceId((current) => catalog.length > 0 && !catalog.some((voice) => voice.id === current)
          ? catalog[0].id
          : current);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      });
    return () => { active = false; };
  }, [lane]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseAudio();
    };
  }, [releaseAudio]);

  useEffect(() => {
    releaseAudio();
    setPlaying(false);
  }, [worldId, entityKind, entityId, releaseAudio]);

  const stop = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlaying(false);
  };

  const changeVoice = (nextVoice: NarrationVoice['id']) => {
    stop();
    releaseAudio();
    setVoiceId(nextVoice);
    setError('');
  };

  const toggle = async () => {
    if (playing) {
      stop();
      return;
    }
    setBusy(true);
    setError('');
    try {
      let audio = audioRef.current;
      if (!audio) {
        const result = await api.narrate({ worldId, entityKind, entityId, voiceId });
        if (!mountedRef.current) return;
        const binary = atob(result.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        const url = URL.createObjectURL(new Blob([bytes], { type: result.mime }));
        releaseAudio();
        urlRef.current = url;
        audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setPlaying(false);
      }
      audio.currentTime = 0;
      await audio.play();
      if (mountedRef.current) setPlaying(true);
    } catch (cause: unknown) {
      if (!mountedRef.current) return;
      const message = errorMessage(cause);
      setError(message);
      onError?.(message);
      stop();
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <span className="narration-controls" style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
      <select
        aria-label={`Narration voice for ${label}`}
        value={voiceId}
        onChange={(event) => changeVoice(event.target.value as NarrationVoice['id'])}
        disabled={busy || voices.length === 0}
        title={error || 'Local narration voice'}
      >
        {voices.length === 0 && <option value="af_heart">af_heart</option>}
        {voices.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
      </select>
      <button
        type="button"
        className="btn ghost"
        onClick={toggle}
        disabled={busy || voices.length === 0}
        title={error || `Narrate ${label} locally`}
        aria-label={`${playing ? 'Stop' : 'Narrate'} ${label}`}
      >
        {busy ? 'Working…' : playing ? 'Stop' : 'Listen'}
      </button>
    </span>
  );
}
