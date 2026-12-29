import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Lane, Me } from '../types';
import { herImage, lookGif, storyGif, wardrobeGif } from '../cardArt';
import { getHerStyle, setHerStyle } from '../herStyle';
import { CATEGORIES, LOOKS, WARDROBE, lookTone, wornItems } from '../herWardrobe';
import type { HerView, LookDraft, WardrobeItem } from '../herWardrobe';
import { useHerStyle } from '../useHerStyle';
import { CardArt } from './CardArt';
import { CheckIcon, LockIcon, SparkIcon } from './Icons';
import { LaneToggle } from './LaneToggle';
import { OurStory } from './OurStory';

type Story = {
  id: string;
  title: string;
  genre: string;
  lane: Lane;
  heat: 'warm' | 'charged' | 'spicy';
  blurb: string;
  paid: boolean;
  tone: string;
  image?: string;
  fresh?: boolean;
};

type Props = {
  me: Me;
  notify: (message: string) => void;
  onLane: (lane: Lane) => Promise<void>;
  onStartStory: (story: { title: string; logline: string; genre: string; lane: Lane; look?: string }) => void;
  onOpenChat: () => void;
  view: HerView;
  onView: (view: HerView) => void;
};

const AGES = ['21–25', '26–30', '31–35', '36–45', '45+'];
const BODIES = ['Slim', 'Athletic', 'Average', 'Curvy', 'Full-figured'];
const BUSTS = ['Small', 'Medium', 'Large', 'Very large'];
const HIPS = ['Narrow', 'Round', 'Wide'];
const HEIGHTS = ['Short', 'Average', 'Tall'];

const STORIES: Story[] = [
  {
    id: 'night-desk',
    title: 'The Night Desk',
    genre: 'Slow-burn office',
    lane: 'sfw',
    heat: 'warm',
    blurb: 'A late shift, one shared monitor and a rule neither of you will say out loud.',
    paid: false,
    tone: '#46505a',
    image: 'story-001.jpg',
  },
  {
    id: 'glass-coast',
    title: 'Glass Coast',
    genre: 'Coastal science fantasy',
    lane: 'sfw',
    heat: 'warm',
    blurb: 'A salvage diver finds a voice under the reef that knows her name.',
    paid: false,
    tone: '#3f6b70',
    image: 'story-004.jpg',
    fresh: true,
  },
  {
    id: 'paper-moon',
    title: 'Paper Moon',
    genre: '1970s road noir',
    lane: 'sfw',
    heat: 'charged',
    blurb: 'A motel, a borrowed car and a stranger with a very good lie.',
    paid: true,
    tone: '#6b5838',
  },
  {
    id: 'after-hours',
    title: 'After Hours',
    genre: 'After-hours hotel',
    lane: 'nsfw',
    heat: 'spicy',
    blurb: 'The bar is closed. The elevator is not. Every guest is 21+.',
    paid: true,
    tone: '#6a2a3d',
    fresh: true,
  },
  {
    id: 'guest-list',
    title: 'The Guest List',
    genre: 'Private club drama',
    lane: 'nsfw',
    heat: 'spicy',
    blurb: 'A members-only room, a borrowed name and a host who checks twice.',
    paid: true,
    tone: '#523a68',
  },
  {
    id: 'long-drive',
    title: 'The Long Drive',
    genre: 'Night highway',
    lane: 'nsfw',
    heat: 'charged',
    blurb: 'Four hours of road, one bed at the end and no reason to stop.',
    paid: true,
    tone: '#343a54',
  },
];

