import { useEffect, useRef, useState } from 'react';
import type { RigCharacter2D } from '../rigging/character2d';
import { DEFAULT_TACHIE_EMOTION, readTachieImage, type TachieEmotion } from '../rigging/tachie';
import { bytesToBlob } from '../rigging/zip';

type Props = {
  character: Extract<RigCharacter2D, { kind: 'tachie' }>;
};

function imageMime(fileName: string): string {
  const extension = fileName.toLowerCase().split('.').pop();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'gif') return 'image/gif';
  return 'application/octet-stream';
}

export function TachieStage({ character }: Props) {
  const emotions = character.summary.emotions;
  const [emotion, setEmotion] = useState<TachieEmotion>(
    emotions.includes(DEFAULT_TACHIE_EMOTION) ? DEFAULT_TACHIE_EMOTION : (emotions[0] ?? DEFAULT_TACHIE_EMOTION),
  );
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState('');
  const cacheRef = useRef<Map<TachieEmotion, string>>(new Map());

  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, [character]);

  useEffect(() => {
    let cancelled = false;
    setError('');
    const cached = cacheRef.current.get(emotion);
    if (cached) {
      setSrc(cached);
      return undefined;
    }
    readTachieImage(character.file, emotion).then(({ bytes, fileName }) => {
      if (cancelled) return;
      const url = URL.createObjectURL(bytesToBlob(bytes, imageMime(fileName)));
      cacheRef.current.set(emotion, url);
      setSrc(url);
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'The Tachie image could not be read.');
    });
    return () => {
      cancelled = true;
    };
  }, [character, emotion]);

  return (
    <div className="character2d-layer">
      <div className="character2d-viewport">
        {src && <img className="character2d-tachie" src={src} alt={`${character.name} · ${emotion}`} draggable={false} />}
      </div>
      {!src && !error && <p className="character2d-status" role="status">Loading Tachie image…</p>}
      {error && <p className="character2d-status error" role="alert">{error}</p>}
      {emotions.length > 0 && (
        <div className="character2d-controls" role="group" aria-label="Tachie emotions">
          <div className="character2d-control-row">
            <span className="character2d-control-label">Emotion</span>
            <div className="character2d-buttons">
              {emotions.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`btn ghost small ${emotion === name ? 'on' : ''}`}
                  aria-pressed={emotion === name}
                  onClick={() => setEmotion(name)}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
