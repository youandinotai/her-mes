import { useEffect } from 'react';
import { CHARACTER2D_LABELS, type RigCharacter2D } from '../rigging/character2d';
import { Live2DStage } from './Live2DStage';
import { SpineStage } from './SpineStage';
import { TachieStage } from './TachieStage';

type Props = {
  character: RigCharacter2D | null;
  onClose: () => void;
  reducedMotion: boolean;
};

/**
 * Overlay stage for imported 2D characters (Live2D, Spine, Tachie). It covers
 * the live 3D preview while a 2D character is open and leaves the Rig Studio
 * rig source untouched.
 */
export function Character2DStage({ character, onClose, reducedMotion }: Props) {
  useEffect(() => {
    if (!character) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [character, onClose]);

  if (!character) return null;
  const label = CHARACTER2D_LABELS[character.kind];
  return (
    <div className="character2d-stage" role="region" aria-label={`${label} character stage`}>
      <div className="character2d-top">
        <span className="chip on">{label}</span>
        <span className="character2d-name" title={character.name}>{character.name}</span>
        <button className="btn ghost small character2d-close" type="button" onClick={onClose}>Close stage</button>
      </div>
      {character.kind === 'live2d' && <Live2DStage key={character.id} character={character} reducedMotion={reducedMotion} />}
      {character.kind === 'spine' && <SpineStage key={character.id} character={character} reducedMotion={reducedMotion} />}
      {character.kind === 'tachie' && <TachieStage key={character.id} character={character} />}
    </div>
  );
}
