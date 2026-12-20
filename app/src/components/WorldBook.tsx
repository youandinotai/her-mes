import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Bundle, Lane, LoreKind } from '../types';
import { castGif, worldGif } from '../cardArt';
import { CardArt } from './CardArt';
import { DownloadIcon, PlusIcon, TrashIcon, XIcon } from './Icons';
import { LocationMediaGallery } from './LocationMediaGallery';
import { LocationMediaImport } from './LocationMediaImport';
import { NarrationButton } from './NarrationButton';

type Props = {
  bundle: Bundle;
  lane: Lane;
  admin: boolean;
  reducedMotion: boolean;
  onBundle: (bundle: Bundle) => void;
  notify: (message: string) => void;
};

const KINDS: Array<{ value: LoreKind | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'lore', label: 'Lore' },
  { value: 'faction', label: 'Factions' },
  { value: 'location', label: 'Places' },
  { value: 'item', label: 'Items' },
  { value: 'event', label: 'Events' },
];

export function WorldBook({ bundle, lane, admin, reducedMotion, onBundle, notify }: Props) {
  const { world } = bundle;
  const [filter, setFilter] = useState<LoreKind | 'all'>('all');
  const [editingWorld, setEditingWorld] = useState(false);
  const [worldDraft, setWorldDraft] = useState({
    title: world.title,
    genre: world.genre,
    logline: world.logline,
  });
  const [showLore, setShowLore] = useState(false);
  const [loreDraft, setLoreDraft] = useState({
    kind: 'lore' as LoreKind,
    title: '',
    body: '',
    tags: '',
  });
  const [showCast, setShowCast] = useState(false);
  const [expandedLore, setExpandedLore] = useState<Record<string, boolean>>({});
  const [castDraft, setCastDraft] = useState({
    name: '',
    age: '29',
    role: '',
    summary: '',
    traits: '',
    color: '#ff8a3d',
  });
  const [busy, setBusy] = useState(false);

  const fail = (error: unknown) => {
    notify(error instanceof ApiError ? error.message : 'That change did not save.');
  };

  const saveWorld = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const result = await api.patchWorld(world.id, worldDraft);
      onBundle({ ...bundle, world: result.world });
      setEditingWorld(false);
      notify('World details saved.');
    } catch (error) {
      fail(error);
    }
  };

  const addLore = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.addEntity('lore', world.id, {
        kind: loreDraft.kind,
        title: loreDraft.title,
        body: loreDraft.body,
        tags: loreDraft.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      });
      onBundle(result.bundle);
      setLoreDraft({ kind: loreDraft.kind, title: '', body: '', tags: '' });
      setShowLore(false);
      notify('Lore entry added.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const addCharacter = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.addEntity('characters', world.id, {
        name: castDraft.name,
        age: Number(castDraft.age),
        role: castDraft.role,
        summary: castDraft.summary,
        traits: castDraft.traits.split(',').map((tag) => tag.trim()).filter(Boolean),
        color: castDraft.color,
      });
      onBundle(result.bundle);
      setCastDraft({ name: '', age: '29', role: '', summary: '', traits: '', color: '#ff8a3d' });
      setShowCast(false);
      notify('Character added.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (kind: 'lore' | 'characters', id: string, label: string) => {
    if (!window.confirm(`Delete "${label}"? This cannot be undone.`)) return;
    try {
      const result = await api.deleteEntity(kind, id);
      if (result.bundle) onBundle(result.bundle);
      notify('Deleted.');
    } catch (error) {
      fail(error);
    }
  };

  const removeWorld = async () => {
    if (!window.confirm(`Delete the whole world "${world.title}"? Lore, cast, quests and 3D objects go too.`)) {
      return;
    }
    try {
      await api.deleteWorld(world.id);
      window.location.reload();
    } catch (error) {
      fail(error);
    }
  };

  const entries = filter === 'all' ? bundle.lore : bundle.lore.filter((entry) => entry.kind === filter);

  return (
    <div className="page-scroll">
      <section className="world-hero panel">
        <div className="world-hero-main">
          <p className="eyebrow">
            World book · {world.lane === 'nsfw' ? 'Adult 21+' : 'Safe for work'} · {bundle.lore.length} entries
          </p>
          <h1>{world.title}</h1>
          <p className="world-logline">{world.logline || 'No logline yet. Ask Her-Me’s to write one.'}</p>
          <p className="world-genre">{world.genre || 'Genre unset'}</p>
        </div>
        <div className="world-hero-cover">
          <CardArt
            className="world-cover-art"
            src={worldGif(world.title)}
            tone="#1c2a30"
            label={world.title}
            eager
          />
          <span className="world-cover-tag">
            {world.lane === 'nsfw' ? '21+ · live world art' : 'Live world art'}
          </span>
        </div>
        <div className="world-hero-actions">
          <a className="btn ghost" href={`/api/worlds/${world.id}/export?format=md`}>
            <DownloadIcon /> Design brief
          </a>
          <a className="btn ghost" href={`/api/worlds/${world.id}/export?format=json`}>
            <DownloadIcon /> World JSON
          </a>
          <button className="btn ghost" type="button" onClick={() => setEditingWorld((open) => !open)}>
            Edit details
          </button>
          <button className="btn danger-ghost" type="button" onClick={removeWorld}>
            <TrashIcon /> Delete world
          </button>
        </div>
      </section>

      {editingWorld && (
        <form className="edit-strip panel" onSubmit={saveWorld}>
          <label className="field">
            <span>Title</span>
            <input
              value={worldDraft.title}
              onChange={(event) => setWorldDraft({ ...worldDraft, title: event.target.value })}
              required
            />
          </label>
          <label className="field">
            <span>Genre</span>
            <input
              value={worldDraft.genre}
              onChange={(event) => setWorldDraft({ ...worldDraft, genre: event.target.value })}
            />
          </label>
          <label className="field grow">
            <span>Logline</span>
            <input
              value={worldDraft.logline}
              onChange={(event) => setWorldDraft({ ...worldDraft, logline: event.target.value })}
            />
          </label>
          <button className="btn primary" type="submit">Save</button>
        </form>
      )}

      <div className="book-grid">
        <section className="panel book-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">Lore</p>
              <h2>{bundle.lore.length} entries</h2>
            </div>
            <button className="btn ghost" type="button" onClick={() => setShowLore((open) => !open)}>
              {showLore ? <XIcon /> : <PlusIcon />} {showLore ? 'Close' : 'New entry'}
            </button>
          </header>

          {showLore && (
            <form className="inline-form" onSubmit={addLore}>
              <div className="row">
                <label className="field">
                  <span>Kind</span>
                  <select
                    value={loreDraft.kind}
                    onChange={(event) => setLoreDraft({ ...loreDraft, kind: event.target.value as LoreKind })}
                  >
                    {KINDS.filter((kind) => kind.value !== 'all').map((kind) => (
                      <option key={kind.value} value={kind.value}>{kind.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field grow">
                  <span>Title</span>
                  <input
                    value={loreDraft.title}
                    onChange={(event) => setLoreDraft({ ...loreDraft, title: event.target.value })}
                    required
                  />
                </label>
              </div>
              <label className="field">
                <span>Body</span>
                <textarea
                  rows={3}
                  value={loreDraft.body}
                  onChange={(event) => setLoreDraft({ ...loreDraft, body: event.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span>Tags, comma separated</span>
                <input
                  value={loreDraft.tags}
                  onChange={(event) => setLoreDraft({ ...loreDraft, tags: event.target.value })}
                />
              </label>
              <button className="btn primary" type="submit" disabled={busy}>Add entry</button>
            </form>
          )}

          <div className="chips">
            {KINDS.map((kind) => (
              <button
                key={kind.value}
                type="button"
                className={`chip ${filter === kind.value ? 'on' : ''}`}
                onClick={() => setFilter(kind.value)}
              >
                {kind.label}
                <span>
                  {kind.value === 'all'
                    ? bundle.lore.length
                    : bundle.lore.filter((entry) => entry.kind === kind.value).length}
                </span>
              </button>
            ))}
          </div>

          <div className="lore-list">
            {entries.length === 0 && <p className="empty-note">Nothing here yet.</p>}
            {entries.map((entry) => {
              const open = Boolean(expandedLore[entry.id]);
              const long = entry.body.length > 120;
              return (
                <article className={`lore-card ${open ? 'expanded' : ''}`} key={entry.id}>
                  <div className="lore-art">
                    <CardArt
                      className="lore-art-bg"
                      src={worldGif(world.title)}
                      tone="#1c2a30"
                      label={entry.title}
                    />
                    <span className="kind-tag">{entry.kind}</span>
                    <h3>{entry.title}</h3>
                  </div>
                  {entry.kind === 'location' && (
                    <>
                      <LocationMediaGallery entry={entry} reducedMotion={reducedMotion} />
                      {admin && <LocationMediaImport location={entry} onBundle={onBundle} notify={notify} />}
                    </>
                  )}
                  <div className="lore-body">
                    <p>{entry.body}</p>
                    {entry.tags.length > 0 && (
                      <div className="tag-row">
                        {entry.tags.map((tag) => (
                          <span className="tag" key={tag}>{tag}</span>
                        ))}
                      </div>
                    )}
                    <div className="lore-foot">
                      {long && (
                        <button
                          type="button"
                          className="lore-more"
                          aria-expanded={open}
                          onClick={() =>
                            setExpandedLore((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                          }
                        >
                          {open ? 'Show less' : 'Read more'}
                        </button>
                      )}
                      <NarrationButton
                        worldId={world.id}
                        lane={lane}
                        entityKind="lore"
                        entityId={entry.id}
                        label={entry.title}
                        onError={notify}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Delete ${entry.title}`}
                        onClick={() => remove('lore', entry.id, entry.title)}
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section className="panel book-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">Cast</p>
              <h2>{bundle.characters.length} people</h2>
            </div>
            <button className="btn ghost" type="button" onClick={() => setShowCast((open) => !open)}>
              {showCast ? <XIcon /> : <PlusIcon />} {showCast ? 'Close' : 'New character'}
            </button>
          </header>

          {showCast && (
            <form className="inline-form" onSubmit={addCharacter}>
              <div className="row">
                <label className="field grow">
                  <span>Name</span>
                  <input
                    value={castDraft.name}
                    onChange={(event) => setCastDraft({ ...castDraft, name: event.target.value })}
                    required
                  />
                </label>
                <label className="field short">
                  <span>Age</span>
                  <input
                    type="number"
                    min={lane === 'nsfw' ? 21 : 18}
                    max={120}
                    value={castDraft.age}
                    onChange={(event) => setCastDraft({ ...castDraft, age: event.target.value })}
                    required
                  />
                </label>
              </div>
              <div className="row">
                <label className="field grow">
                  <span>Role</span>
                  <input
                    value={castDraft.role}
                    onChange={(event) => setCastDraft({ ...castDraft, role: event.target.value })}
                  />
                </label>
                <label className="field short">
                  <span>Colour</span>
                  <input
                    type="color"
                    value={castDraft.color}
                    onChange={(event) => setCastDraft({ ...castDraft, color: event.target.value })}
                  />
                </label>
              </div>
              <label className="field">
                <span>Summary</span>
                <textarea
                  rows={3}
                  value={castDraft.summary}
                  onChange={(event) => setCastDraft({ ...castDraft, summary: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Traits, comma separated</span>
                <input
                  value={castDraft.traits}
                  onChange={(event) => setCastDraft({ ...castDraft, traits: event.target.value })}
                />
              </label>
              <button className="btn primary" type="submit" disabled={busy}>Add character</button>
            </form>
          )}

          <div className="cast-list">
            {bundle.characters.length === 0 && <p className="empty-note">No cast yet.</p>}
            {bundle.characters.map((character) => (
              <article className="cast-card" key={character.id}>
                <div className="cast-art">
                  <CardArt
                    className="cast-art-bg"
                    src={castGif(character.name)}
                    tone={character.color || '#7a6a3a'}
                    label={character.name}
                  />
                  <button
                    type="button"
                    className="icon-btn cast-del"
                    aria-label={`Delete ${character.name}`}
                    onClick={() => remove('characters', character.id, character.name)}
                  >
                    <TrashIcon />
                  </button>
                  <div className="cast-art-foot">
                    <h3>{character.name}</h3>
                    <span className={`age-pill ${character.age < 21 ? 'warn' : ''}`}>{character.age}</span>
                  </div>
                </div>
                <div className="cast-body">
                  <div className="cast-name-row">
                    <p className="cast-role">{character.role || 'Role open'}</p>
                    <NarrationButton
                      worldId={world.id}
                      lane={lane}
                      entityKind="characters"
                      entityId={character.id}
                      label={character.name}
                      onError={notify}
                    />
                  </div>
                  <p>{character.summary}</p>
                  {character.traits.length > 0 && (
                    <div className="tag-row">
                      {character.traits.map((trait) => (
                        <span className="tag" key={trait}>{trait}</span>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
