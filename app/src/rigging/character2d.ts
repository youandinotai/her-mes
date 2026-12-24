import type { Live2DSummary } from './live2d.ts';
import type { SpineSummary } from './spine.ts';
import type { TachieSummary } from './tachie.ts';

/**
 * A 2D character on the preview stage. Live2D, Spine and Tachie are not Three.js
 * rigs, so they do not replace the Rig Studio `RigSource`; they play in their
 * own overlay inside the preview stage while the 3D scene stays as it is.
 */

export type Character2DKind = 'live2d' | 'spine' | 'tachie';

interface Character2DBase {
  id: string;
  name: string;
  file: File;
}

export type RigCharacter2D =
  | (Character2DBase & { kind: 'live2d'; summary: Live2DSummary })
  | (Character2DBase & { kind: 'spine'; summary: SpineSummary })
  | (Character2DBase & { kind: 'tachie'; summary: TachieSummary });

export const CHARACTER2D_LABELS: Record<Character2DKind, string> = {
  live2d: 'Live2D',
  spine: 'Spine',
  tachie: 'Tachie',
};

let sequence = 0;

export function createCharacter2DId(): string {
  sequence += 1;
  return `character2d-${Date.now().toString(36)}-${sequence}`;
}
