import { useState } from 'react';
import type { Lane, Me } from '../types';
import { CheckIcon, SparkIcon } from './Icons';

type LookView = 'look' | 'stories';

type LookPreset = {
  id: string;
  name: string;
  tag: string;
  image: string;
};

type Story = {
  id: string;
  title: string;
  genre: string;
  lane: Lane;
  heat: 'warm' | 'charged' | 'spicy';
  blurb: string;
};

type LookDraft = {
  name: string;
  age: string;
  body: string;
  bust: string;
  hips: string;
  height: string;
  description: string;
  portrait: string;
};

type Props = {
  me: Me;
  notify: (message: string) => void;
  onLane: (lane: Lane) => Promise<void>;
  onStartStory: (story: { title: string; logline: string; genre: string; lane: Lane; look?: string }) => void;
};

const LOOKS: LookPreset[] = [
  { id: 'beach', name: 'Beach', tag: 'blonde · beach swimwear · daylight', image: '/api/her-images/look-beach.jpg' },
  { id: 'tide', name: 'Tide', tag: 'blonde · tide swimwear · sunlit', image: '/api/her-images/look-tide.jpg' },
  { id: 'current', name: 'Current', tag: 'blonde · current swimwear · sunlit', image: '/api/her-images/look-current.jpg' },
  { id: 'reef', name: 'Reef', tag: 'blonde · reef swimwear · sunlit', image: '/api/her-images/look-reef.jpg' },
];

const STORIES: Story[] = [
  { id: 'saltglass', title: 'Saltglass', genre: 'Slow-burn coastal noir', lane: 'sfw', heat: 'warm', blurb: 'A woman who runs a tide-locked lighthouse. A stranger who should not have survived the crossing. The light keeps turning, and so does the question of who is keeping whom.' },
  { id: 'the-audition', title: 'The Audition', genre: 'Backstage tension', lane: 'sfw', heat: 'charged', blurb: 'Two leads. One part. A director who keeps calling for another take long after the crew has gone home.' },
  { id: 'after-hours', title: 'After Hours', genre: 'Office, emptied', lane: 'sfw', heat: 'charged', blurb: 'The floor is dark except for one office. A project that was never on the roadmap. A conversation neither of them wants to end.' },
  { id: 'the-arrangement', title: 'The Arrangement', genre: 'Explicit adult romance', lane: 'nsfw', heat: 'spicy', blurb: 'Two adults with clear rules, a shared apartment for the weekend, and an arrangement that starts to feel like something else.' },
  { id: 'velvet-protocol', title: 'Velvet Protocol', genre: 'Explicit adult thriller', lane: 'nsfw', heat: 'spicy', blurb: 'A private club. A stolen list. A woman who knows exactly what she wants and a man who has to earn every answer.' },
  { id: 'the-summer-house', title: 'The Summer House', genre: 'Explicit adult escape', lane: 'nsfw', heat: 'spicy', blurb: 'An empty house above the sea, two old flames, and three days with nowhere else to be. Every room remembers something.' },
];

const AGES = ['21–24', '25–29', '30–34', '35–39', '40–49', '50+'];
const BODIES = ['slim', 'soft', 'athletic', 'curvy', 'full'];
const BUSTS = ['small', 'medium', 'full'];
const HIPS = ['narrow', 'balanced', 'wide'];
const HEIGHTS = ['short', 'average', 'tall'];

const DEFAULT_LOOK: LookDraft = {
  name: 'Aaleya',
  age: '25–29',
  body: 'curvy',
  bust: 'full',
  hips: 'wide',
  height: 'average',
  description: 'Long blonde hair, green eyes, warm and self-possessed. She takes her time and means what she says.',
  portrait: 'beach',
};

function loadLook(): LookDraft {
  try {
    const raw = localStorage.getItem('hm_her_look');
    if (!raw) return DEFAULT_LOOK;
    const parsed = JSON.parse(raw) as Partial<LookDraft>;
    return {
      ...DEFAULT_LOOK,
      ...parsed,
      age: AGES.includes(parsed.age ?? '') ? parsed.age! : DEFAULT_LOOK.age,
      body: BODIES.includes(parsed.body ?? '') ? parsed.body! : DEFAULT_LOOK.body,
      bust: BUSTS.includes(parsed.bust ?? '') ? parsed.bust! : DEFAULT_LOOK.bust,
      hips: HIPS.includes(parsed.hips ?? '') ? parsed.hips! : DEFAULT_LOOK.hips,
      height: HEIGHTS.includes(parsed.height ?? '') ? parsed.height! : DEFAULT_LOOK.height,
      portrait: LOOKS.some((look) => look.id === parsed.portrait) ? parsed.portrait! : DEFAULT_LOOK.portrait,
    };
  } catch {
    return DEFAULT_LOOK;
  }
}

