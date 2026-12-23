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

test('each preset builds a sky dome, layered dressing, and shadow-casting lights', () => {
  const dressingCounts = new Set<number>();
  for (const preset of SCENERY_PRESETS) {
    const scene = new THREE.Scene();
    const handle = applyScenery(scene, { ...DEFAULT_SCENERY_SETTINGS, preset: preset.id });
    const dome = handle.backdrop.getObjectByName(`Sky dome: ${preset.label}`);
    assert.ok(dome, `${preset.label} needs a sky dome`);
    assert.equal((dome as THREE.Mesh).geometry.getAttribute('color') !== undefined, true);
    const stars = handle.backdrop.getObjectByName('Local star field');
    if (preset.id === 'control-room') assert.equal(stars, undefined, 'the indoor control room has no star field');
    else assert.ok(stars instanceof THREE.Points, `${preset.label} needs a star field`);
    assert.ok(handle.dressing.children.length >= 24, `${preset.label} needs layered dressing`);
    let casters = 0;
    handle.dressing.traverse((child) => { if ((child as THREE.Mesh).isMesh && (child as THREE.Mesh).castShadow) casters += 1; });
    assert.ok(casters >= 8, `${preset.label} needs shadow-casting props`);
    assert.equal(handle.key.castShadow, true);
    assert.equal(handle.key.shadow.mapSize.x, 2048);
    assert.equal(handle.key.shadow.camera.right, 20);
    assert.equal(handle.key.shadow.camera.far, 60);
    assert.equal(handle.floor.receiveShadow, true);
    const distantProp = handle.dressing.getObjectByName('Distant ridge 1')
      ?? handle.dressing.getObjectByName('Distant hills 1')
      ?? handle.dressing.getObjectByName('Dune 1');
    if (distantProp) assert.equal((distantProp as THREE.Mesh).castShadow, false, `${preset.label} distant props stay out of the shadow pass`);
    const atmosphere = handle.dressing.getObjectByName('Ground mist')
      ?? handle.dressing.getObjectByName('Night haze')
      ?? handle.dressing.getObjectByName('Dust haze')
      ?? handle.dressing.getObjectByName('Ceiling status halo');
    assert.ok(atmosphere !== undefined, `${preset.label} needs an atmosphere layer`);
    dressingCounts.add(handle.dressing.children.length);
    handle.dispose();
  }
  assert.equal(dressingCounts.size, 4, 'each scenery preset must have its own set dressing');
});

test('update animates lights and particles while static geometry stays still', () => {
  const scene = new THREE.Scene();
  const handle = applyScenery(scene, { ...DEFAULT_SCENERY_SETTINGS, preset: 'control-room' });
  const light = handle.root.getObjectByName('Console light 1.1') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  const before = light.material.opacity;
  handle.update(1.37);
  const after = light.material.opacity;
  assert.notEqual(before, after);
  assert.ok(after >= 0.25 && after <= 1);
  const dais = handle.root.getObjectByName('Control dais') as THREE.Mesh;
  const daisPosition = dais.position.clone();
  handle.update(4.2);
  assert.deepEqual(dais.position.toArray(), daisPosition.toArray());
  handle.dispose();

  const forestScene = new THREE.Scene();
  const forest = applyScenery(forestScene, { ...DEFAULT_SCENERY_SETTINGS, preset: 'forest-clearing' });
  const fireflies = forest.root.getObjectByName('Fireflies') as THREE.Points;
  forest.update(3);
  assert.ok(Math.abs(fireflies.rotation.y) > 0.05, 'fireflies drift on update');
  assert.ok(fireflies.position.y !== 0, 'fireflies float on update');
  forest.dispose();
});

test('disposal removes the sky, dressing and lights, and stops animation', () => {
  const scene = new THREE.Scene();
  const world = new THREE.Group();
  scene.add(world);
  const handle = applyScenery(scene, { ...DEFAULT_SCENERY_SETTINGS, preset: 'desert-ruins' });
  const ember = handle.root.getObjectByName('Ruin ember 2.9') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  handle.update(0.8);
  const frozen = ember.material.opacity;
  let keyDisposed = false;
  const originalDispose = handle.key.dispose.bind(handle.key);
  handle.key.dispose = () => { keyDisposed = true; originalDispose(); };
  handle.dispose();
  assert.equal(keyDisposed, true, 'disposing must free the key light shadow map');
  handle.update(2.9);
  assert.equal(ember.material.opacity, frozen);
  assert.equal(scene.children.includes(world), true);
  assert.equal(scene.children.includes(handle.root), false);
  assert.equal(scene.children.length, 1);
});
