// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';

import { executeRigCommand } from './rigCommands.ts';
import { inspectRig } from './rigModel.ts';
import { createTemplateRig } from './rigOperations.ts';

function source(template = 'human') {
  const root = createTemplateRig(template);
  return { name: template, root, clips: [] };
}

test('the exact Add tail bones prompt creates four real bones transactionally', () => {
  const original = source();
  const before = inspectRig(original.root).bones;
  const result = executeRigCommand(original, 'Add tail bones.', false);
  assert.equal(result.changed, true);
  assert.equal(result.addedBones, 4);
  assert.equal(result.root.getObjectByName('tail_4')?.isBone, true);
  assert.equal(inspectRig(original.root).bones, before);
  assert.match(result.message, /4 tail bones/i);
});

test('bounded tail counts, fingers, templates, and auto-bind map to real operations', () => {
  const tail = executeRigCommand(source(), 'Add a tail with 6 bones', false);
  assert.equal(tail.addedBones, 6);
  const withoutHands = source();
  withoutHands.root.getObjectByName('hand_left')?.removeFromParent();
  withoutHands.root.getObjectByName('hand_right')?.removeFromParent();
  const fingers = executeRigCommand(withoutHands, 'Add individual fingers', false);
  assert.equal(fingers.changed, false);
  assert.match(fingers.message, /no compatible/i);
  const fantasy = executeRigCommand(source(), 'Create a fantasy rig', false);
  assert.equal(fantasy.changed, true);
  assert.ok(fantasy.audit.roles.includes('wingLeft'));
  const bound = executeRigCommand(source(), 'Auto-bind meshes', false);
  assert.equal(bound.changed, false);
  assert.match(bound.message, /no unskinned/i);
});

test('skeleton and motion commands preserve geometry and return explicit UI requests', () => {
  const original = source();
  const before = inspectRig(original.root).bones;
  const shown = executeRigCommand(original, 'Show skeleton', false);
  assert.equal(shown.showSkeleton, true);
  assert.equal(shown.changed, false);
  const hidden = executeRigCommand(original, 'Hide skeleton', true);
  assert.equal(hidden.showSkeleton, false);
  const motion = executeRigCommand(original, 'Play walk', false);
  assert.equal(motion.motionRequest, 'walk');
  assert.equal(inspectRig(original.root).bones, before);
});

test('unsupported and ambiguous prompts do not mutate the source', () => {
  const original = source();
  const before = inspectRig(original.root).bones;
  const result = executeRigCommand(original, 'Make this rig beautiful', false);
  assert.equal(result.changed, false);
  assert.equal(result.addedBones, 0);
  assert.match(result.message, /not supported/i);
  assert.equal(inspectRig(original.root).bones, before);
  assert.equal(original.root.getObjectByName('tail_1'), undefined);
});
