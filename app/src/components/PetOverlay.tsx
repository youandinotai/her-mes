import type { CSSProperties } from 'react';
import type { PetConfig, PetMood } from '../pets';
import { petById } from '../pets';
import { PetSprite } from './PetSprite';

type Props = {
  config: PetConfig;
  mood: PetMood;
  onOpen: () => void;
};

const BUBBLE: Record<PetMood, string> = {
  idle: '',
  working: 'running the tools…',
  talking: 'lip-sync proxy',
  happy: 'done.',
  sad: 'that one failed.',
};

export function PetOverlay({ config, mood, onOpen }: Props) {
  if (!config.enabled) return null;
  const pet = petById(config.id);
  const scale = Math.min(3, Math.max(0.6, config.size / 100));

  return (
    <aside
      className={`pet-overlay ${config.room ? 'room' : ''} mood-${mood}`}
      style={{ '--pet-scale': scale } as CSSProperties}
      aria-live="polite"
    >
      {mood !== 'idle' && <div className={`pet-bubble ${mood}`}>{BUBBLE[mood]}</div>}
      <button
        type="button"
        className="pet-anchor"
        onClick={onOpen}
        title={`${pet.name} — pet settings`}
        aria-label={`Open ${pet.name} pet settings`}
      >
        <PetSprite pet={pet} state={mood} size={104} />
        <span className="pet-tag">
          {pet.name}
          <small>pet settings</small>
        </span>
      </button>
    </aside>
  );
}
