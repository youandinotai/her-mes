import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

type Props = {
  /** Animated GIF path, or null when the card has no GIF. */
  src: string | null;
  /** Still photo used when the GIF is not installed. */
  fallbackSrc?: string | null;
  alt?: string;
  className?: string;
  /** Base colour for the animated CSS fallback and frame glow. */
  tone?: string;
  /** Short mark shown on the animated fallback (usually one letter). */
  label?: string;
  /** Load the GIF at once instead of lazily. */
  eager?: boolean;
};

type Stage = 'gif' | 'still' | 'tone';

/**
 * Card visual: an animated GIF when installed, then the still photo, then an
 * animated CSS tone tile. The fallbacks keep every card alive when local
 * media is missing. Server 404s for GIFs speak through the same route.
 */
export function CardArt({
  src,
  fallbackSrc = null,
  alt = '',
  className = '',
  tone = '#3a2a12',
  label = '',
  eager = false,
}: Props) {
  const [stage, setStage] = useState<Stage>('gif');

  useEffect(() => {
    setStage('gif');
  }, [src, fallbackSrc]);

  const showGif = stage === 'gif' && Boolean(src);
  const showStill = !showGif && stage === 'still' && Boolean(fallbackSrc);
  const showTone = !showGif && !showStill;

  return (
    <div
      className={`card-art ${className} ${showGif ? 'is-live' : showStill ? 'is-still' : 'is-tone'}`}
      style={{ '--tone': tone } as CSSProperties}
    >
      {showGif && (
        <img
          key={src}
          className="card-art-img"
          src={src ?? undefined}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onError={() => setStage(fallbackSrc ? 'still' : 'tone')}
        />
      )}
      {showStill && (
        <img
          key={fallbackSrc}
          className="card-art-img"
          src={fallbackSrc ?? undefined}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setStage('tone')}
        />
      )}
      {showTone && (
        <span className={`card-art-tone ${label ? 'has-mark' : ''}`} aria-hidden="true">
          {label && <b>{label.slice(0, 1).toUpperCase()}</b>}
        </span>
      )}
    </div>
  );
}
