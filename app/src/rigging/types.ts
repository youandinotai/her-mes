import type { AnimationClip, Object3D } from 'three';

export type RigRole =
  | 'root' | 'pelvis' | 'spine' | 'chest' | 'neck' | 'head'
  | 'upperArmLeft' | 'lowerArmLeft' | 'handLeft' | 'fingersLeft'
  | 'upperArmRight' | 'lowerArmRight' | 'handRight' | 'fingersRight'
  | 'upperLegLeft' | 'lowerLegLeft' | 'footLeft'
  | 'upperLegRight' | 'lowerLegRight' | 'footRight'
  | 'tail' | 'wingLeft' | 'wingRight';

export const RIG_ROLES = [
  'root', 'pelvis', 'spine', 'chest', 'neck', 'head',
  'upperArmLeft', 'lowerArmLeft', 'handLeft', 'fingersLeft',
  'upperArmRight', 'lowerArmRight', 'handRight', 'fingersRight',
  'upperLegLeft', 'lowerLegLeft', 'footLeft',
  'upperLegRight', 'lowerLegRight', 'footRight',
  'tail', 'wingLeft', 'wingRight',
] satisfies RigRole[];

export interface RigAudit {
  meshes: number;
  skinnedMeshes: number;
  bones: number;
  skinnedVertices: number;
  clips: number;
  roles: RigRole[];
  errors: string[];
}

export interface RigSource {
  name: string;
  root: Object3D;
  clips: AnimationClip[];
}

export interface RigEditResult {
  root: Object3D;
  addedBones: number;
  createdMeshes: number;
  reboundVertices: number;
  warnings: string[];
}

export interface MotionPreset {
  id: string;
  family: string;
  label: string;
  tempo: number;
  amplitude: number;
  duration: number;
}

export interface RigPlayback {
  animationName: string;
  presetId: string | null;
  playing: boolean;
  speed: number;
  loop: boolean;
}

export interface RigCommandResult extends RigEditResult {
  message: string;
  audit: RigAudit;
  changed: boolean;
  showSkeleton?: boolean;
  motionRequest?: string;
}
