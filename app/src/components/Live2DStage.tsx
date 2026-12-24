import { useEffect, useRef, useState } from 'react';
import type { RigCharacter2D } from '../rigging/character2d';
import { mountLive2D, type Live2DStageHandle } from '../rigging/live2dStage';

type Props = {
  character: Extract<RigCharacter2D, { kind: 'live2d' }>;
  reducedMotion: boolean;
};

export function Live2DStage({ character, reducedMotion }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<Live2DStageHandle | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [expressions, setExpressions] = useState<string[]>([]);
  const [motionGroups, setMotionGroups] = useState<string[]>([]);
  const [activeExpression, setActiveExpression] = useState<string | null>(null);
  const [activeMotion, setActiveMotion] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;
    setStatus('loading');
    setError('');
    mountLive2D(canvas, host, character.file, { reducedMotion, isCancelled: () => cancelled }).then((handle) => {
      if (cancelled) {
        handle.dispose();
        return;
      }
      handleRef.current = handle;
      setExpressions(handle.expressions);
      setMotionGroups(handle.motionGroups);
      setStatus('ready');
    }).catch((reason: unknown) => {
      if (cancelled) return;
      setError(reason instanceof Error ? reason.message : 'The Live2D model could not be loaded.');
      setStatus('error');
    });
    return () => {
      cancelled = true;
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [character, reducedMotion]);

  return (
    <div className="character2d-layer">
      <div className="character2d-viewport" ref={hostRef}>
        <canvas ref={canvasRef} className="character2d-canvas" aria-label={`${character.name} Live2D preview`} />
      </div>
      {status === 'loading' && <p className="character2d-status" role="status">Loading Live2D model…</p>}
      {status === 'error' && <p className="character2d-status error" role="alert">{error}</p>}
      {status === 'ready' && (expressions.length > 0 || motionGroups.length > 0) && (
        <div className="character2d-controls" role="group" aria-label="Live2D controls">
          {expressions.length > 0 && (
            <div className="character2d-control-row">
              <span className="character2d-control-label">Expression</span>
              <div className="character2d-buttons">
                {expressions.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`btn ghost small ${activeExpression === name ? 'on' : ''}`}
                    aria-pressed={activeExpression === name}
                    onClick={() => {
                      handleRef.current?.playExpression(name);
                      setActiveExpression(name);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {motionGroups.length > 0 && (
            <div className="character2d-control-row">
              <span className="character2d-control-label">Motion</span>
              <div className="character2d-buttons">
                {motionGroups.map((group) => (
                  <button
                    key={group}
                    type="button"
                    className={`btn ghost small ${activeMotion === group ? 'on' : ''}`}
                    aria-pressed={activeMotion === group}
                    onClick={() => {
                      handleRef.current?.playMotion(group);
                      setActiveMotion(group);
                    }}
                  >
                    {group || 'Default'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
