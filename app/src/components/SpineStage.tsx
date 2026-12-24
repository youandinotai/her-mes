import { useEffect, useRef, useState } from 'react';
import type { RigCharacter2D } from '../rigging/character2d';
import { loadSpineZipAssets, type SpineAssets } from '../rigging/spine';
import { mountSpine, type SpineStageHandle } from '../rigging/spineStage';

type Props = {
  character: Extract<RigCharacter2D, { kind: 'spine' }>;
  reducedMotion: boolean;
};

export function SpineStage({ character, reducedMotion }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<SpineStageHandle | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [animations, setAnimations] = useState<string[]>([]);
  const [activeAnimation, setActiveAnimation] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let assets: SpineAssets | null = null;
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;
    setStatus('loading');
    setError('');
    setAnimations([]);
    setActiveAnimation(null);
    (async () => {
      try {
        assets = await loadSpineZipAssets(character.file);
        if (cancelled) return;
        const handle = await mountSpine(canvas, assets, character.summary.version, { reducedMotion, isCancelled: () => cancelled });
        if (cancelled) {
          handle.dispose();
          return;
        }
        handleRef.current = handle;
        setAnimations(handle.animations);
        setActiveAnimation(reducedMotion ? null : (handle.animations.find((name) => /idle/i.test(name)) ?? handle.animations[0] ?? null));
        setStatus('ready');
      } catch (reason: unknown) {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : 'The Spine model could not be loaded.');
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      handleRef.current?.dispose();
      handleRef.current = null;
      assets?.dispose();
      assets = null;
    };
  }, [character, reducedMotion]);

  return (
    <div className="character2d-layer">
      <div className="character2d-viewport" ref={hostRef}>
        <canvas ref={canvasRef} className="character2d-canvas" aria-label={`${character.name} Spine preview`} />
      </div>
      {status === 'loading' && <p className="character2d-status" role="status">Loading Spine {character.summary.version} model…</p>}
      {status === 'error' && <p className="character2d-status error" role="alert">{error}</p>}
      {status === 'ready' && animations.length > 0 && (
        <div className="character2d-controls" role="group" aria-label="Spine animations">
          <div className="character2d-control-row">
            <span className="character2d-control-label">Animation</span>
            <div className="character2d-buttons">
              {animations.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`btn ghost small ${activeAnimation === name ? 'on' : ''}`}
                  aria-pressed={activeAnimation === name}
                  onClick={() => {
                    handleRef.current?.playAnimation(name);
                    setActiveAnimation(name);
                  }}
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
