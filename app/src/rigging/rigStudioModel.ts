import type { Object3D } from 'three';
import { MOTION_PRESETS } from './motionLibrary.ts';
import { createTemplateRig, prepareRigImport } from './rigOperations.ts';
import type { MotionPreset, RigPlayback, RigSource } from './types.ts';

export type RigEditStats = {
  addedBones: number;
  createdMeshes: number;
  reboundVertices: number;
};

export type RigEditStatsAction =
  | { type: 'replace' | 'append' | 'reset' | 'remount' }
  | { type: 'edit'; delta: RigEditStats };

export function emptyRigEditStats(): RigEditStats {
  return { addedBones: 0, createdMeshes: 0, reboundVertices: 0 };
}

export function transitionRigEditStats(
  current: RigEditStats,
  action: RigEditStatsAction,
): RigEditStats {
  if (action.type === 'edit') {
    return {
      addedBones: current.addedBones + action.delta.addedBones,
      createdMeshes: current.createdMeshes + action.delta.createdMeshes,
      reboundVertices: current.reboundVertices + action.delta.reboundVertices,
    };
  }
  if (action.type === 'replace' || action.type === 'reset') return emptyRigEditStats();
  return current;
}

export function filterMotionPresets(query: string, selectedId?: string | null): MotionPreset[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length === 0 ? MOTION_PRESETS : MOTION_PRESETS.filter((preset) => {
    const haystack = `${preset.id} ${preset.family} ${preset.label}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  const selected = MOTION_PRESETS.find((preset) => preset.id === selectedId);
  return selected && !matches.includes(selected) ? [selected, ...matches] : matches;
}

export function parseMotionSelection(value: string):
  | { kind: 'preset'; id: string }
  | { kind: 'embedded'; name: string }
  | null {
  if (value.startsWith('preset:')) return { kind: 'preset', id: value.slice(7) };
  if (value.startsWith('embedded:')) return { kind: 'embedded', name: value.slice(9) };
  return null;
}

export function groupMotionPresets(presets: MotionPreset[]): Array<{ family: string; presets: MotionPreset[] }> {
  const groups = new Map<string, MotionPreset[]>();
  for (const preset of presets) {
    const family = groups.get(preset.family) ?? [];
    family.push(preset);
    groups.set(preset.family, family);
  }
  return [...groups].map(([family, familyPresets]) => ({ family, presets: familyPresets }));
}

export function startMotionPlayback(
  playback: RigPlayback,
  selection: { presetId: string | null; animationName: string },
  reducedMotion: boolean,
): RigPlayback {
  return { ...playback, ...selection, playing: !reducedMotion };
}

export type StudioImport = {
  source: RigSource;
  playback: RigPlayback;
  replaceBaseline: boolean;
};

export function prepareStudioImport(
  current: RigSource | null,
  imported: Object3D,
  name: string,
  playback: RigPlayback,
  reducedMotion: boolean,
): StudioImport {
  const root = prepareRigImport(current?.root ?? null, imported);
  const appended = root !== imported;
  const clips = root.animations ?? [];
  const preserveSelection = appended && Boolean(playback.presetId || playback.animationName);
  const selection = preserveSelection
    ? { presetId: playback.presetId, animationName: playback.animationName }
    : { presetId: null, animationName: clips[0]?.name ?? '' };
  return {
    source: {
      name: appended && current ? `${current.name} · ${name}` : name,
      root,
      clips,
    },
    playback: startMotionPlayback(playback, selection, reducedMotion),
    replaceBaseline: !appended,
  };
}

export function createTemplateWorkspace(
  kind: 'human' | 'quadruped' | 'fantasy',
  playback: RigPlayback,
  reducedMotion: boolean,
): StudioImport {
  const root = createTemplateRig(kind);
  return {
    source: { name: `${kind[0].toUpperCase()}${kind.slice(1)} armature`, root, clips: [] },
    playback: startMotionPlayback(playback, { presetId: 'idle-1-0.85', animationName: '' }, reducedMotion),
    replaceBaseline: true,
  };
}

export function resolveMotionRequest(request: string): MotionPreset | null {
  const normalized = request.trim().toLowerCase().replace(/\s+/g, ' ');
  const exact = MOTION_PRESETS.find((preset) => preset.id.toLowerCase() === normalized);
  if (exact) return exact;
  const family = MOTION_PRESETS.find((preset) => preset.family.toLowerCase() === normalized.replace(/\s/g, ''));
  return MOTION_PRESETS.find((preset) => preset.family === family?.family && preset.tempo === 1 && preset.amplitude === 0.85) ?? null;
}