function GarmentIcon({ category, tone }: { category: string; tone: string }) {
  const common = { fill: 'none', stroke: tone, strokeWidth: 2.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (category) {
    case 'Jewellery':
      return (
        <g {...common}>
          <circle cx="18" cy="22" r="7" />
          <circle cx="34" cy="22" r="7" />
          <path d="M18 15v-4M34 15v-4" />
          <path d="M25 26c0 8 4 12 9 12" strokeDasharray="2 4" />
        </g>
      );
    case 'Lingerie':
      return (
        <g {...common}>
          <path d="M14 18c7 0 9 5 12 9 3-4 5-9 12-9" />
          <path d="M14 18 10 12M38 18l4-6" />
          <path d="M18 30c5 4 12 4 16 0" strokeDasharray="2 4" />
        </g>
      );
    case 'Role-play costumes':
      return (
        <g {...common}>
          <path d="M14 14c4-4 18-4 22 0l3 9-8 3-2 14H21l-2-14-8-3Z" />
          <path d="M21 18h8M25 21v5" />
        </g>
      );
    case 'Play accessories':
      return (
        <g {...common}>
          <path d="M13 22c0-6 5-9 11-9h2c6 0 11 3 11 9" />
          <circle cx="13" cy="23" r="3" />
          <circle cx="37" cy="23" r="3" />
          <path d="M25 32v5" strokeDasharray="2 3" />
        </g>
      );
    case 'Evening gowns':
      return (
        <g {...common}>
          <path d="M20 10h10l4 9-6 4 6 17H16l6-17-6-4Z" />
          <path d="M23 19c2 2 2 2 4 0" />
        </g>
      );
    case 'Loungewear':
      return (
        <g {...common}>
          <path d="M21 12 12 18l-2 20 6 1 2-13v21h14V26l2 13 6-1-2-20-9-6Z" />
          <path d="M25 13v8" />
        </g>
      );
    case 'Shoes':
      return (
        <g {...common}>
          <path d="M12 34h18l8 5H12Z" />
          <path d="M15 34c2-8 5-15 8-20l5 2-2 18" />
          <path d="M19 24h5" />
        </g>
      );
    default:
      return (
        <g {...common}>
          <path d="M19 10h6l2 8-3 2 3 20h-10l3-20-3-2Z" />
          <path d="M20 26h5M20 30h5" strokeDasharray="2 3" />
        </g>
      );
  }
}

function draftLook(style: LookDraft): LookDraft {
  return {
    name: style.name,
    age: style.age,
    body: style.body,
    bust: style.bust,
    hips: style.hips,
    height: style.height,
    description: style.description,
    portrait: style.portrait,
  };
}

export function HerPanel({ me, notify, onLane, onStartStory, onOpenChat, view, onView }: Props) {
  const style = useHerStyle();
  const wearing = style.wearing;
  // Look fields stay a draft until the gated "Save this look" button; try-on changes persist at once.
  const [look, setLook] = useState<LookDraft>(() => draftLook(getHerStyle()));
  const [category, setCategory] = useState('All');
  const [laneFilter, setLaneFilter] = useState<'all' | Lane>('all');
  const [storyFilter, setStoryFilter] = useState<'all' | Lane>('all');

  const paidAccess = me.admin;
  const showAdult = me.lane === 'nsfw';
  const allowedLooks = useMemo(
    () => LOOKS.filter((item) => item.lane === 'sfw' || showAdult),
    [showAdult],
  );
  const selectedPreset = allowedLooks.find((item) => item.id === look.portrait) ?? allowedLooks[0];
  const laneWardrobe = useMemo(
    () => WARDROBE.filter((item) => item.lane === 'sfw' || showAdult),
    [showAdult],
  );

  const visibleWardrobe = useMemo(() => {
    return laneWardrobe.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (laneFilter !== 'all' && item.lane !== laneFilter) return false;
      return true;
    });
  }, [category, laneFilter, laneWardrobe]);

  const visibleStories = useMemo(
    () => STORIES.filter((story) => storyFilter === 'all' || story.lane === storyFilter),
    [storyFilter],
  );

  // Only items of the active lane count as worn here: a safe session never shows a 21+ pick.
  const wearingItems = useMemo(() => wornItems(wearing, me.lane), [wearing, me.lane]);
  const hiddenWorn = wearing.length - wearingItems.length;
  const total = wearingItems.reduce((sum, item) => sum + (item.paid && !paidAccess ? 10 : 0), 0);

  const updateLook = (patch: Partial<LookDraft>) => setLook((prev) => ({ ...prev, ...patch }));

  const saveLook = () => {
    if (!paidAccess) {
      notify('Her Look is a paid preview. Admin access unlocks save.');
      return;
    }
    const saved = setHerStyle({ ...look, portrait: selectedPreset.id });
    setLook(draftLook(saved));
    notify(`${saved.name || 'Her look'} saved with the ${selectedPreset.name} portrait. The chat shows her now.`);
  };

  const tryOn = (item: WardrobeItem) => {
    if (item.paid && !paidAccess) {
      notify(`${item.name} is a paid item. Admin access unlocks it.`);
      return;
    }
    if (item.lane === 'nsfw' && me.lane !== 'nsfw') {
      notify('Switch to the 21+ lane to use this item.');
      return;
    }
    const next = wearing.includes(item.id) ? wearing.filter((id) => id !== item.id) : [...wearing, item.id];
    const updated = setHerStyle({ wearing: next });
    if (updated.wearing.includes(item.id)) {
      notify(`${item.name} is on. The chat GIF shows her in it.`);
    }
  };

  return (
    <div className={`page-scroll her-page view-${view}`}>
      <section className="panel her-head">
        <div>
          <p className="eyebrow">
            <SparkIcon size={13} /> Her · appearance and wardrobe
          </p>
          <h1>Build her. Dress her. Start the scene.</h1>
          <p className="her-lede">
            Preset-only on the public path: every look, outfit and story is made in advance, so a user picks
            from the set instead of inventing a new person. Admin can test the whole board with nothing
            locked. Every subject is 21 or older.
          </p>
          <div className="her-head-chips">
            <span className="chip on">21+ only</span>
            <span className="chip">Preset portraits</span>
            <span className="chip">Covered but spicy = NSFW</span>
            <span className={`chip ${paidAccess ? 'on' : ''}`}>
              {paidAccess ? 'Admin · all free' : 'Paid preview'}
            </span>
          </div>
        </div>
        <div className="her-head-note">
          <strong>{paidAccess ? 'Every lock is open' : 'Some items are paid'}</strong>
          <p>
            {paidAccess
              ? 'The admin session gets every look, item and story with no coin cost.'
              : 'Prices show what Studio Plus will charge. Checkout is not connected in this build.'}
          </p>
        </div>
        <div className="her-lane-row">
          <span className="eyebrow">View mode</span>
          <LaneToggle lane={me.lane} onLane={onLane} />
        </div>
      </section>

      <div className="her-tabs" role="tablist" aria-label="Her sections">
        <button type="button" role="tab" aria-selected={view === 'look'} className={view === 'look' ? 'on' : ''} onClick={() => onView('look')}>
          Her Look
        </button>
        <button type="button" role="tab" aria-selected={view === 'wardrobe'} className={view === 'wardrobe' ? 'on' : ''} onClick={() => onView('wardrobe')}>
          Wardrobe <span>{WARDROBE.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={view === 'stories'} className={view === 'stories' ? 'on' : ''} onClick={() => onView('stories')}>
          All stories <span>{STORIES.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={view === 'story'} className={view === 'story' ? 'on' : ''} onClick={() => onView('story')}>
          Our story
        </button>
      </div>

      {view === 'story' && <OurStory me={me} notify={notify} />}

      {view === 'look' && (
        <div className="look-grid">
          <aside className="panel look-preview">
            <div className="look-preview-art">
              <CardArt
                src={lookGif(selectedPreset.id)}
                fallbackSrc={herImage(selectedPreset.image)}
                alt={`${selectedPreset.name} preset portrait`}
                tone={lookTone(selectedPreset.id)}
                label={selectedPreset.name}
              />
              <span className={`look-hot ${selectedPreset.lane}`}>
                {selectedPreset.lane === 'nsfw' ? '21+ · NSFW' : 'SFW · PRESET'}
              </span>
            </div>
            <h2>{look.name || 'Unnamed'}</h2>
            <p className="look-tagline">
              {selectedPreset.tag}. This is the woman the chat will use. Try on an outfit and her chat GIF
              shows her in it.
            </p>
            <div className="look-facts">
              <span>{look.age}</span>
              <span>{look.body}</span>
              <span>{look.height}</span>
            </div>
            <div className="look-wearing">
              <p className="eyebrow">Wearing now</p>
              {wearingItems.length === 0 ? (
                <p className="look-none">Nothing picked from the wardrobe yet.</p>
              ) : (
                <div className="look-wearing-list">
                  {wearingItems.map((item) => (
                    <span className="chip" key={item.id}>
                      {item.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button className="btn ghost small wide" type="button" onClick={onOpenChat}>
              See her in the chat
            </button>
            <button className="btn primary wide" type="button" onClick={saveLook}>
              {paidAccess ? 'Save this look' : <><LockIcon size={14} /> Save · Studio Plus</>}
            </button>
            <p className="look-cost">
              {paidAccess ? 'Admin · free · no daily limit' : 'Free to preview · save is paid'}
            </p>
          </aside>

          <section className={`panel look-form ${paidAccess ? '' : 'preview-only'}`}>
            <header className="look-form-head">
              <div>
                <p className="eyebrow">The brief</p>
                <h2>What the portrait must show</h2>
              </div>
              {!paidAccess && (
                <span className="chip">
                  <LockIcon size={12} /> Preview
                </span>
              )}
            </header>

            <div className="look-step">
              <span className="look-step-no">1</span>
              <div className="look-step-body">
                <label className="field">
                  <span>Her name</span>
                  <input
                    value={look.name}
                    maxLength={32}
                    onChange={(event) => updateLook({ name: event.target.value })}
                    placeholder="Aaleya"
                  />
                </label>
                <p className="field-help">A short name. No under-21 framing, no school setting, no family relation.</p>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">2</span>
              <div className="look-step-body">
                <p className="look-label">Age band</p>
                <div className="look-chips">
                  {AGES.map((age) => (
                    <button key={age} type="button" className={`chip ${look.age === age ? 'on' : ''}`} onClick={() => updateLook({ age })}>
                      {age}
                    </button>
                  ))}
                </div>
                <p className="field-help">The floor is 21. The server refuses less in the adult lane.</p>

                <p className="look-label">Body</p>
                <div className="look-chips">
                  {BODIES.map((body) => (
                    <button key={body} type="button" className={`chip ${look.body === body ? 'on' : ''}`} onClick={() => updateLook({ body })}>
                      {body}
                    </button>
                  ))}
                </div>

                <p className="look-label">Bust</p>
                <div className="look-chips">
                  {BUSTS.map((bust) => (
                    <button key={bust} type="button" className={`chip ${look.bust === bust ? 'on' : ''}`} onClick={() => updateLook({ bust })}>
                      {bust}
                    </button>
                  ))}
                </div>

                <p className="look-label">Hips</p>
                <div className="look-chips">
                  {HIPS.map((hips) => (
                    <button key={hips} type="button" className={`chip ${look.hips === hips ? 'on' : ''}`} onClick={() => updateLook({ hips })}>
                      {hips}
                    </button>
                  ))}
                </div>

                <p className="look-label">Height</p>
                <div className="look-chips">
                  {HEIGHTS.map((height) => (
                    <button key={height} type="button" className={`chip ${look.height === height ? 'on' : ''}`} onClick={() => updateLook({ height })}>
                      {height}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">3</span>
              <div className="look-step-body">
                <label className="field">
                  <span>Describe her in your words</span>
                  <textarea
                    rows={4}
                    maxLength={600}
                    value={look.description}
                    onChange={(event) => updateLook({ description: event.target.value })}
                    placeholder="Hair, eyes, body, how she talks, what she wears…"
                  />
                </label>
                <p className="field-help">Keep it adult. The server checks this text for under-21 claims before a story starts.</p>
              </div>
            </div>

            <div className="look-step">
              <span className="look-step-no">4</span>
              <div className="look-step-body">
                <p className="look-label">Pre-made portrait</p>
                <div className="look-picker">
                  {allowedLooks.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`look-option ${selectedPreset.id === preset.id ? 'on' : ''}`}
                      onClick={() => updateLook({ portrait: preset.id })}
                      aria-pressed={selectedPreset.id === preset.id}
                    >
                      <CardArt
                        src={lookGif(preset.id)}
                        fallbackSrc={herImage(preset.image)}
                        tone={lookTone(preset.id)}
                        label={preset.name}
                      />
                      <span>{preset.name}</span>
                      {preset.lane === 'nsfw' && <em className="look-option-lane">21+</em>}
                      {selectedPreset.id === preset.id && <CheckIcon size={13} />}
                    </button>
                  ))}
                </div>
                <p className="field-help">
                  These are the only public portraits. A user may not create a new face from free text; admin can test the custom path.
                </p>
              </div>
            </div>

            <div className="look-foot">
              <div className="look-price">
                <strong>{paidAccess ? 'Admin · free' : 'Give · 5'}</strong>
                <span>{paidAccess ? 'No daily limit' : 'Portrait + save · Studio Plus'}</span>
              </div>
              <button className="btn primary" type="button" onClick={saveLook}>
                {paidAccess ? <><SparkIcon size={15} /> Use this portrait</> : <><LockIcon size={14} /> Unlock to use her</>}
              </button>
            </div>
          </section>
        </div>
      )}

      {view === 'wardrobe' && (
        <div className="wardrobe-wrap">
          <section className="panel wardrobe-head">
            <div>
              <p className="eyebrow">Wardrobe</p>
              <h2>One category at a time</h2>
              <p className="her-lede">
                Each screenshot set is split into single items. Covered pieces still go to the NSFW lane when
                they are made to be looked at. The default is NSFW when the call is close.
              </p>
            </div>
            <div className="wardrobe-tools">
              <div className="look-chips">
                <button type="button" className={`chip ${laneFilter === 'all' ? 'on' : ''}`} onClick={() => setLaneFilter('all')}>
                  All shown
                </button>
                <button type="button" className={`chip ${laneFilter === 'sfw' ? 'on' : ''}`} onClick={() => setLaneFilter('sfw')}>
                  SFW
                </button>
                <button
                  type="button"
                  className={`chip ${laneFilter === 'nsfw' ? 'on' : ''}`}
                  onClick={() => setLaneFilter('nsfw')}
                  disabled={me.lane !== 'nsfw'}
                >
                  21+ NSFW
                </button>
              </div>
              {me.lane !== 'nsfw' && <span className="wardrobe-lane-note">Switch to the 21+ lane to see adult items.</span>}
            </div>
          </section>

          <div className="wardrobe-cats" role="group" aria-label="Wardrobe category">
            {CATEGORIES.map((item) => (
              <button key={item} type="button" className={`wardrobe-cat ${category === item ? 'on' : ''}`} onClick={() => setCategory(item)}>
                {item}
                <span>{laneWardrobe.filter((entry) => item === 'All' || entry.category === item).length}</span>
              </button>
            ))}
          </div>

          <div className="wardrobe-grid">
            {visibleWardrobe.map((item) => {
              const isWorn = wearing.includes(item.id);
              const isLocked = item.paid && !paidAccess;
              return (
                <article className={`wardrobe-card ${isWorn ? 'on' : ''} ${isLocked ? 'locked' : ''}`} key={item.id}>
                  <div className="wardrobe-swatch" style={{ '--tone': item.tone } as CSSProperties}>
                    <CardArt
                      className="wardrobe-art"
                      src={wardrobeGif(item.category)}
                      tone={item.tone}
                      label={item.name}
                    />
                    <span className="wardrobe-garment">
                      <svg viewBox="0 0 50 50" width="58" height="58" aria-hidden="true">
                        <GarmentIcon category={item.category} tone={item.tone} />
                      </svg>
                    </span>
                    <span className={`wardrobe-lane ${item.lane}`}>{item.lane === 'nsfw' ? '21+ NSFW' : 'SFW'}</span>
                    {isLocked && (
                      <span className="wardrobe-lock">
                        <LockIcon size={13} />
                      </span>
                    )}
                  </div>
                  <div className="wardrobe-body">
                    <p className="wardrobe-cat-label">{item.category}</p>
                    <h3>{item.name}</h3>
                    <p>{item.blurb}</p>
                    <div className="wardrobe-foot">
                      <span className="wardrobe-price">{isLocked ? 'Give · 10' : item.paid ? 'Admin · free' : 'Free'}</span>
                      <button type="button" className="btn ghost small" onClick={() => tryOn(item)}>
                        {isLocked ? <><LockIcon size={12} /> Locked</> : isWorn ? <><CheckIcon size={12} /> Worn</> : 'Try on'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="panel wardrobe-tray">
            <div>
              <p className="eyebrow">On her now</p>
              <p className="wardrobe-tray-copy">
                {wearingItems.length === 0
                  ? hiddenWorn > 0
                    ? `${hiddenWorn} 21+ item${hiddenWorn === 1 ? '' : 's'} hidden in the safe lane. Pick a safe item to change the chat GIF.`
                    : 'No items yet. Pick an outfit and the chat GIF changes to show her in it.'
                  : `${wearingItems.length} item${wearingItems.length === 1 ? '' : 's'} · ${wearingItems.map((item) => item.name).join(' · ')}${hiddenWorn > 0 ? ` · ${hiddenWorn} 21+ hidden` : ''}`}
              </p>
            </div>
            <div className="wardrobe-tray-actions">
              <span className="chip">{paidAccess ? 'Admin · free' : total === 0 ? 'Free' : `Give · ${total}`}</span>
              <button className="btn ghost small" type="button" onClick={() => setHerStyle({ wearing: [] })} disabled={wearing.length === 0}>
                Clear
              </button>
              <button className="btn ghost small" type="button" onClick={onOpenChat}>
                See her in chat
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'stories' && (
        <div className="story-wrap">
          <section className="panel wardrobe-head">
            <div>
              <p className="eyebrow">All stories</p>
              <h2>Ready-made worlds, 21+ where marked</h2>
              <p className="her-lede">
                Each card starts a real world in the studio with its own lane, logline and look brief. No
                free-text world is needed for a public user.
              </p>
            </div>
            <span className="chip on">{STORIES.filter((story) => story.lane === 'sfw').length} SFW · {STORIES.filter((story) => story.lane === 'nsfw').length} adult</span>
          </section>

          <div className="story-filters" role="group" aria-label="Story filter">
            {([
              ['all', `All ${STORIES.length}`],
              ['sfw', `SFW ${STORIES.filter((story) => story.lane === 'sfw').length}`],
              ['nsfw', `21+ ${STORIES.filter((story) => story.lane === 'nsfw').length}`],
            ] as Array<['all' | Lane, string]>).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`chip ${storyFilter === value ? 'on' : ''}`}
                onClick={() => setStoryFilter(value)}
                aria-pressed={storyFilter === value}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="story-grid">
            {visibleStories.map((story) => {
              const laneOpen = story.lane === 'sfw' || me.lane === 'nsfw';
              const isLocked = story.paid && !paidAccess;
              const canStart = laneOpen && !isLocked;
              return (
                <article className={`story-card ${story.lane} ${isLocked ? 'locked' : ''}`} key={story.id}>
                  <CardArt
                    className="story-art"
                    src={storyGif(story.id)}
                    fallbackSrc={story.image ? `/api/her-images/${story.image}` : null}
                    tone={story.tone}
                    label={story.title}
                  />
                  <span className={`wardrobe-lane ${story.lane}`}>{story.lane === 'nsfw' ? '21+ NSFW' : 'SFW'}</span>
                  {story.fresh && <span className="card-new">NEW</span>}
                  {isLocked && (
                    <span className="wardrobe-lock">
                      <LockIcon size={13} />
                    </span>
                  )}
                  <div className="story-overlay">
                    <p className="story-genre">{story.genre}</p>
                    <h3>{story.title}</h3>
                    <p className="story-blurb">{story.blurb}</p>
                    <div className="story-meta">
                      <span className={`story-heat ${story.heat}`}>{story.heat}</span>
                      <span>{story.paid ? (paidAccess ? 'Admin · free' : 'Give · 20') : 'Free'}</span>
                    </div>
                    <button
                      type="button"
                      className={`btn ${canStart ? 'primary' : 'ghost'} small wide story-start`}
                      disabled={isLocked}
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
                          look: `${look.name || 'Her'}, ${look.age}, ${look.body}, ${look.bust} bust, ${look.hips} hips, ${look.height}. Wearing: ${wearingItems.length ? wearingItems.map((item) => item.name).join(', ') : 'nothing picked from the wardrobe'}. ${look.description} Portrait: ${selectedPreset.name}.`,
                        });
                      }}
                    >
                      {isLocked ? <><LockIcon size={12} /> Paid story</> : !laneOpen ? 'Switch to 21+ lane' : 'Start story'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <p className="studio-fine">
            Stories are presets, not a new world generator. Adult stories keep the 21+ character rule and the
            server text guard. Payment is not connected in this build.
          </p>
        </div>
      )}
    </div>
  );
}
