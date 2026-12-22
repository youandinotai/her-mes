// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  DEFAULT_SCENERY_SETTINGS,
  SCENERY_PRESETS,
  applyScenery,
  loadScenerySettings,
  saveScenerySettings,
  shouldAutoOrbit,
} from './scenery.ts';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test('four distinct scenery presets apply real environment, floor, and light changes without replacing the world', () => {
  const backgrounds = new Set<string>();
  for (const preset of SCENERY_PRESETS) {
    const scene = new THREE.Scene();
    const world = new THREE.Group();
    world.name = 'World cast and objects';
    scene.add(world);
    const handle = applyScenery(scene, { ...DEFAULT_SCENERY_SETTINGS, preset: preset.id });

    assert.equal(scene.children.includes(world), true);
    assert.equal(scene.children.includes(handle.root), true);
    assert.ok(scene.background instanceof THREE.Color);
    assert.ok(scene.fog instanceof THREE.Fog);
    backgrounds.add((scene.background as THREE.Color).getHexString());
    assert.equal(scene.fog.color.getHex(), preset.fog.color);
    assert.equal(handle.floor.material.color.getHex(), preset.floor.color);
    assert.equal(handle.key.color.getHex(), preset.lighting.key.color);
    assert.equal(handle.fill.color.getHex(), preset.lighting.fill.color);
    assert.equal(handle.rim.color.getHex(), preset.lighting.rim.color);
    assert.ok(handle.dressing.children.length > 0, `${preset.label} needs local set dressing`);
    handle.dispose();
    assert.equal(scene.children.includes(world), true);
    assert.equal(scene.children.includes(handle.root), false);
  }
  assert.deepEqual(SCENERY_PRESETS.map((preset) => preset.label), [
    'Control room',
    'Night observatory',
    'Forest clearing',
    'Desert ruins',
  ]);
  assert.equal(backgrounds.size, 4);
});

test('grid visibility changes without rebuilding scenery and disposal restores prior environment', () => {
  const scene = new THREE.Scene();
  const originalBackground = new THREE.Color(0x123456);
  const originalFog = new THREE.Fog(0x123456, 4, 20);
  scene.background = originalBackground;
  scene.fog = originalFog;
  const handle = applyScenery(scene, { ...DEFAULT_SCENERY_SETTINGS, grid: true });
  const root = handle.root;
  assert.equal(handle.grid.visible, true);
  handle.setGridVisible(false);
  assert.equal(handle.grid.visible, false);
  assert.equal(handle.root, root);
  handle.dispose();
  assert.equal(scene.background, originalBackground);
  assert.equal(scene.fog, originalFog);
});

test('automatic orbit requires both the owner setting and reduced-motion permission', () => {
  assert.equal(shouldAutoOrbit({ ...DEFAULT_SCENERY_SETTINGS, autoOrbit: true }, false), true);
  assert.equal(shouldAutoOrbit({ ...DEFAULT_SCENERY_SETTINGS, autoOrbit: false }, false), false);
  assert.equal(shouldAutoOrbit({ ...DEFAULT_SCENERY_SETTINGS, autoOrbit: true }, true), false);
});

test('scenery settings persist separately per world and corrupt values fail closed to defaults', () => {
  const storage = memoryStorage();
  const forest = { preset: 'forest-clearing', grid: false, autoOrbit: false } as const;
  saveScenerySettings('world-a', forest, storage);
  saveScenerySettings('world-b', { preset: 'desert-ruins', grid: true, autoOrbit: true }, storage);
  assert.deepEqual(loadScenerySettings('world-a', storage), forest);
  assert.equal(loadScenerySettings('world-b', storage).preset, 'desert-ruins');
  assert.deepEqual(loadScenerySettings('missing', storage), DEFAULT_SCENERY_SETTINGS);

  storage.setItem('hm_scenery_corrupt', '{not json');
  assert.deepEqual(loadScenerySettings('corrupt', storage), DEFAULT_SCENERY_SETTINGS);
  storage.setItem('hm_scenery_invalid', JSON.stringify({ preset: 'unknown', grid: 'yes', autoOrbit: 1 }));
  assert.deepEqual(loadScenerySettings('invalid', storage), DEFAULT_SCENERY_SETTINGS);
});
