// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterMotionPresets, parseMotionSelection, resolveMotionRequest } from './rigStudioModel.ts';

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

test('motion selection preserves the complete embedded clip name', () => {
  assert.deepEqual(parseMotionSelection('embedded:wave'), { kind: 'embedded', name: 'wave' });
  assert.deepEqual(parseMotionSelection('preset:walk-1-0.85'), { kind: 'preset', id: 'walk-1-0.85' });
  assert.equal(parseMotionSelection('unknown:wave'), null);
});
