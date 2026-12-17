import { useMemo, useState } from 'react';
import type { Me } from '../types';
import type { PetConfig } from '../pets';
import { PETS, petById } from '../pets';
import { PetSprite } from './PetSprite';
import { CheckIcon, LockIcon } from './Icons';

type Props = {
  me: Me;
  pet: PetConfig;
  onPet: (next: PetConfig) => void;
};

function Switch({
  on,
  onClick,
  label,
  disabled = false,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`pet-switch ${on ? 'on' : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      <span />
    </button>
  );
}

export function PetPanel({ me, pet, onPet }: Props) {
  const [query, setQuery] = useState('');
  const active = petById(pet.id);
  const locked = !me.admin;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return PETS;
    return PETS.filter((item) => `${item.name} ${item.sub}`.toLowerCase().includes(needle));
  }, [query]);

  const update = (patch: Partial<PetConfig>) => onPet({ ...pet, ...patch });

  return (
    <div className="pet-page">
      {locked && (
        <section className="panel pet-hatch-note">
          <div className="pet-egg" aria-hidden="true">
            <i />
            <i />
            <b />
          </div>
          <div>
            <p className="eyebrow">Still in the egg</p>
            <h3>Pet settings are part of this personal studio.</h3>
            <p>
              Browse the set now. Hatching unlocks the pet, room mode, size control and voice proxy for the
              single local admin. There is no paid tier, checkout or customer account flow.
            </p>
          </div>
        </section>
      )}

      <div className="pet-grid">
        <section className={`panel pet-stage ${locked ? 'is-locked' : ''}`}>
          <header className="panel-head">
            <div>
              <p className="eyebrow">Selected pet</p>
              <h3>{active.name}</h3>
            </div>
            <div className="pet-stage-chips">
              <span className={`chip ${locked ? '' : 'on'}`}>{locked ? 'Locked' : 'Admin · hatched'}</span>
              <span className="chip">{pet.size}%</span>
            </div>
          </header>
          <div className="pet-stage-art">
            <span className="pet-stage-ring" aria-hidden="true" />
            <PetSprite pet={active} state={pet.enabled && !locked ? 'happy' : 'idle'} size={170} />
          </div>
          <p className="pet-sub">{active.sub}</p>
          <div className="pet-stage-foot">
            <span className={`pet-state ${pet.enabled && !locked ? 'on' : ''}`}>
              <i /> {pet.enabled && !locked ? 'Floating over the app' : 'Not on screen'}
            </span>
            <span className="pet-model-chip">
              <CheckIcon size={12} /> Pet art included
            </span>
          </div>
        </section>

        <section className={`panel pet-controls ${locked ? 'is-locked' : ''}`}>
          <header className="pet-controls-head">
            <div>
              <p className="eyebrow">Choose a pet</p>
              <p className="pet-copy">Picking one makes it active and puts it on screen.</p>
            </div>
            <Switch
              on={pet.enabled && !locked}
              onClick={() => update({ enabled: !pet.enabled })}
              label="Show the floating pet"
              disabled={locked}
            />
          </header>

          <label className="pet-search">
            <span className="sr-only">Search pets</span>
            <input
              type="search"
              placeholder="Search pets…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              disabled={locked}
            />
          </label>

          <div className="pet-picker">
            {filtered.map((item) => {
              const selected = item.id === pet.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`pet-card ${selected ? 'on' : ''}`}
                  onClick={() => update({ id: item.id, enabled: true })}
                  disabled={locked}
                  aria-pressed={selected}
                >
                  <span className="pet-card-art">
                    <PetSprite pet={item} size={48} />
                  </span>
                  <span className="pet-card-text">
                    <strong>{item.name}</strong>
                    <span>{item.sub}</span>
                  </span>
                  {locked ? <LockIcon size={13} /> : selected ? <CheckIcon size={14} /> : null}
                </button>
              );
            })}
          </div>
          <p className="pet-count">
            Showing {filtered.length} of {PETS.length} · type to narrow it down.
          </p>

          <div className="pet-slider-row">
            <div>
              <strong>Size</strong>
              <p>Resize the floating pet. It applies everywhere instantly.</p>
            </div>
            <div className="pet-slider">
              <input
                type="range"
                min={60}
                max={300}
                step={10}
                value={pet.size}
                onChange={(event) => update({ size: Number(event.target.value) })}
                disabled={locked}
                aria-label="Pet size"
              />
              <span>{pet.size}%</span>
            </div>
          </div>

          <div className="pet-toggle-row">
            <div>
              <strong>Room</strong>
              <p>Let the pet wander the window on its own while idle.</p>
            </div>
            <Switch
              on={pet.room}
              onClick={() => update({ room: !pet.room })}
              label="Let the pet wander"
              disabled={locked}
            />
          </div>

          <div className="pet-toggle-row">
            <div>
              <strong>React to the agent</strong>
              <p>Working while tools execute, talking after a reply, blue when a call fails.</p>
            </div>
            <Switch
              on={pet.react}
              onClick={() => update({ react: !pet.react })}
              label="React to the agent"
              disabled={locked}
            />
          </div>

          <div className="pet-toggle-row voice">
            <div>
              <strong>Voice proxy <span className="pet-new">less lip sync</span></strong>
              <p>
                Let the mascot carry the mouth motion on chat cards. The agent avatar can then skip viseme
                lip sync and keep body motion only. Turn this off when the real VRM lip sync is ready.
              </p>
            </div>
            <Switch
              on={pet.voiceProxy}
              onClick={() => update({ voiceProxy: !pet.voiceProxy })}
              label="Use the pet as the lip-sync proxy"
              disabled={locked}
            />
          </div>
        </section>
      </div>

      <p className="pet-fine">
        The pet is decoration, not a security boundary. The 21+ gate, lane lock and safety judge still apply.
        Admin access adds every pet and removes the lock, but it does not remove the age gate.
      </p>
    </div>
  );
}
