// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { filterMotionPresets, groupMotionPresets, parseMotionSelection, resolveMotionRequest, startMotionPlayback } from './rigStudioModel.ts';
import * as studioModel from './rigStudioModel.ts';
import { createTemplateRig } from './rigOperations.ts';

test('motion search covers all presets and matches family, tempo, and amplitude', () => {
  assert.equal(filterMotionPresets('').length, 256);
  assert.equal(filterMotionPresets('walk').length, 16);
  assert.ok(filterMotionPresets('1.8').every((preset) => preset.tempo === 1.8));
  assert.ok(filterMotionPresets('tail wag').every((preset) => preset.family === 'tailWag'));
  assert.equal(filterMotionPresets('not-a-motion').length, 0);
});

test('motion search keeps the active selection visible outside the filtered family', () => {
  const visible = filterMotionPresets('walk', 'idle-1-0.85');
  assert.equal(visible[0]?.id, 'idle-1-0.85');
  assert.equal(visible.filter((preset) => preset.family === 'walk').length, 16);
});

test('local play commands resolve exact ids and family defaults without guessing', () => {
  assert.equal(resolveMotionRequest('walk')?.id, 'walk-1-0.85');
  assert.equal(resolveMotionRequest('dance-1.8-1.6')?.family, 'dance');
  assert.equal(resolveMotionRequest('not-a-motion'), null);
});

test('motion presets remain grouped by family after searching', () => {
  const groups = groupMotionPresets(filterMotionPresets('walk'));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].family, 'walk');
  assert.equal(groups[0].presets.length, 16);
  assert.equal(groupMotionPresets(filterMotionPresets('')).length, 16);
});

test('automatic motion actions respect reduced motion without blocking explicit play', () => {
  const current = { animationName: 'wave', presetId: null, playing: false, speed: 1, loop: true };
  assert.equal(startMotionPlayback(current, { presetId: 'walk-1-0.85', animationName: '' }, true).playing, false);
  assert.equal(startMotionPlayback(current, { presetId: 'walk-1-0.85', animationName: '' }, false).playing, true);
  assert.deepEqual(startMotionPlayback(current, { presetId: null, animationName: 'listen' }, true), {
    animationName: 'listen', presetId: null, playing: false, speed: 1, loop: true,
  });
});

test('motion selection preserves the complete embedded clip name', () => {
  assert.deepEqual(parseMotionSelection('embedded:wave'), { kind: 'embedded', name: 'wave' });
  assert.deepEqual(parseMotionSelection('preset:walk-1-0.85'), { kind: 'preset', id: 'walk-1-0.85' });
  assert.equal(parseMotionSelection('unknown:wave'), null);
});

test('ordinary imports replace the baseline but template mesh imports preserve it', () => {
  assert.equal(typeof studioModel.prepareStudioImport, 'function');
  const template = { name: 'Human armature', root: createTemplateRig('human'), clips: [] };
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 1, 0, 0, 2, 0], 3));
  const imported = new Mesh(geometry, new MeshBasicMaterial());
  imported.name = 'local-body';
  const playback = { animationName: '', presetId: 'idle-1-0.85', playing: false, speed: 1.25, loop: false };

  const appended = studioModel.prepareStudioImport(template, imported, 'body.glb', playback, true);
  assert.equal(appended.replaceBaseline, false);
  assert.equal(template.root.getObjectByName('local-body'), undefined);
  assert.notEqual(appended.source.root, template.root);
  assert.notEqual(appended.source.root, imported);
  assert.equal(appended.source.name, 'Human armature · body.glb');
  assert.equal(appended.playback.playing, false);
  assert.equal(appended.playback.presetId, 'idle-1-0.85');
  assert.equal(appended.playback.speed, 1.25);
  assert.equal(appended.playback.loop, false);
  assert.ok(appended.source.root.getObjectByName('local-body'));

  const ordinary = { name: 'Existing mesh', root: new Mesh(geometry.clone(), new MeshBasicMaterial()), clips: [] };
  const replacement = studioModel.prepareStudioImport(ordinary, imported, 'body.glb', playback, false);
  assert.equal(replacement.replaceBaseline, true);
  assert.equal(replacement.source.root, imported);
  assert.equal(replacement.source.name, 'body.glb');
  assert.equal(replacement.playback.playing, true);
});

test('template workspace actions establish a reset baseline without reduced-motion autoplay', () => {
  assert.equal(typeof studioModel.createTemplateWorkspace, 'function');
  const playback = { animationName: 'wave', presetId: null, playing: true, speed: 1.5, loop: false };
  const result = studioModel.createTemplateWorkspace('quadruped', playback, true);
  assert.equal(result.replaceBaseline, true);
  assert.equal(result.source.name, 'Quadruped armature');
  assert.equal(result.source.clips.length, 0);
  assert.equal(result.playback.presetId, 'idle-1-0.85');
  assert.equal(result.playback.animationName, '');
  assert.equal(result.playback.playing, false);
  assert.equal(result.playback.speed, 1.5);
  assert.equal(result.playback.loop, false);
});

test('edit history accumulates edits and survives append imports and Studio remounts', () => {
  const empty = studioModel.emptyRigEditStats();
  const first = studioModel.transitionRigEditStats(empty, {
    type: 'edit',
    delta: { addedBones: 4, createdMeshes: 1, reboundVertices: 20 },
  });
  const second = studioModel.transitionRigEditStats(first, {
    type: 'edit',
    delta: { addedBones: 15, createdMeshes: 2, reboundVertices: 30 },
  });
  assert.deepEqual(second, { addedBones: 19, createdMeshes: 3, reboundVertices: 50 });
  const appended = studioModel.transitionRigEditStats(second, { type: 'append' });
  assert.equal(appended, second);
  const remounted = studioModel.transitionRigEditStats(appended, { type: 'remount' });
  assert.equal(remounted, second);
  assert.deepEqual(remounted, { addedBones: 19, createdMeshes: 3, reboundVertices: 50 });
});

test('edit history clears only for replacement baselines and Reset', () => {
  const edited = {
    addedBones: 19,
    createdMeshes: 3,
    reboundVertices: 50,
  };
  assert.deepEqual(
    studioModel.transitionRigEditStats(edited, { type: 'replace' }),
    { addedBones: 0, createdMeshes: 0, reboundVertices: 0 },
  );
  assert.deepEqual(
    studioModel.transitionRigEditStats(edited, { type: 'reset' }),
    { addedBones: 0, createdMeshes: 0, reboundVertices: 0 },
  );
});
