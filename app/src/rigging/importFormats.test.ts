// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RIG_IMPORT_FORMATS,
  TWO_D_IMPORT_FORMATS,
  THREE_D_IMPORT_FORMATS,
  importFormatInfo,
} from './importFormats.ts';

test('import menu follows AIRI order and keeps GLB / glTF', () => {
  assert.deepEqual(RIG_IMPORT_FORMATS.map((format) => format.id), ['live2d', 'vrm', 'spine', 'mmd', 'tachie', 'glb']);
  assert.deepEqual(RIG_IMPORT_FORMATS.map((format) => format.label), ['Live2D', 'VRM', 'Spine', 'MMD', 'Tachie', 'GLB / glTF']);
  const glb = importFormatInfo('glb');
  assert.match(glb.accept, /\.glb/);
  assert.match(glb.accept, /\.gltf/);
  assert.equal(glb.twoDimensional, false);
});

test('format filters split 2D stage formats and 3D rig formats', () => {
  assert.deepEqual(TWO_D_IMPORT_FORMATS.map((format) => format.id), ['live2d', 'spine', 'tachie']);
  assert.deepEqual(THREE_D_IMPORT_FORMATS.map((format) => format.id), ['vrm', 'mmd', 'glb']);
  assert.match(importFormatInfo('vrm').accept, /\.vrm/);
  assert.match(importFormatInfo('mmd').accept, /\.pmx/);
  assert.match(importFormatInfo('tachie').accept, /\.tachie\.zip/);
  assert.throws(() => importFormatInfo('unknown' as never), /unknown import format/i);
});
