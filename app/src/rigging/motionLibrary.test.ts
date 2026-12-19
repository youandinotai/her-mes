// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationMixer, Bone } from 'three';

import { createMotionClip, MOTION_PRESETS } from './motionLibrary.ts';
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
  assert.equal(new Set(MOTION_PRESETS.map((preset) => preset.family)).size, 16);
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
