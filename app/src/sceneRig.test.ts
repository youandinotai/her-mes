// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { createAnimationController } from './sceneAnimation.ts';
import { createSceneCharacter } from './sceneRig.ts';
import * as sceneRig from './sceneRig.ts';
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

test('scene disposal releases owned textures and skeletons once while preserving baseline resources', () => {
  const texture = new THREE.Texture();
  const material = new THREE.MeshBasicMaterial({ map: texture });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0], 4));
  const bone = new THREE.Bone();
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));
  const baseline = new THREE.Mesh(new THREE.BufferGeometry(), material);
  const calls: string[] = [];
  for (const [name, resource] of Object.entries({ texture, material, geometry })) {
    const original = resource.dispose.bind(resource);
    resource.dispose = () => { calls.push(name); original(); };
  }
  const skeletonDispose = mesh.skeleton.dispose.bind(mesh.skeleton);
  mesh.skeleton.dispose = () => { calls.push('skeleton'); skeletonDispose(); };

  sceneRig.disposeSceneTree(mesh, baseline);
  assert.deepEqual(calls.sort(), ['geometry', 'skeleton']);
  assert.equal(material.map, texture);

  sceneRig.disposeSceneTree(mesh);
  assert.deepEqual(calls.sort(), ['geometry', 'geometry', 'material', 'skeleton', 'skeleton', 'texture']);
});

test('scene disposal preserves both the reset baseline and active edited source resources', () => {
  const baselineTexture = new THREE.Texture();
  const activeTexture = new THREE.Texture();
  const baselineMaterial = new THREE.MeshBasicMaterial({ map: baselineTexture });
  const activeMaterial = new THREE.MeshBasicMaterial({ map: activeTexture });
  const baseline = new THREE.Mesh(new THREE.BufferGeometry(), baselineMaterial);
  const active = new THREE.Mesh(new THREE.BufferGeometry(), activeMaterial);
  const rendered = new THREE.Mesh(new THREE.BufferGeometry(), [baselineMaterial, activeMaterial]);
  const calls: string[] = [];
  for (const [name, resource] of Object.entries({ baselineTexture, activeTexture, baselineMaterial, activeMaterial })) {
    const original = resource.dispose.bind(resource);
    resource.dispose = () => { calls.push(name); original(); };
  }

  sceneRig.disposeSceneTree(rendered, baseline, active);
  assert.deepEqual(calls, []);
  sceneRig.disposeSceneTree(rendered, baseline);
  assert.deepEqual(calls.sort(), ['activeMaterial', 'activeTexture']);
});
