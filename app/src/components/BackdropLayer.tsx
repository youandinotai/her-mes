import { useId } from 'react';
import { resolveBackdropSettings, type BackdropSettings } from '../backdrop';

// One 600px wave period repeated twice and closed along the top edge, so a
// -50% slide loops without a seam. Adapted from AIRI's animated-wave mask
// (moeru-ai/airi, MIT License).
const WAVE_TILE = 'M0 0 L0 90 C100 30 200 30 300 90 S500 150 600 90 S1100 150 1200 90 L1200 0 Z';

interface Props {
  settings: BackdropSettings;
  image: string | null;
}

export function BackdropLayer({ settings, image }: Props) {
  const rawId = useId();
  const patternId = `hm-cross-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const resolved = resolveBackdropSettings(settings, image);
  const preset = resolved.preset;
  const classes = ['backdrop', `backdrop-${preset}`];
  if (preset === 'custom' && resolved.blur) classes.push('backdrop-blur');

  return (
    <div className={classes.join(' ')} aria-hidden="true" data-backdrop={preset}>
      {preset === 'colorful-wave' && (
        <div className="wave-backdrop">
          <svg className="wave-grid" focusable="false">
            <defs>
              <pattern id={patternId} width="30" height="30" patternUnits="userSpaceOnUse">
                <path className="wave-cross" d="M15 9v12M9 15h12" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${patternId})`} />
          </svg>
          <div className="wave-layer wave-layer-back">
            <svg className="wave-svg" viewBox="0 0 1200 200" preserveAspectRatio="none" focusable="false">
              <path d={WAVE_TILE} />
            </svg>
          </div>
          <div className="wave-layer wave-layer-front">
            <svg className="wave-svg" viewBox="0 0 1200 200" preserveAspectRatio="none" focusable="false">
              <path d={WAVE_TILE} />
            </svg>
          </div>
        </div>
      )}
      {preset === 'custom' && image && <img className="backdrop-image" src={image} alt="" draggable={false} />}
    </div>
  );
}
