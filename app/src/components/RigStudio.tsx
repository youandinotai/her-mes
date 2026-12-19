import { useMemo, useRef, useState } from 'react';
import { executeRigCommand } from '../rigging/rigCommands';
import { exportRig } from '../rigging/exportRig';
import { cloneRigSource, inspectRig, loadLocalRig } from '../rigging/rigModel';
import { countCompatibleMotions, createMotionClip, MOTION_PRESETS } from '../rigging/motionLibrary';
import {
  createTemplateWorkspace,
  filterMotionPresets,
  groupMotionPresets,
  parseMotionSelection,
  prepareStudioImport,
  resolveMotionRequest,
  startMotionPlayback,
} from '../rigging/rigStudioModel';
import { RIG_ROLES, type MotionPreset, type RigPlayback, type RigSource } from '../rigging/types';

type Props = {
  source: RigSource | null;
  onSource: (source: RigSource, baseline?: boolean) => void;
  onReset: () => void;
  showSkeleton: boolean;
  onShowSkeleton: (visible: boolean) => void;
  playback: RigPlayback;
  onPlayback: (playback: RigPlayback) => void;
  onSeek: (time: number) => void;
  reducedMotion: boolean;
  playbackTime: number;
};

export function RigStudio({
  source,
  onSource,
  onReset,
  showSkeleton,
  onShowSkeleton,
  playback,
  onPlayback,
  onSeek,
  reducedMotion,
  playbackTime,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState('Add tail bones.');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('Local only. Import a GLB or edit the supplied rig.');
  const [busy, setBusy] = useState(false);
  const [editStats, setEditStats] = useState({ addedBones: 0, createdMeshes: 0, reboundVertices: 0 });
  const audit = useMemo(() => source ? inspectRig(source.root) : null, [source]);
  const activePreset = MOTION_PRESETS.find((preset) => preset.id === playback.presetId) ?? null;
  const filtered = useMemo(() => filterMotionPresets(query, activePreset?.id), [query, activePreset?.id]);
  const motionGroups = useMemo(() => groupMotionPresets(filtered), [filtered]);
  const compatibleCount = useMemo(() => source ? countCompatibleMotions(source.root) : 0, [source]);
  const missingRoles = useMemo(() => RIG_ROLES.filter((role) => !audit?.roles.includes(role)), [audit]);
  const activeEmbedded = source?.clips.find((clip) => clip.name === playback.animationName) ?? null;
  const duration = activePreset?.duration ?? activeEmbedded?.duration ?? 0;

  const applyWorkspace = (workspace: ReturnType<typeof prepareStudioImport>, text: string) => {
    onSource(workspace.source, workspace.replaceBaseline);
    onPlayback(workspace.playback);
    onSeek(0);
    if (workspace.replaceBaseline) setEditStats({ addedBones: 0, createdMeshes: 0, reboundVertices: 0 });
    setMessage(text);
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const root = await loadLocalRig(file);
      const workspace = prepareStudioImport(source, root, file.name, playback, reducedMotion);
      applyWorkspace(workspace, workspace.replaceBaseline
        ? `Loaded ${file.name} locally. No file was uploaded.`
        : `Added ${file.name} to the armature. The template Reset baseline is preserved; auto-bind and refine its weights.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The local rig could not be loaded.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const applyTemplate = (kind: 'human' | 'quadruped' | 'fantasy') => {
    const workspace = createTemplateWorkspace(kind, playback, reducedMotion);
    applyWorkspace(workspace, `${workspace.source.name} created locally. Import an unskinned mesh, auto-bind it, then refine the weights.`);
  };

  const runCommand = (command = prompt) => {
    const template = /^(?:create|new|use)(?: a)? (human|quadruped|fantasy)(?: rig| template)?[.!]?$/i.exec(command.trim());
    if (template) {
      applyTemplate(template[1].toLowerCase() as 'human' | 'quadruped' | 'fantasy');
      return;
    }
    if (!source) {
      setMessage('Load a rig or create an armature before running this command.');
      return;
    }
    const currentSource = source;
    const result = executeRigCommand(currentSource, command, showSkeleton);
    if (result.changed) {
      onSource({
        name: `${currentSource.name} · edited`,
        root: result.root,
        clips: currentSource.clips,
      });
      setEditStats((current) => ({
        addedBones: current.addedBones + result.addedBones,
        createdMeshes: current.createdMeshes + result.createdMeshes,
        reboundVertices: current.reboundVertices + result.reboundVertices,
      }));
    }
    if (result.showSkeleton !== undefined) onShowSkeleton(result.showSkeleton);
    if (result.motionRequest) {
      const preset = resolveMotionRequest(result.motionRequest);
      if (preset) {
        const compiled = createMotionClip(result.changed ? result.root : currentSource.root, preset);
        if (compiled.clip) {
          onPlayback(startMotionPlayback(playback, { animationName: '', presetId: preset.id }, reducedMotion));
          onSeek(0);
          setMessage(`${preset.label} applied.${compiled.missing.length ? ` Partial motion; missing: ${compiled.missing.join(', ')}.` : ''}`);
          return;
        }
        setMessage(`Motion needs missing anatomy: ${compiled.missing.join(', ')}.`);
        return;
      }
      setMessage(`Unknown motion: ${result.motionRequest}.`);
      return;
    }
    setMessage(result.message);
  };

  const chooseMotion = (value: string) => {
    const selection = parseMotionSelection(value);
    if (!selection) {
      setMessage('Unknown motion selection.');
      return;
    }
    if (selection.kind === 'preset') {
      if (!source) {
        setMessage('Load a rig or create an armature before choosing a motion.');
        return;
      }
      const preset = MOTION_PRESETS.find((candidate) => candidate.id === selection.id);
      if (source && preset) {
        const compiled = createMotionClip(source.root, preset);
        if (!compiled.clip) {
          setMessage(`This rig is missing: ${compiled.missing.join(', ')}. Add the anatomy or choose another motion.`);
          return;
        }
        setMessage(`${preset.label} applied.${compiled.missing.length ? ` Partial motion; missing: ${compiled.missing.join(', ')}.` : ''}`);
      }
      onPlayback(startMotionPlayback(playback, { presetId: selection.id, animationName: '' }, reducedMotion));
    } else {
      onPlayback(startMotionPlayback(playback, { presetId: null, animationName: selection.name }, reducedMotion));
      setMessage('Embedded motion applied to the live scene.');
    }
    onSeek(0);
  };

  const exportGlb = async () => {
    if (!source) return;
    setBusy(true);
    try {
      const root = cloneRigSource(source.root);
      const selectedClip = activePreset
        ? createMotionClip(root, activePreset).clip ?? undefined
        : activeEmbedded ?? undefined;
      const result = await exportRig(root, selectedClip);
      const blob = new Blob([result], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${source.name.replace(/\.(glb|gltf)$/i, '').replace(/[^a-z0-9_-]+/gi, '-')}-rigged.glb`;
      anchor.click();
      URL.revokeObjectURL(url);
      setMessage('GLB exported locally with the rig and selected generated motion when compatible.');
    } catch (error) {
      setMessage(error instanceof Error ? `Export failed: ${error.message}` : 'Export failed.');
    } finally {
      setBusy(false);
    }
  };

  const selectedValue = activePreset ? `preset:${activePreset.id}` : `embedded:${playback.animationName}`;

  return (
    <section className="panel rig-studio" aria-labelledby="rig-studio-title">
      <header className="panel-head rig-studio-head">
        <div>
          <p className="eyebrow">Rig. Refine. Animate.</p>
          <h2 id="rig-studio-title">Rig Studio</h2>
          <p>Local bones, weights, prompt edits, motion presets, and GLB export.</p>
        </div>
        <div className="rig-head-actions">
          <input ref={fileRef} className="sr-only" type="file" accept=".glb,.gltf" onChange={(event) => void importFile(event.target.files?.[0])} />
          <button className="btn ghost small" type="button" disabled={busy} onClick={() => fileRef.current?.click()}>Import local rig</button>
          <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => void exportGlb()}>Export GLB</button>
          <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => {
            onReset();
            setEditStats({ addedBones: 0, createdMeshes: 0, reboundVertices: 0 });
            setMessage('Restored the current import or template baseline.');
          }}>Reset</button>
        </div>
      </header>

      <div className="rig-workspace">
        <div className="rig-edit-column">
          <div className="rig-audit" aria-label="Rig audit">
            <span><strong>{audit?.bones ?? 0}</strong> bones</span>
            <span><strong>{audit?.skinnedMeshes ?? 0}</strong> skinned meshes</span>
            <span><strong>{audit?.skinnedVertices ?? 0}</strong> weighted vertices</span>
            <span><strong>{audit?.clips ?? 0}</strong> embedded clips</span>
          </div>
          <details className="rig-audit-details">
            <summary>Source, anatomy, and edit history</summary>
            <dl>
              <div><dt>Source</dt><dd>{source?.name ?? 'None'}</dd></div>
              <div><dt>Total meshes</dt><dd>{audit?.meshes ?? 0}</dd></div>
              <div><dt>Detected roles</dt><dd>{audit?.roles.join(', ') || 'None'}</dd></div>
              <div><dt>Missing anatomy</dt><dd>{missingRoles.join(', ') || 'None'}</dd></div>
              <div><dt>Added bones</dt><dd>{editStats.addedBones}</dd></div>
              <div><dt>Auto-bound meshes</dt><dd>{editStats.createdMeshes}</dd></div>
              <div><dt>Rebound vertices</dt><dd>{editStats.reboundVertices}</dd></div>
            </dl>
          </details>
          {audit && audit.errors.length > 0 && <p className="form-error">{audit.errors.join(' ')}</p>}
          <div className="rig-command-actions" aria-label="Create armature">
            <button className="btn ghost small" type="button" disabled={busy} onClick={() => applyTemplate('human')}>Human</button>
            <button className="btn ghost small" type="button" disabled={busy} onClick={() => applyTemplate('quadruped')}>Quadruped</button>
            <button className="btn ghost small" type="button" disabled={busy} onClick={() => applyTemplate('fantasy')}>Fantasy</button>
          </div>
          <form onSubmit={(event) => { event.preventDefault(); runCommand(); }}>
            <label className="field">
              <span>Prompt-edit rig · deterministic local commands</span>
              <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={2} />
            </label>
            <div className="rig-command-actions">
              <button className="btn primary small" type="submit" disabled={busy}>Apply edit</button>
              <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => runCommand('Add tail bones.')}>Add tail</button>
              <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => runCommand('Add individual fingers')}>Individual fingers</button>
              <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => runCommand('Auto-bind meshes')}>Auto-bind</button>
              <button className={`btn ghost small ${showSkeleton ? 'on' : ''}`} type="button" aria-pressed={showSkeleton} onClick={() => onShowSkeleton(!showSkeleton)}>Skeleton</button>
            </div>
          </form>
          <p className="rig-command-help">Try “Add tail bones.”, “Create fantasy rig”, “Add individual fingers”, “Auto-bind meshes”, or “Play walk”.</p>
          <p className="rig-message" role="status">{message}</p>
        </div>

        <div className="rig-motion-column">
          <div className="rig-motion-title">
            <div><span className="eyebrow">Motion library</span><strong>256 real presets</strong></div>
            <span>{filtered.length} shown · {compatibleCount} compatible</span>
          </div>
          <label className="field">
            <span>Search family, tempo, or amplitude</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="walk, dance, 1.8, tail wag…" />
          </label>
          <label className="field">
            <span>Live motion</span>
            <select aria-label="Rig motion" value={selectedValue} onChange={(event) => chooseMotion(event.target.value)}>
              {source && source.clips.length > 0 && (
                <optgroup label="Embedded GLB clips">
                  {source.clips.map((clip) => <option key={clip.name} value={`embedded:${clip.name}`}>{clip.name}</option>)}
                </optgroup>
              )}
              {motionGroups.map((group) => (
                <optgroup key={group.family} label={`${group.family} · ${group.presets.length}`}>
                  {group.presets.map((preset: MotionPreset) => <option key={preset.id} value={`preset:${preset.id}`}>{preset.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="rig-playback-row">
            <button className="btn primary small" type="button" onClick={() => onPlayback({ ...playback, playing: !playback.playing })}>
              {playback.playing ? 'Pause' : 'Play'}
            </button>
            <label className="check"><input type="checkbox" checked={playback.loop} onChange={(event) => onPlayback({ ...playback, loop: event.target.checked })} /> Loop</label>
            <label className="rig-speed">Speed {playback.speed.toFixed(2)}×
              <input aria-label="Animation speed" type="range" min="0.25" max="2" step="0.05" value={playback.speed} onChange={(event) => onPlayback({ ...playback, speed: Number(event.target.value) })} />
            </label>
          </div>
          <label className="field">
            <span>Scrub timeline · {duration.toFixed(2)} seconds</span>
            <input aria-label="Animation timeline" type="range" min="0" max={Math.max(duration, 0.01)} step="0.01" value={Math.min(playbackTime, Math.max(duration, 0.01))} disabled={duration === 0} onChange={(event) => onSeek(Number(event.target.value))} />
          </label>
          <p className="rig-fine-print">Initial auto-weights and procedural presets require artistic refinement. They are not motion capture or a finished realistic character.</p>
        </div>
      </div>
    </section>
  );
}
