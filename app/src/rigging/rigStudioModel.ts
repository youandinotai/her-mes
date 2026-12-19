import { MOTION_PRESETS } from './motionLibrary.ts';
import type { MotionPreset } from './types.ts';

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

export function resolveMotionRequest(request: string): MotionPreset | null {
  const normalized = request.trim().toLowerCase().replace(/\s+/g, ' ');
  const exact = MOTION_PRESETS.find((preset) => preset.id.toLowerCase() === normalized);
  if (exact) return exact;
  const family = MOTION_PRESETS.find((preset) => preset.family.toLowerCase() === normalized.replace(/\s/g, ''));
  return MOTION_PRESETS.find((preset) => preset.family === family?.family && preset.tempo === 1 && preset.amplitude === 0.85) ?? null;
}
