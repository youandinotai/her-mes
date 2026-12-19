import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Bundle, Lane, Quest, QuestStatus, SceneObject, Shape } from '../types';
import { Markdown } from './Markdown';
import { Scene3D } from './Scene3D';
import { DownloadIcon, PlusIcon, SparkIcon, TrashIcon, XIcon } from './Icons';

type Props = {
  bundle: Bundle;
  lane: Lane;
  accent: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onBundle: (bundle: Bundle) => void;
  onAsk: (text: string) => void;
  notify: (message: string) => void;
};

const SHAPES: Shape[] = ['box', 'sphere', 'cylinder', 'torus', 'cone', 'plane'];
const STATUS_ORDER: QuestStatus[] = ['idea', 'active', 'done'];

export function GameLab({ bundle, lane, accent, selectedId, onSelect, onBundle, onAsk, notify }: Props) {
  const [showQuest, setShowQuest] = useState(false);
  const [showObject, setShowObject] = useState(false);
  const [busy, setBusy] = useState(false);
  const [questDraft, setQuestDraft] = useState({
    title: '',
    act: 'Act I',
    objective: '',
    steps: '',
    reward: '',
    status: 'idea' as QuestStatus,
  });
  const [objectDraft, setObjectDraft] = useState({
    name: '',
    shape: 'box' as Shape,
    color: '#ff8a3d',
    x: '0',
    y: '0.5',
    z: '0',
    scale: '1',
    note: '',
  });

  const selected = bundle.objects.find((object) => object.id === selectedId) || null;
  const [edit, setEdit] = useState({ color: '#ff8a3d', scale: 1, x: 0, y: 0, z: 0 });

  useEffect(() => {
    if (!selected) return;
    setEdit({
      color: selected.color,
      scale: selected.scale,
      x: selected.position[0],
      y: selected.position[1],
      z: selected.position[2],
    });
  }, [selected?.id]);

  const fail = (error: unknown) => notify(error instanceof ApiError ? error.message : 'That change did not save.');

  const addQuest = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.addEntity('quests', bundle.world.id, {
        ...questDraft,
        steps: questDraft.steps.split('\n').map((step) => step.trim()).filter(Boolean),
      });
      onBundle(result.bundle);
      setQuestDraft({ title: '', act: 'Act I', objective: '', steps: '', reward: '', status: 'idea' });
      setShowQuest(false);
      notify('Quest added.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const addObject = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.addEntity<SceneObject>('objects', bundle.world.id, {
        name: objectDraft.name,
        shape: objectDraft.shape,
        color: objectDraft.color,
        x: Number(objectDraft.x),
        y: Number(objectDraft.y),
        z: Number(objectDraft.z),
        scale: Number(objectDraft.scale),
        note: objectDraft.note,
      });
      onBundle(result.bundle);
      onSelect(result.item.id);
      setObjectDraft({ ...objectDraft, name: '', note: '' });
      setShowObject(false);
      notify('Blockout object added.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const applyObject = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    try {
      const result = await api.patchEntity<SceneObject>('objects', selected.id, edit);
      onBundle(result.bundle);
      notify('Object updated.');
    } catch (error) {
      fail(error);
    }
  };

  const removeObject = async (object: SceneObject) => {
    try {
      const result = await api.deleteEntity('objects', object.id);
      if (result.bundle) onBundle(result.bundle);
      if (selectedId === object.id) onSelect(null);
    } catch (error) {
      fail(error);
    }
  };

  const cycleStatus = async (quest: Quest) => {
    const next = STATUS_ORDER[(STATUS_ORDER.indexOf(quest.status) + 1) % STATUS_ORDER.length];
    try {
      const result = await api.patchEntity<Quest>('quests', quest.id, { ...quest, status: next });
      onBundle(result.bundle);
    } catch (error) {
      fail(error);
    }
  };

  const removeQuest = async (quest: Quest) => {
    if (!window.confirm(`Delete quest "${quest.title}"?`)) return;
    try {
      const result = await api.deleteEntity('quests', quest.id);
      if (result.bundle) onBundle(result.bundle);
    } catch (error) {
      fail(error);
    }
  };

  const doc = bundle.world.designDoc;
  const acts = [...new Set(bundle.quests.map((quest) => quest.act))];

  return (
    <div className="page-scroll">
      <section className="panel game-head">
        <div>
          <p className="eyebrow">Game lab · {lane === 'nsfw' ? 'Adult 21+' : 'Safe lane'}</p>
          <h1>Build the playable world</h1>
          <p className="world-logline">
            Quests are playable beats. The blockout is live geometry. The design brief collects both into one
            document you can hand to an engine.
          </p>
        </div>
        <div className="game-head-actions">
          <a className="btn ghost" href={`/api/worlds/${bundle.world.id}/export?format=md`}>
            <DownloadIcon /> Download brief
          </a>
          <button className="btn primary" type="button" onClick={() => onAsk(`Write the game design brief for "${bundle.world.title}" from the current world. Keep it specific and short.`)}>
            <SparkIcon /> Generate with agent
          </button>
        </div>
      </section>

      <div className="game-grid">
        <section className="panel game-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">Quests</p>
              <h2>{bundle.quests.length} beats</h2>
            </div>
            <button className="btn ghost" type="button" onClick={() => setShowQuest((open) => !open)}>
              {showQuest ? <XIcon /> : <PlusIcon />} {showQuest ? 'Close' : 'New quest'}
            </button>
          </header>

          {showQuest && (
            <form className="inline-form" onSubmit={addQuest}>
              <div className="row">
                <label className="field grow">
                  <span>Title</span>
                  <input
                    value={questDraft.title}
                    onChange={(event) => setQuestDraft({ ...questDraft, title: event.target.value })}
                    required
                  />
                </label>
                <label className="field short">
                  <span>Act</span>
                  <input
                    value={questDraft.act}
                    onChange={(event) => setQuestDraft({ ...questDraft, act: event.target.value })}
                  />
                </label>
              </div>
              <label className="field">
                <span>Objective</span>
                <textarea
                  rows={2}
                  value={questDraft.objective}
                  onChange={(event) => setQuestDraft({ ...questDraft, objective: event.target.value })}
                  required
                />
              </label>
              <label className="field">
                <span>Steps, one per line</span>
                <textarea
                  rows={3}
                  value={questDraft.steps}
                  onChange={(event) => setQuestDraft({ ...questDraft, steps: event.target.value })}
                />
              </label>
              <div className="row">
                <label className="field grow">
                  <span>Reward</span>
                  <input
                    value={questDraft.reward}
                    onChange={(event) => setQuestDraft({ ...questDraft, reward: event.target.value })}
                  />
                </label>
                <label className="field short">
                  <span>Status</span>
                  <select
                    value={questDraft.status}
                    onChange={(event) => setQuestDraft({ ...questDraft, status: event.target.value as QuestStatus })}
                  >
                    {STATUS_ORDER.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                </label>
              </div>
              <button className="btn primary" type="submit" disabled={busy}>Add quest</button>
            </form>
          )}

          <div className="quest-list">
            {bundle.quests.length === 0 && <p className="empty-note">No quests yet.</p>}
            {acts.map((act) => (
              <div className="act-group" key={act}>
                <p className="act-label">{act}</p>
                {bundle.quests
                  .filter((quest) => quest.act === act)
                  .map((quest) => (
                    <article className="quest-card" key={quest.id}>
                      <div className="quest-head">
                        <h3>{quest.title}</h3>
                        <button
                          type="button"
                          className={`status-pill ${quest.status}`}
                          onClick={() => cycleStatus(quest)}
                          title="Click to advance status"
                        >
                          {quest.status}
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Delete ${quest.title}`}
                          onClick={() => removeQuest(quest)}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                      <p>{quest.objective}</p>
                      {quest.steps.length > 0 && (
                        <ol className="steps">
                          {quest.steps.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ol>
                      )}
                      {quest.reward && <p className="reward">Reward: {quest.reward}</p>}
                    </article>
                  ))}
              </div>
            ))}
          </div>
        </section>

        <section className="panel blockout-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">3D blockout</p>
              <h2>{bundle.objects.length} nodes</h2>
            </div>
            <div className="head-actions">
              <button className="btn ghost" type="button" onClick={() => setShowObject((open) => !open)}>
                {showObject ? <XIcon /> : <PlusIcon />} {showObject ? 'Close' : 'Add node'}
              </button>
            </div>
          </header>

          <div className="blockout-stage">
            <Scene3D
              objects={bundle.objects}
              characters={bundle.characters}
              accent={accent}
              worldId={bundle.world.id}
              selectedId={selectedId}
              onSelect={onSelect}
            />
            <span className="stage-hint">drag to orbit · click a node</span>
          </div>

          {showObject && (
            <form className="inline-form" onSubmit={addObject}>
              <div className="row">
                <label className="field grow">
                  <span>Name</span>
                  <input
                    value={objectDraft.name}
                    onChange={(event) => setObjectDraft({ ...objectDraft, name: event.target.value })}
                    required
                  />
                </label>
                <label className="field short">
                  <span>Shape</span>
                  <select
                    value={objectDraft.shape}
                    onChange={(event) => setObjectDraft({ ...objectDraft, shape: event.target.value as Shape })}
                  >
                    {SHAPES.map((shape) => (
                      <option key={shape} value={shape}>{shape}</option>
                    ))}
                  </select>
                </label>
                <label className="field colour">
                  <span>Colour</span>
                  <input
                    type="color"
                    value={objectDraft.color}
                    onChange={(event) => setObjectDraft({ ...objectDraft, color: event.target.value })}
                  />
                </label>
              </div>
              <div className="row four">
                {(['x', 'y', 'z', 'scale'] as const).map((axis) => (
                  <label className="field" key={axis}>
                    <span>{axis.toUpperCase()}</span>
                    <input
                      type="number"
                      step="0.1"
                      value={objectDraft[axis]}
                      onChange={(event) => setObjectDraft({ ...objectDraft, [axis]: event.target.value })}
                    />
                  </label>
                ))}
              </div>
              <label className="field">
                <span>Note</span>
                <input
                  value={objectDraft.note}
                  onChange={(event) => setObjectDraft({ ...objectDraft, note: event.target.value })}
                />
              </label>
              <button className="btn primary" type="submit" disabled={busy}>Place node</button>
            </form>
          )}

          {selected && (
            <form className="inspector" onSubmit={applyObject}>
              <p className="eyebrow">Selected node · {selected.shape}</p>
              <h3>{selected.name}</h3>
              <div className="row">
                <label className="field colour">
                  <span>Colour</span>
                  <input
                    type="color"
                    value={edit.color}
                    onChange={(event) => setEdit({ ...edit, color: event.target.value })}
                  />
                </label>
                <label className="field grow">
                  <span>Scale</span>
                  <input
                    type="range"
                    min={0.2}
                    max={3}
                    step={0.05}
                    value={edit.scale}
                    onChange={(event) => setEdit({ ...edit, scale: Number(event.target.value) })}
                  />
                </label>
              </div>
              <div className="row four">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <label className="field" key={axis}>
                    <span>{axis.toUpperCase()}</span>
                    <input
                      type="number"
                      step="0.1"
                      value={edit[axis]}
                      onChange={(event) => setEdit({ ...edit, [axis]: Number(event.target.value) })}
                    />
                  </label>
                ))}
              </div>
              <div className="row">
                <button className="btn primary" type="submit">Apply</button>
                <button type="button" className="btn danger-ghost" onClick={() => removeObject(selected)}>
                  <TrashIcon /> Delete node
                </button>
              </div>
            </form>
          )}

          <div className="node-list">
            {bundle.objects.map((object) => (
              <button
                key={object.id}
                type="button"
                className={`node-row ${selectedId === object.id ? 'on' : ''}`}
                onClick={() => onSelect(selectedId === object.id ? null : object.id)}
              >
                <span className="node-dot" style={{ background: object.color }} />
                <span className="node-name">{object.name}</span>
                <span className="node-meta">{object.shape}</span>
                <span className="node-meta">[{object.position.map((n) => n.toFixed(1)).join(', ')}]</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <section className="panel doc-panel">
        <header className="panel-head">
          <div>
            <p className="eyebrow">Design brief</p>
            <h2>{doc ? 'Generated document' : 'No brief yet'}</h2>
          </div>
          {doc && (
            <div className="head-actions">
              <button
                className="btn ghost"
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(doc).then(() => notify('Brief copied.'));
                }}
              >
                Copy
              </button>
              <a className="btn ghost" href={`/api/worlds/${bundle.world.id}/export?format=md`}>
                <DownloadIcon /> Download
              </a>
            </div>
          )}
        </header>
        {doc ? (
          <Markdown text={doc} />
        ) : (
          <p className="empty-note">
            Her-Me&rsquo;s can collect the lore, cast, quests and 3D nodes into one brief. Use Generate with
            agent, or ask in chat.
          </p>
        )}
      </section>
    </div>
  );
}
