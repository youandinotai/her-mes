import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { api, ApiError } from '../api';
import type { BackdropPhoto, DiaryEntry, DiaryState, Me, StoryState, StoryMilestone } from '../types';
import { BrainIcon, CheckIcon, RefreshIcon, SparkIcon, TrashIcon, XIcon } from './Icons';

type Props = {
  me: Me;
  notify: (message: string) => void;
};

type Backdrop = {
  imageUrl: string;
  photographer: string;
  photographerUrl: string;
  pageUrl: string;
  provider: string;
  accent: string;
};

const BACKDROP_KEY = 'hm_our_story_backdrop';
const DEFAULT_QUERY = 'cozy evening lights';

const FACT_LABEL: Record<string, string> = {
  preference: 'Likes',
  boundary: 'Limit',
  promise: 'Promise',
  memory: 'Memory',
  other: 'Note',
};

const TRIGGER_LABEL: Record<string, string> = {
  always: 'Every run',
  important: 'Important',
  'third-skip': 'After 3 skips',
};

function loadBackdrop(): Backdrop | null {
  try {
    const raw = localStorage.getItem(BACKDROP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Backdrop>;
    if (typeof parsed.imageUrl !== 'string' || !/^https?:\/\//.test(parsed.imageUrl)) return null;
    return {
      imageUrl: parsed.imageUrl,
      photographer: typeof parsed.photographer === 'string' ? parsed.photographer : '',
      photographerUrl: typeof parsed.photographerUrl === 'string' ? parsed.photographerUrl : '',
      pageUrl: typeof parsed.pageUrl === 'string' ? parsed.pageUrl : '',
      provider: typeof parsed.provider === 'string' ? parsed.provider : '',
      accent: typeof parsed.accent === 'string' ? parsed.accent : '#3a2340',
    };
  } catch {
    return null;
  }
}

function saveBackdrop(backdrop: Backdrop | null) {
  try {
    if (backdrop) localStorage.setItem(BACKDROP_KEY, JSON.stringify(backdrop));
    else localStorage.removeItem(BACKDROP_KEY);
  } catch {
    /* storage is optional; the backdrop still shows for this session */
  }
}

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' }).toUpperCase();
}

function longDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

function safeProviderName(provider: string): string {
  return provider === 'unsplash' ? 'Unsplash' : 'Pexels';
}

function MilestoneCard({ milestone }: { milestone: StoryMilestone }) {
  return (
    <div className={`milestone ${milestone.current ? 'current' : ''}`}>
      <span className="milestone-rail" aria-hidden="true">
        <span className="milestone-dot" />
      </span>
      <article className="milestone-card">
        <time className="milestone-date" dateTime={milestone.date}>
          {milestone.current ? 'Today' : shortDate(milestone.date)}
        </time>
        <strong className="milestone-label">{milestone.label}</strong>
        {milestone.detail && <p className="milestone-detail">{milestone.detail}</p>}
      </article>
    </div>
  );
}

export function OurStory({ me, notify }: Props) {
  const [story, setStory] = useState<StoryState | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [backdrop, setBackdrop] = useState<Backdrop | null>(loadBackdrop);
  const [showBackdrop, setShowBackdrop] = useState(false);
  const [query, setQuery] = useState(DEFAULT_QUERY);
  const [photos, setPhotos] = useState<BackdropPhoto[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [diary, setDiary] = useState<DiaryState | null>(null);
  const [forgetting, setForgetting] = useState('');
  const remembersRef = useRef<HTMLElement | null>(null);
  const laneRef = useRef(me.lane);
  laneRef.current = me.lane;

  const load = useCallback(async () => {
    const requestedLane = laneRef.current;
    setLoading(true);
    try {
      const next = await api.story();
      if (laneRef.current !== requestedLane) return;
      setStory(next);
      setError('');
    } catch (err) {
      if (laneRef.current !== requestedLane) return;
      setError(err instanceof ApiError ? err.message : 'Your story could not be loaded.');
    } finally {
      if (laneRef.current === requestedLane) setLoading(false);
    }
  }, []);

  // Reload when the lane changes, and drop anything loaded for the other lane
  // first so adult-lane memories never stay on screen in the safe lane.
  useEffect(() => {
    setStory(null);
    setDiary(null);
    setError('');
    setPhotos([]);
    setSearchNote('');
    setShowAll(false);
    setShowBackdrop(false);
    void load();
  }, [me.lane, load]);

  useEffect(() => {
    if (!showAll) return;
    const requestedLane = laneRef.current;
    api
      .diary()
      .then((result) => {
        if (laneRef.current === requestedLane) setDiary(result);
      })
      .catch(() => {
        if (laneRef.current === requestedLane) setDiary(null);
      });
  }, [showAll]);

  useEffect(() => {
    if (!showAll) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowAll(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAll]);

  const stockReady = Boolean(story?.stock?.pexels || story?.stock?.unsplash);
  // Stock photos are a hosted service, so the adult lane never offers them.
  const canBackdrop = me.lane !== 'nsfw';
  const facts = story?.facts || [];
  const milestones = useMemo(() => {
    const rows = story?.milestones || [];
    const ordered = rows.filter((row) => row.kind !== 'today');
    const today = rows.find((row) => row.kind === 'today');
    return today ? [...ordered, today] : ordered;
  }, [story]);
  const shownFacts = facts.slice(0, 8);
  const moments = useMemo(
    () => (story?.milestones || []).filter((row) => row.kind === 'important').slice(-6).reverse(),
    [story],
  );

  const searchPhotos = async () => {
    const text = query.trim();
    if (!text || searching) return;
    setSearching(true);
    setSearchNote('');
    try {
      const result = await api.backdrops(text);
      setPhotos(result.photos);
      if (result.photos.length === 0) setSearchNote('No photos matched that search. Try other words.');
    } catch (err) {
      setPhotos([]);
      setSearchNote(err instanceof ApiError ? err.message : 'The photo search did not answer.');
    } finally {
      setSearching(false);
    }
  };

  const pickBackdrop = (photo: BackdropPhoto) => {
    const next: Backdrop = {
      imageUrl: photo.imageUrl,
      photographer: photo.photographer,
      photographerUrl: photo.photographerUrl,
      pageUrl: photo.pageUrl,
      provider: photo.provider,
      accent: photo.accent,
    };
    setBackdrop(next);
    saveBackdrop(next);
    notify(`Backdrop set. Photo by ${photo.photographer || 'a stock photographer'} on ${safeProviderName(photo.provider)}.`);
  };

  const clearBackdrop = () => {
    setBackdrop(null);
    saveBackdrop(null);
    notify('Backdrop removed.');
  };

  const forget = async (id: string) => {
    if (forgetting) return;
    const requestedLane = laneRef.current;
    setForgetting(id);
    try {
      const next = await api.forgetFact(id);
      if (laneRef.current === requestedLane) setStory(next);
      notify('Forgotten. She will not bring it up again.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'The memory was not forgotten.');
    } finally {
      setForgetting('');
    }
  };

  // The saved backdrop is a hosted stock photo, so it is never shown or
  // fetched while the adult lane is active.
  const activeBackdrop = canBackdrop ? backdrop : null;
  const headerStyle = activeBackdrop
    ? ({
        '--story-accent': activeBackdrop.accent,
        backgroundImage: `linear-gradient(100deg, rgba(22, 8, 18, 0.94) 0%, rgba(22, 8, 18, 0.72) 48%, rgba(22, 8, 18, 0.28) 100%), url("${activeBackdrop.imageUrl.replace(/"/g, '%22')}")`,
      } as CSSProperties)
    : undefined;

  return (
    <div className="story-page">
      <section className={`panel our-story-head ${activeBackdrop ? 'has-backdrop' : ''}`} style={headerStyle}>
        <div className="our-story-head-copy">
          <p className="eyebrow">US</p>
          <h1>Our story</h1>
          <p className="our-story-lede">Everything you did together, from the first day.</p>
          {activeBackdrop && (
            <p className="backdrop-credit">
              Photo by{' '}
              {activeBackdrop.photographerUrl ? (
                <a href={activeBackdrop.photographerUrl} target="_blank" rel="noreferrer noopener">
                  {activeBackdrop.photographer || 'photographer'}
                </a>
              ) : (
                activeBackdrop.photographer || 'photographer'
              )}{' '}
              on {activeBackdrop.pageUrl ? (
                <a href={activeBackdrop.pageUrl} target="_blank" rel="noreferrer noopener">
                  {safeProviderName(activeBackdrop.provider)}
                </a>
              ) : (
                safeProviderName(activeBackdrop.provider)
              )}
            </p>
          )}
        </div>
        <div className="our-story-head-actions">
          <button
            className="btn ghost small"
            type="button"
            onClick={() => remembersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            Our story →
          </button>
          {canBackdrop && (
            <button
              className={`btn ghost small ${showBackdrop ? 'on' : ''}`}
              type="button"
              aria-expanded={showBackdrop}
              onClick={() => setShowBackdrop((open) => !open)}
            >
              Backdrop
            </button>
          )}
          <button className="btn ghost small" type="button" onClick={() => void load()} disabled={loading}>
            <RefreshIcon /> {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </section>

      {error && <p className="settings-copy local-judge-warn">{error}</p>}

      {showBackdrop && canBackdrop && (
        <section className="panel backdrop-panel">
          <header className="backdrop-head">
            <div>
              <p className="eyebrow">Safe lane · stock photos</p>
              <h2>Backdrop for your story</h2>
              <p className="our-story-fine">
                Search a stock photo service for a header background. These photos are safe-lane only and never
                touch the adult lane.
              </p>
            </div>
            {backdrop && (
              <button className="btn ghost small" type="button" onClick={clearBackdrop}>
                Remove backdrop
              </button>
            )}
          </header>
          {!stockReady && (
            <p className="settings-copy local-judge-warn">
              No stock photo key is set on the server. Add PEXELS_API_KEY (or UNSPLASH_ACCESS_KEY) to the studio
              env and restart the server to turn on photo search.
            </p>
          )}
          <form
            className="backdrop-search"
            onSubmit={(event) => {
              event.preventDefault();
              void searchPhotos();
            }}
          >
            <label className="field grow">
              <span>What should the backdrop feel like?</span>
              <input
                value={query}
                maxLength={80}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="cozy evening lights"
              />
            </label>
            <button className="btn primary small" type="submit" disabled={searching || !query.trim()}>
              {searching ? 'Searching…' : 'Find photos'}
            </button>
          </form>
          {searchNote && <p className="settings-copy local-judge-warn">{searchNote}</p>}
          {photos.length > 0 && (
            <div className="backdrop-grid">
              {photos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  className={`backdrop-option ${backdrop?.imageUrl === photo.imageUrl ? 'on' : ''}`}
                  onClick={() => pickBackdrop(photo)}
                  aria-pressed={backdrop?.imageUrl === photo.imageUrl}
                  title={photo.alt}
                >
                  <img src={photo.thumbUrl} alt={photo.alt} loading="lazy" />
                  <span>
                    {photo.photographer || 'Stock photo'} · {safeProviderName(photo.provider)}
                  </span>
                  {backdrop?.imageUrl === photo.imageUrl && (
                    <em className="backdrop-check">
                      <CheckIcon size={12} /> In use
                    </em>
                  )}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="panel our-story-timeline" aria-label="Your story timeline">
        <div className="milestone-row">
          {milestones.map((milestone) => (
            <MilestoneCard key={milestone.id} milestone={milestone} />
          ))}
        </div>
      </section>

      <section className="panel remembers-panel" ref={remembersRef}>
        <header className="remembers-head">
          <div>
            <h2>What she remembers about you</h2>
            <p className="our-story-fine">
              Kept from your chats after each run. {facts.length === 1 ? '1 memory' : `${facts.length} memories`}.
            </p>
          </div>
          <BrainIcon size={20} />
        </header>

        {story && shownFacts.length === 0 && (
          <p className="remembers-empty">
            Nothing yet. Open a world in Studio and send her a chat message. She remembers what matters after the
            run, then it shows here.
          </p>
        )}

        {shownFacts.length > 0 && (
          <ul className="remembers-list">
            {shownFacts.map((fact) => (
              <li className="remember-chip" key={fact.id} title={FACT_LABEL[fact.kind] || 'Note'}>
                {fact.text}
              </li>
            ))}
          </ul>
        )}

        <div className="remembers-foot">
          <button className="btn primary small" type="button" onClick={() => setShowAll(true)} disabled={!story}>
            See everything she knows →
          </button>
          {facts.length > shownFacts.length && (
            <span className="our-story-fine">+{facts.length - shownFacts.length} more memories</span>
          )}
        </div>
      </section>

      <section className="panel story-moments-panel">
        <header className="remembers-head">
          <div>
            <p className="eyebrow">Her diary</p>
            <h2>Moments she wrote down</h2>
            <p className="our-story-fine">
              {me.admin
                ? 'Soul Memory diary entries made by the main agent model. Admin sees every moment.'
                : 'Soul Memory diary entries made by the main agent model.'}
            </p>
          </div>
          <SparkIcon size={18} />
        </header>
        {moments.length === 0 ? (
          <p className="remembers-empty">
            No milestone moments yet. In Setup → Soul Memory, choose “Diary meaningful only” so she writes when
            something important happens, like a fight, a confession or a promise.
          </p>
        ) : (
          <div className="story-moment-list">
            {moments.map((milestone) => (
              <article className="story-moment" key={milestone.id}>
                <header>
                  <span className="chip on">{milestone.label}</span>
                  <time dateTime={milestone.date}>{longDate(milestone.date)}</time>
                </header>
                <p>{milestone.detail}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      {showAll && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setShowAll(false)}>
          <section
            className="modal panel knows-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Everything she knows"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="modal-head">
              <div>
                <p className="eyebrow">Soul Memory</p>
                <h2>Everything she knows</h2>
                <p className="our-story-fine">
                  {facts.length === 1 ? '1 remembered fact' : `${facts.length} remembered facts`} · safe lane
                  shows safe memories only
                </p>
              </div>
              <button className="icon-btn" type="button" aria-label="Close" onClick={() => setShowAll(false)}>
                <XIcon size={16} />
              </button>
            </header>

            <div className="knows-scroll">
              <h3>What she remembers about you</h3>
              {facts.length === 0 ? (
                <p className="remembers-empty">Nothing remembered yet.</p>
              ) : (
                <ul className="knows-facts">
                  {facts.map((fact) => (
                    <li key={fact.id}>
                      <span className="chip on">{FACT_LABEL[fact.kind] || 'Note'}</span>
                      <p>{fact.text}</p>
                      <span className="knows-meta">
                        {longDate(fact.createdAt)}
                        {fact.worldTitle ? ` · ${fact.worldTitle}` : ''}
                      </span>
                      {me.admin && (
                        <button
                          className="btn danger-ghost small"
                          type="button"
                          onClick={() => void forget(fact.id)}
                          disabled={forgetting === fact.id}
                        >
                          <TrashIcon size={12} /> {forgetting === fact.id ? 'Forgetting…' : 'Forget'}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <h3>Her diary</h3>
              {!diary || diary.entries.length === 0 ? (
                <p className="remembers-empty">
                  {diary ? 'No diary entries yet.' : 'The diary could not be loaded.'}
                </p>
              ) : (
                <div className="knows-diary">
                  {diary.entries.map((entry: DiaryEntry) => (
                    <article key={entry.id}>
                      <header>
                        <span className="chip">{TRIGGER_LABEL[entry.trigger] || entry.trigger}</span>
                        <strong>{entry.worldTitle}</strong>
                        <time dateTime={entry.createdAt}>{longDate(entry.createdAt)}</time>
                      </header>
                      <p>{entry.text}</p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
