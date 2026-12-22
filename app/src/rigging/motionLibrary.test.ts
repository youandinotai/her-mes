// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationMixer, Bone, Group } from 'three';

import { createMotionClip, MOTION_PRESETS } from './motionLibrary.ts';
import * as motionLibrary from './motionLibrary.ts';
import { createTemplateRig } from './rigOperations.ts';

function suppliedRigAliases() {
  const root = new Bone();
  root.name = 'figure';
  const right = new Bone();
  right.name = 'arm_right';
  const fingers = new Bone();
  fingers.name = 'fingers_right';
  const head = new Bone();
  head.name = 'head';
  root.add(right, head);
  right.add(fingers);
  return root;
}

test('motion catalog contains exactly 256 distinct real preset definitions', () => {
  assert.equal(MOTION_PRESETS.length, 256);
  assert.equal(new Set(MOTION_PRESETS.map((preset) => preset.id)).size, 256);
  assert.deepEqual([...new Set(MOTION_PRESETS.map((preset) => preset.family))].sort(), [
    'bow', 'dance', 'decline', 'fly', 'idle', 'jump', 'listen', 'quadrupedGait',
    'reach', 'run', 'shrug', 'sneak', 'tailWag', 'turn', 'walk', 'wave',
  ].sort());
  for (const preset of MOTION_PRESETS) {
    assert.ok(preset.duration > 0);
    assert.ok(preset.label.length > preset.family.length);
  }
});

test('every preset compiles to real tracks on a complete fantasy rig', () => {
  const root = createTemplateRig('fantasy');
  for (const preset of MOTION_PRESETS) {
    const result = createMotionClip(root, preset);
    assert.deepEqual(result.missing, [], preset.id);
    assert.ok(result.clip && result.clip.tracks.length > 0, preset.id);
    assert.ok(result.clip.duration > 0, preset.id);
  }
});

test('supplied rig aliases support wave but honestly reject missing leg anatomy', () => {
  const root = suppliedRigAliases();
  const wave = MOTION_PRESETS.find((preset) => preset.family === 'wave');
  const walk = MOTION_PRESETS.find((preset) => preset.family === 'walk');
  const waveResult = createMotionClip(root, wave);
  assert.ok(waveResult.clip);
  assert.ok(waveResult.clip.tracks.some((track) => track.name.includes('arm_right')));
  const walkResult = createMotionClip(root, walk);
  assert.equal(walkResult.clip, null);
  assert.ok(walkResult.missing.includes('upperLegLeft'));
  assert.ok(walkResult.missing.includes('lowerLegRight'));
});

test('partial rigs compile available tracks and report missing roles separately', () => {
  const root = suppliedRigAliases();
  root.getObjectByName('fingers_right')?.removeFromParent();
  const preset = MOTION_PRESETS.find((candidate) => candidate.family === 'wave');
  const result = createMotionClip(root, preset);
  assert.ok(result.clip);
  assert.ok(result.clip.tracks.some((track) => track.name.includes('arm_right')));
  assert.deepEqual(result.missing, ['fingersRight']);
});

test('compatibility counts measure playable presets rather than search results', () => {
  const partial = suppliedRigAliases();
  const compatible = motionLibrary.countCompatibleMotions(partial);
  assert.ok(compatible > 0);
  assert.ok(compatible < MOTION_PRESETS.length);
  assert.equal(motionLibrary.countCompatibleMotions(createTemplateRig('fantasy')), 256);
  assert.equal(motionLibrary.countCompatibleMotions(new Bone()), 0);
});

test('a role with multiple bones animates every articulated segment', () => {
  const root = new Group();
  const tailRoot = new Bone();
  tailRoot.name = 'tail_1';
  const tailTip = new Bone();
  tailTip.name = 'tail_2';
  tailRoot.add(tailTip);
  root.add(tailRoot);
  const preset = MOTION_PRESETS.find((candidate) => candidate.id === 'tailWag-1-0.85');
  const compiled = createMotionClip(root, preset);
  assert.deepEqual(compiled.clip.tracks.map((track) => track.name).sort(), ['tail_1.quaternion', 'tail_2.quaternion']);
});

test('fantasy fly clips include both generated secondary wing joints', () => {
  const root = createTemplateRig('fantasy');
  const preset = MOTION_PRESETS.find((candidate) => candidate.id === 'fly-1-0.85');
  const compiled = createMotionClip(root, preset);
  assert.deepEqual(compiled.clip.tracks.map((track) => track.name).sort(), [
    'wing_left.quaternion',
    'wing_left_2.quaternion',
    'wing_right.quaternion',
    'wing_right_2.quaternion',
  ]);
});

test('generated quaternion tracks deform the actual target bone', () => {
  const root = suppliedRigAliases();
  const preset = MOTION_PRESETS.find((candidate) => candidate.family === 'wave');
  const { clip } = createMotionClip(root, preset);
  const bone = root.getObjectByName('arm_right');
  const before = bone.quaternion.toArray();
  const mixer = new AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.play();
  mixer.update(clip.duration / 4);
  assert.notDeepEqual(bone.quaternion.toArray(), before);
  mixer.stopAllAction();
});
