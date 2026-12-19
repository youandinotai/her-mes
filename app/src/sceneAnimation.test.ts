// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationClip, Object3D, VectorKeyframeTrack } from 'three';

import { createAnimationController } from './sceneAnimation.ts';

function rigFixture() {
  const root = new Object3D();
  root.name = 'root';
  const wave = new AnimationClip('wave', 1, [
    new VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 2, 0, 0]),
  ]);
  const reach = new AnimationClip('reach', 1, [
    new VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 2, 0]),
  ]);
  return { root, clips: [wave, reach] };
}

test('selected embedded animation advances the real Three.js object', () => {
  const { root, clips } = rigFixture();
  const controller = createAnimationController(root, clips, false);
  controller.select('wave');
  controller.setPlaying(true);
  controller.update(0.5);
  assert.equal(root.position.x, 1);
  controller.dispose();
});

test('switching animation stops the previous clip instead of blending both tracks', () => {
  const { root, clips } = rigFixture();
  const controller = createAnimationController(root, clips, false);
  controller.select('wave');
  controller.setPlaying(true);
  controller.update(0.5);
  controller.select('reach');
  controller.update(0.5);
  assert.equal(root.position.x, 0);
  assert.equal(root.position.y, 1);
  controller.update(0.25);
  assert.equal(root.position.x, 0);
  assert.equal(root.position.y, 1.5);
  controller.dispose();
});

test('pause keeps the rig still and reduced motion allows an explicit play action', () => {
  const paused = rigFixture();
  const pausedController = createAnimationController(paused.root, paused.clips, false);
  pausedController.select('wave');
  pausedController.setPlaying(false);
  pausedController.update(0.5);
  assert.equal(paused.root.position.x, 0);
  pausedController.dispose();

  const reduced = rigFixture();
  const reducedController = createAnimationController(reduced.root, reduced.clips, true);
  reducedController.select('wave');
  reducedController.update(0.5);
  assert.equal(reduced.root.position.x, 0);
  assert.equal(reducedController.getState().playing, false);
  reducedController.setPlaying(true);
  reducedController.update(0.5);
  assert.equal(reduced.root.position.x, 1);
  reducedController.dispose();
});

test('speed, seek, loop, and state controls operate on the selected real clip', () => {
  const { root, clips } = rigFixture();
  const controller = createAnimationController(root, clips, false);
  controller.select('wave');
  controller.setSpeed(2);
  controller.setLoop(false);
  controller.setPlaying(true);
  controller.update(0.25);
  assert.equal(controller.getState().time, 0.5);
  assert.equal(root.position.x, 1);
  controller.seek(1);
  assert.equal(root.position.x, 2);
  assert.equal(controller.getState().duration, 1);
  assert.equal(controller.getState().speed, 2);
  assert.equal(controller.getState().loop, false);
  controller.update(0.5);
  assert.equal(root.position.x, 2);
  assert.equal(controller.getState().time, 1);
  controller.dispose();
});

test('seeking a paused clip renders the requested frame without resuming playback', () => {
  const { root, clips } = rigFixture();
  const controller = createAnimationController(root, clips, false);
  controller.select('wave');
  controller.setPlaying(false);
  controller.seek(0.5);
  assert.equal(root.position.x, 1);
  assert.equal(controller.getState().playing, false);
  controller.update(0.25);
  assert.equal(controller.getState().time, 0.5);
  controller.dispose();
});
