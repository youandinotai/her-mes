// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createAnimationController } from './sceneAnimation.ts';
import { createSceneCharacter } from './sceneRig.ts';
import { createMotionClip, MOTION_PRESETS } from './rigging/motionLibrary.ts';
import { createTemplateRig } from './rigging/rigOperations.ts';

test('scene labels wrap a rig without renaming its animation-target bones', () => {
  const source = createTemplateRig('human');
  const preset = MOTION_PRESETS.find((candidate) => candidate.family === 'idle');
  const { clip } = createMotionClip(source, preset);
  const figure = createSceneCharacter(source, 'Rigged character: Test');
  const root = figure.getObjectByName('root');
  assert.ok(root);
  assert.equal(figure.name, 'Rigged character: Test');
  assert.notEqual(root.name, figure.name);

  const before = root.quaternion.toArray();
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
  const controller = createAnimationController(figure, [clip], false);
  let animated: number[];
  try {
    controller.select(clip.name);
    controller.update(clip.duration / 4);
    animated = root.quaternion.toArray();
  } finally {
    controller.dispose();
    console.warn = originalWarn;
  }
  assert.deepEqual(warnings.filter((warning) => warning.includes('No target node found')), []);
  assert.notDeepEqual(animated, before);
});
