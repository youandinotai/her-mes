import { useEffect, useMemo, useRef, useState } from 'react';
import { executeRigCommand } from '../rigging/rigCommands';
import { createCharacter2DId, type RigCharacter2D } from '../rigging/character2d';
import { exportRig } from '../rigging/exportRig';
import { RIG_IMPORT_FORMATS, type RigImportFormat } from '../rigging/importFormats';
import { inspectLive2DArchive } from '../rigging/live2d';
import { loadMmdRig } from '../rigging/mmdRig';
import { cloneRigSource, inspectRig, loadLocalRig } from '../rigging/rigModel';
import { inspectSpineArchive } from '../rigging/spine';
import { inspectTachieArchive } from '../rigging/tachie';
import { loadVrmRig } from '../rigging/vrmRig';
import { countCompatibleMotions, createMotionClip, MOTION_PRESETS } from '../rigging/motionLibrary';
import {
  createTemplateWorkspace,
  filterMotionPresets,
  groupMotionPresets,
  parseMotionSelection,
  prepareStudioImport,
  resolveMotionRequest,
  startMotionPlayback,
  type RigEditStats,
} from '../rigging/rigStudioModel';
import { RIG_ROLES, type MotionPreset, type RigPlayback, type RigSource } from '../rigging/types';

type Props = {
  source: RigSource | null;
  onSource: (source: RigSource, baseline?: boolean) => void;
  onReset: () => void;
  editStats: RigEditStats;
  onEdit: (delta: RigEditStats) => void;
  showSkeleton: boolean;
  onShowSkeleton: (visible: boolean) => void;
  playback: RigPlayback;
  onPlayback: (playback: RigPlayback) => void;
  onSeek: (time: number) => void;
  reducedMotion: boolean;
  playbackTime: number;
  onCharacter2D: (character: RigCharacter2D | null) => void;
};

function warningSuffix(warnings: string[]): string {
  return warnings.length > 0 ? ` Notes: ${warnings.join(' ')}` : '';
}

