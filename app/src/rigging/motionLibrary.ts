import {
  AnimationClip,
  Euler,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
} from 'three';
import { findRoleBones } from './rigModel.ts';
import type { MotionPreset, RigRole } from './types.ts';

type Channel = { role: RigRole; axis: 'x' | 'y' | 'z'; amount: number; phase?: number };
type Family = { label: string; duration: number; channels: Channel[] };

const FAMILIES: Record<string, Family> = {
  idle: { label: 'Idle', duration: 4, channels: [
    { role: 'root', axis: 'y', amount: 0.025 },
    { role: 'head', axis: 'x', amount: 0.035, phase: 0.8 },
  ] },
  walk: { label: 'Walk', duration: 1.2, channels: [
    { role: 'upperLegLeft', axis: 'x', amount: 0.55 },
    { role: 'upperLegRight', axis: 'x', amount: -0.55 },
    { role: 'lowerLegLeft', axis: 'x', amount: 0.45, phase: 1.2 },
    { role: 'lowerLegRight', axis: 'x', amount: -0.45, phase: 1.2 },
  ] },
  run: { label: 'Run', duration: 0.8, channels: [
    { role: 'upperLegLeft', axis: 'x', amount: 0.85 },
    { role: 'upperLegRight', axis: 'x', amount: -0.85 },
    { role: 'lowerLegLeft', axis: 'x', amount: 0.8, phase: 1 },
    { role: 'lowerLegRight', axis: 'x', amount: -0.8, phase: 1 },
  ] },
  wave: { label: 'Wave', duration: 1.6, channels: [
    { role: 'upperArmRight', axis: 'z', amount: -0.65 },
    { role: 'fingersRight', axis: 'z', amount: 0.35, phase: 0.5 },
  ] },
  reach: { label: 'Reach', duration: 1.8, channels: [
    { role: 'upperArmRight', axis: 'z', amount: -0.8 },
    { role: 'lowerArmRight', axis: 'z', amount: -0.35, phase: 0.4 },
  ] },
  shrug: { label: 'Shrug', duration: 1.5, channels: [
    { role: 'upperArmLeft', axis: 'z', amount: 0.35 },
    { role: 'upperArmRight', axis: 'z', amount: -0.35 },
  ] },
  listen: { label: 'Listen', duration: 2.4, channels: [
    { role: 'head', axis: 'z', amount: 0.16 },
    { role: 'head', axis: 'y', amount: 0.08, phase: 1.1 },
  ] },
  decline: { label: 'Decline', duration: 1.4, channels: [
    { role: 'head', axis: 'y', amount: 0.32 },
  ] },
  dance: { label: 'Dance', duration: 1.6, channels: [
    { role: 'root', axis: 'y', amount: 0.25 },
    { role: 'chest', axis: 'z', amount: 0.18, phase: 0.5 },
    { role: 'upperArmLeft', axis: 'z', amount: 0.65, phase: 1 },
    { role: 'upperArmRight', axis: 'z', amount: -0.65, phase: 1 },
  ] },
  bow: { label: 'Bow', duration: 2, channels: [
    { role: 'spine', axis: 'x', amount: 0.35 },
    { role: 'chest', axis: 'x', amount: 0.25, phase: 0.2 },
  ] },
  jump: { label: 'Jump', duration: 1.1, channels: [
    { role: 'root', axis: 'x', amount: 0.12 },
    { role: 'upperLegLeft', axis: 'x', amount: -0.55, phase: 0.4 },
    { role: 'upperLegRight', axis: 'x', amount: -0.55, phase: 0.4 },
  ] },
  sit: { label: 'Sit', duration: 2.2, channels: [
    { role: 'pelvis', axis: 'x', amount: -0.18 },
    { role: 'upperLegLeft', axis: 'x', amount: -0.8 },
    { role: 'upperLegRight', axis: 'x', amount: -0.8 },
  ] },
  turn: { label: 'Turn', duration: 2, channels: [
    { role: 'root', axis: 'y', amount: Math.PI },
  ] },
  sneak: { label: 'Sneak', duration: 1.8, channels: [
    { role: 'spine', axis: 'x', amount: 0.25 },
    { role: 'upperLegLeft', axis: 'x', amount: 0.4, phase: 0.3 },
    { role: 'upperLegRight', axis: 'x', amount: -0.4, phase: 0.3 },
  ] },
  fly: { label: 'Fly', duration: 1.3, channels: [
    { role: 'wingLeft', axis: 'z', amount: 0.75 },
    { role: 'wingRight', axis: 'z', amount: -0.75 },
  ] },
  tailWag: { label: 'Tail wag', duration: 1.1, channels: [
    { role: 'tail', axis: 'y', amount: 0.55 },
  ] },
};

const TEMPOS = [0.65, 1, 1.35, 1.8];
const AMPLITUDES = [0.5, 0.85, 1.2, 1.6];

export const MOTION_PRESETS: MotionPreset[] = Object.entries(FAMILIES).flatMap(
  ([family, definition]) => TEMPOS.flatMap((tempo) => AMPLITUDES.map((amplitude) => ({
    id: `${family}-${tempo}-${amplitude}`,
    family,
    label: `${definition.label} · ${tempo}× tempo · ${amplitude}× amplitude`,
    tempo,
    amplitude,
    duration: definition.duration / tempo,
  }))),
);

export function createMotionClip(
  root: Object3D,
  preset: MotionPreset,
): { clip: AnimationClip | null; missing: RigRole[] } {
  const definition = FAMILIES[preset.family];
  if (!definition) return { clip: null, missing: [] };
  const roles = findRoleBones(root);
  const required = [...new Set(definition.channels.map((channel) => channel.role))];
  const missing = required.filter((role) => !roles.has(role));
  if (missing.length > 0) return { clip: null, missing };

  const tracks: QuaternionKeyframeTrack[] = [];
  for (const role of required) {
    const target = roles.get(role)?.[0];
    if (!target) continue;
    const channels = definition.channels.filter((channel) => channel.role === role);
    const times: number[] = [];
    const values: number[] = [];
    const rest = target.quaternion.clone();
    for (let step = 0; step <= 16; step += 1) {
      const progress = step / 16;
      const angle = progress * Math.PI * 2;
      const euler = new Euler();
      for (const channel of channels) {
        euler[channel.axis] += Math.sin(angle + (channel.phase ?? 0)) * channel.amount * preset.amplitude;
      }
      const quaternion = rest.clone().multiply(new Quaternion().setFromEuler(euler));
      times.push(progress * preset.duration);
      values.push(...quaternion.toArray());
    }
    tracks.push(new QuaternionKeyframeTrack(`${target.name}.quaternion`, times, values));
  }
  return {
    clip: new AnimationClip(preset.id, preset.duration, tracks),
    missing: [],
  };
}