function LookPhoto({ look, variant = 'full', failed, onError }: { look: LookPreset; variant?: 'full' | 'thumb'; failed: boolean; onError: () => void }) {
  if (failed) {
    return <span className={`look-unavailable ${variant}`} role="status">Image unavailable</span>;
  }
  return (
    <img
      className="look-photo"
      src={look.image}
      alt={`${look.name} — adult woman in a bathing suit`}
      loading={variant === 'thumb' ? 'lazy' : 'eager'}
      decoding="async"
      onError={onError}
    />
  );
}

export function HerPanel({ me, notify, onLane, onStartStory }: Props) {
  const [view, setView] = useState<LookView>('look');
  const [look, setLook] = useState<LookDraft>(loadLook);
  const [failedPortraits, setFailedPortraits] = useState<Set<string>>(() => new Set());
  const selectedPreset = LOOKS.find((preset) => preset.id === look.portrait) ?? LOOKS[0];

  function updateLook(patch: Partial<LookDraft>) {
    setLook((current) => ({ ...current, ...patch }));
  }

  function markPortraitFailed(id: string) {
    setFailedPortraits((current) => new Set(current).add(id));
  }

  function saveLook() {
    if (!me.admin) {
      notify('Owner unlock is required to save an appearance draft.');
      return;
    }
    if (failedPortraits.has(selectedPreset.id)) {
      notify('Choose an available portrait before saving.');
      return;
    }
    try {
      localStorage.setItem('hm_her_look', JSON.stringify(look));
      notify('Appearance draft saved in this browser. The portrait itself is unchanged.');
    } catch {
      notify('The look could not be saved in this browser.');
    }
  }

  return (
    <div className="her-page">
      <header className="panel her-head">
        <div>
          <p className="eyebrow">Her · appearance and stories</p>
          <h1>Shape her brief. Start the scene.</h1>
          <p className="her-lede">
            A private studio for one owner. Every depicted subject is 21+ and wears a bathing suit.
            Appearance edits guide the story; the installed portrait stays fixed.
          </p>
        </div>
        <div className="her-head-note">
          <strong>Real local portraits</strong>
          <p>Choose an installed image and edit the text independently. No image is generated by these controls.</p>
          <div className="look-chips">
            <span className="chip on">21+ only</span>
            <span className="chip">Bathing-suit presentation</span>
            <span className="chip">{me.admin ? 'Owner session' : 'Read-only session'}</span>
          </div>
        </div>
      </header>

      <div className="her-tabs" role="tablist" aria-label="Her sections">
        <button type="button" role="tab" aria-selected={view === 'look'} className={view === 'look' ? 'on' : ''} onClick={() => setView('look')}>
          Her Look
        </button>
        <button type="button" role="tab" aria-selected={view === 'stories'} className={view === 'stories' ? 'on' : ''} onClick={() => setView('stories')}>
          Stories <span>{STORIES.length}</span>
        </button>
      </div>

      {view === 'look' && (
        <div className="look-grid">
          <aside className="panel look-preview">
            <div className="look-preview-art">
              <LookPhoto look={selectedPreset} failed={failedPortraits.has(selectedPreset.id)} onError={() => markPortraitFailed(selectedPreset.id)} />
              <span className="look-hot">PRIVATE · LOCAL</span>
            </div>
            <h2>{look.name || 'Unnamed'}</h2>
            <p className="look-tagline">{selectedPreset.tag}. This portrait is the fixed visual reference for the story brief.</p>
            <div className="look-facts">
              <span>{look.age}</span>
              <span>{look.body}</span>
              <span>{look.height}</span>
            </div>
            <button className="btn primary wide" type="button" onClick={saveLook} disabled={!me.admin || failedPortraits.has(selectedPreset.id)}>
              Save this look
            </button>
            <p className="look-local-note">{me.admin ? 'Saved only in this browser.' : 'Owner unlock is required to save.'}</p>
          </aside>

          <section className="panel look-form">
            <header className="look-form-head">
              <div>
                <p className="eyebrow">The brief</p>
                <h2>Appearance and story direction</h2>
              </div>
            </header>

            <div className="look-step">
              <span className="look-step-no">1</span>
              <div className="look-step-body">
                <label className="field">
                  <span>Her name</span>
                  <input value={look.name} maxLength={32} onChange={(event) => updateLook({ name: event.target.value })} placeholder="Aaleya" />
                </label>
                <p className="field-help">A short name. No under-21 framing, no school setting, no family relation.</p>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">2</span>
              <div className="look-step-body">
                <p className="look-label">Age band</p>
                <div className="look-chips">
                  {AGES.map((age) => <button key={age} type="button" className={`chip ${look.age === age ? 'on' : ''}`} onClick={() => updateLook({ age })}>{age}</button>)}
                </div>
                <p className="field-help">The floor is 21. The server refuses less in the adult lane.</p>

                <p className="look-label">Body</p>
                <div className="look-chips">
                  {BODIES.map((body) => <button key={body} type="button" className={`chip ${look.body === body ? 'on' : ''}`} onClick={() => updateLook({ body })}>{body}</button>)}
                </div>

                <p className="look-label">Bust</p>
                <div className="look-chips">
                  {BUSTS.map((bust) => <button key={bust} type="button" className={`chip ${look.bust === bust ? 'on' : ''}`} onClick={() => updateLook({ bust })}>{bust}</button>)}
                </div>

                <p className="look-label">Hips</p>
                <div className="look-chips">
                  {HIPS.map((hips) => <button key={hips} type="button" className={`chip ${look.hips === hips ? 'on' : ''}`} onClick={() => updateLook({ hips })}>{hips}</button>)}
                </div>

                <p className="look-label">Height</p>
                <div className="look-chips">
                  {HEIGHTS.map((height) => <button key={height} type="button" className={`chip ${look.height === height ? 'on' : ''}`} onClick={() => updateLook({ height })}>{height}</button>)}
                </div>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">3</span>
              <div className="look-step-body">
                <label className="field">
                  <span>Describe her in your words</span>
                  <textarea rows={4} maxLength={600} value={look.description} onChange={(event) => updateLook({ description: event.target.value })} placeholder="Hair, eyes, body, how she talks, her bathing suit…" />
                </label>
                <p className="field-help">Keep it adult. The server checks this text for under-21 claims before a story starts.</p>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">4</span>
              <div className="look-step-body">
                <p className="look-label">Installed portrait</p>
                <div className="look-picker">
                  {LOOKS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`look-option ${selectedPreset.id === preset.id ? 'on' : ''}`}
                      onClick={() => updateLook({ portrait: preset.id })}
                      aria-pressed={selectedPreset.id === preset.id}
                      disabled={failedPortraits.has(preset.id)}
                    >
                      <LookPhoto look={preset} variant="thumb" failed={failedPortraits.has(preset.id)} onError={() => markPortraitFailed(preset.id)} />
                      <span className="look-name">{preset.name}</span>
                      {selectedPreset.id === preset.id && <CheckIcon size={13} />}
                    </button>
                  ))}
                </div>
                <p className="field-help">Selecting a portrait updates the story brief. It does not regenerate or edit the image.</p>
              </div>
            </div>

            <div className="look-foot">
              <div className="look-selection-note">
                <strong>{selectedPreset.name}</strong>
                <span>Fixed local image · text edits are separate</span>
              </div>
              <button className="btn primary" type="button" onClick={saveLook} disabled={!me.admin || failedPortraits.has(selectedPreset.id)}>
                <SparkIcon size={15} /> Use this portrait
              </button>
            </div>
          </section>
        </div>
      )}

      {view === 'stories' && (
        <div className="story-wrap">
          <section className="panel story-head">
            <div>
              <p className="eyebrow">Stories</p>
              <h2>Ready-made worlds, 21+ where marked</h2>
              <p className="her-lede">Each card starts a real world in the studio with its own lane, logline and appearance brief.</p>
            </div>
            <span className="chip on">{STORIES.filter((story) => story.lane === 'sfw').length} SFW · {STORIES.filter((story) => story.lane === 'nsfw').length} adult</span>
          </section>

          <div className="story-grid">
            {STORIES.map((story) => {
              const laneOpen = story.lane === 'sfw' || me.lane === 'nsfw';
              return (
                <article className={`story-card ${story.lane}`} key={story.id}>
                  <div className="story-body">
                    <div className="story-card-head">
                      <p className="story-genre">{story.genre}</p>
                      <span className={`story-lane ${story.lane}`}>{story.lane === 'nsfw' ? '21+ NSFW' : 'SFW'}</span>
                    </div>
                    <h3>{story.title}</h3>
                    <p>{story.blurb}</p>
                    <div className="story-meta">
                      <span className={`story-heat ${story.heat}`}>{story.heat}</span>
                      <span>{story.lane === 'nsfw' ? 'Adult lane' : 'Clean lane'}</span>
                    </div>
                    <button
                      type="button"
                      className={`btn ${laneOpen ? 'primary' : 'ghost'} small wide`}
                      onClick={() => {
                        if (!laneOpen) {
                          void onLane('nsfw');
                          return;
                        }
                        onStartStory({
                          title: story.title,
                          logline: story.blurb,
                          genre: story.genre,
                          lane: story.lane,
                          look: `${look.name || 'Her'}, ${look.age}, ${look.body}, ${look.bust} bust, ${look.hips} hips, ${look.height}. ${look.description} Portrait: ${selectedPreset.name}.`,
                        });
                      }}
                    >
                      {!laneOpen ? 'Switch to 21+ lane' : 'Start story'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <p className="studio-fine">
            Stories are presets that create local world drafts. Adult stories keep the 21+ character rule and the server text guard.
          </p>
        </div>
      )}
    </div>
  );
}