export function RigStudio({
  source,
  onSource,
  onReset,
  editStats,
  onEdit,
  showSkeleton,
  onShowSkeleton,
  playback,
  onPlayback,
  onSeek,
  reducedMotion,
  playbackTime,
  onCharacter2D,
}: Props) {
  const importInputs = useRef<Partial<Record<RigImportFormat, HTMLInputElement | null>>>({});
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [prompt, setPrompt] = useState('Add tail bones.');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('Local only. Import a Live2D, VRM, Spine, MMD, Tachie or GLB / glTF model, or edit the supplied rig.');
  const [busy, setBusy] = useState(false);
  const audit = useMemo(() => source ? inspectRig(source.root) : null, [source]);
  const activePreset = MOTION_PRESETS.find((preset) => preset.id === playback.presetId) ?? null;
  const filtered = useMemo(() => filterMotionPresets(query, activePreset?.id), [query, activePreset?.id]);
  const motionGroups = useMemo(() => groupMotionPresets(filtered), [filtered]);
  const compatibleCount = useMemo(() => source ? countCompatibleMotions(source.root) : 0, [source]);
  const missingRoles = useMemo(() => RIG_ROLES.filter((role) => !audit?.roles.includes(role)), [audit]);
  const activeEmbedded = source?.clips.find((clip) => clip.name === playback.animationName) ?? null;
  const duration = activePreset?.duration ?? activeEmbedded?.duration ?? 0;

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const applyWorkspace = (workspace: ReturnType<typeof prepareStudioImport>, text: string) => {
    onSource(workspace.source, workspace.replaceBaseline);
    onPlayback(workspace.playback);
    onSeek(0);
    setMessage(text);
  };

  const importFile = async (format: RigImportFormat, file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      if (format === 'live2d') {
        const summary = await inspectLive2DArchive(file);
        onCharacter2D({ id: createCharacter2DId(), kind: 'live2d', name: file.name, file, summary });
        setMessage(`Live2D model is on the 2D stage: ${summary.motionGroups.length} motion groups, ${summary.expressions.length} expressions. Local only; the 3D rig is unchanged.${warningSuffix(summary.warnings)}`);
        return;
      }
      if (format === 'spine') {
        const summary = await inspectSpineArchive(file);
        onCharacter2D({ id: createCharacter2DId(), kind: 'spine', name: file.name, file, summary });
        const listed = summary.animations.length;
        setMessage(`Spine ${summary.version} model is on the 2D stage${listed > 0 ? ` with ${listed} animation${listed === 1 ? '' : 's'}` : ''}. Local only; the 3D rig is unchanged.${warningSuffix(summary.warnings)}`);
        return;
      }
      if (format === 'tachie') {
        const summary = await inspectTachieArchive(file);
        onCharacter2D({ id: createCharacter2DId(), kind: 'tachie', name: file.name, file, summary });
        setMessage(`Tachie character is on the 2D stage with ${summary.emotions.length} emotion${summary.emotions.length === 1 ? '' : 's'}. Local only; the 3D rig is unchanged.${warningSuffix(summary.warnings)}`);
        return;
      }
      const root = format === 'vrm' ? await loadVrmRig(file) : format === 'mmd' ? await loadMmdRig(file) : await loadLocalRig(file);
      const workspace = prepareStudioImport(source, root, file.name, playback, reducedMotion);
      const kind = format === 'vrm' ? ' as a VRM rig' : format === 'mmd' ? ' as an MMD rig' : '';
      onCharacter2D(null);
      applyWorkspace(workspace, workspace.replaceBaseline
        ? `Loaded ${file.name} locally${kind}. No file was uploaded.`
        : `Added ${file.name} to the armature. The template Reset baseline is preserved; auto-bind and refine its weights.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The local model could not be loaded.');
    } finally {
      setBusy(false);
      const input = importInputs.current[format];
      if (input) input.value = '';
    }
  };

  const chooseFormat = (format: RigImportFormat) => {
    setMenuOpen(false);
    importInputs.current[format]?.click();
  };

  const applyTemplate = (kind: 'human' | 'quadruped' | 'fantasy') => {
    const workspace = createTemplateWorkspace(kind, playback, reducedMotion);
    onCharacter2D(null);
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
      onEdit(result);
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
      anchor.download = `${source.name.replace(/\.(glb|gltf|vrm|pmx|pmd|zip)$/i, '').replace(/[^a-z0-9_-]+/gi, '-')}-rigged.glb`;
      anchor.click();
      URL.revokeObjectURL(url);
      const vrmNote = /\.vrm$/i.test(source.name) ? ' The exporter does not support VRM MToon materials, so they are left out.' : '';
      setMessage(`GLB exported locally with the rig and selected generated motion when compatible.${vrmNote}`);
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
          {RIG_IMPORT_FORMATS.map((format) => (
            <input
              key={format.id}
              ref={(element) => { importInputs.current[format.id] = element; }}
              className="sr-only"
              type="file"
              accept={format.accept}
              data-import-input={format.id}
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void importFile(format.id, event.target.files?.[0])}
            />
          ))}
          <div className="import-menu" ref={menuRef}>
            <button
              className="btn ghost small"
              type="button"
              disabled={busy}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              Import <span aria-hidden="true">▾</span>
            </button>
            {menuOpen && (
              <div className="import-menu-list" role="menu" aria-label="Import model format">
                {RIG_IMPORT_FORMATS.map((format) => (
                  <button
                    key={format.id}
                    className="import-menu-item"
                    type="button"
                    role="menuitem"
                    data-format={format.id}
                    onClick={() => chooseFormat(format.id)}
                  >
                    <strong>{format.label}</strong>
                    <span>{format.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => void exportGlb()}>Export GLB</button>
          <button className="btn ghost small" type="button" disabled={!source || busy} onClick={() => {
            onReset();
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
