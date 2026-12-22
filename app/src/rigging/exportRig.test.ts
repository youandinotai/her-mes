// @ts-nocheck -- Node runs this real Three.js exporter test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { exportRig } from './exportRig.ts';
import { createMotionClip, MOTION_PRESETS } from './motionLibrary.ts';
import { inspectRig, validateRig } from './rigModel.ts';
import { appendMeshesToArmature, autoBindMeshes, createTemplateRig } from './rigOperations.ts';

// Node has Blob but not the browser FileReader used internally by GLTFExporter.
if (!globalThis.FileReader) {
  globalThis.FileReader = class {
    result = null;
    onloadend = null;
    readAsArrayBuffer(blob) {
      void blob.arrayBuffer().then((result) => {
        this.result = result;
        this.onloadend?.();
      });
    }
  };
}

if (!globalThis.ProgressEvent) {
  globalThis.ProgressEvent = class {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
  };
}

function skinnedWaveRig() {
  const figure = new Bone();
  figure.name = 'figure';
  const arm = new Bone();
  arm.name = 'arm_right';
  arm.position.set(-0.5, 1.2, 0);
  const fingers = new Bone();
  fingers.name = 'fingers_right';
  fingers.position.set(-0.4, 0, 0);
  arm.add(fingers);
  figure.add(arm);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, 0.8, 0,
    -0.5, 1.2, 0,
    -0.55, 1.2, 0.1,
  ], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([
    0, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ], 4));
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  mesh.name = 'body';
  mesh.add(figure);
  mesh.bind(new Skeleton([figure, arm, fingers]));
  mesh.updateMatrixWorld(true);
  return mesh;
}

function glbJson(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(8, true), buffer.byteLength);
  const jsonLength = view.getUint32(12, true);
  assert.equal(view.getUint32(16, true), 0x4e4f534a);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
}

test('GLB export preserves the real skin and only the selected generated animation', async () => {
  const root = skinnedWaveRig();
  const preset = MOTION_PRESETS.find((candidate) => candidate.id === 'wave-1-0.85');
  assert.ok(preset);
  const clip = createMotionClip(root, preset).clip;
  assert.ok(clip);

  const buffer = await exportRig(root, clip);
  const json = glbJson(buffer);
  assert.equal(json.animations.length, 1);
  assert.equal(json.animations[0].name, 'wave-1-0.85');
  assert.ok(json.animations[0].channels.length > 0);
  assert.equal(json.skins.length, 1);
  assert.equal(json.skins[0].joints.length, 3);
  const attributes = json.meshes[0].primitives[0].attributes;
  assert.ok(Number.isInteger(attributes.JOINTS_0));
  assert.ok(Number.isInteger(attributes.WEIGHTS_0));
  assert.ok(json.accessors[attributes.JOINTS_0].count > 0);
  assert.ok(json.accessors[attributes.WEIGHTS_0].count > 0);
  assert.ok(json.buffers.every((buffer) => buffer.uri === undefined || buffer.uri.startsWith('data:')));
  assert.ok((json.images ?? []).every((image) => image.uri === undefined || image.uri.startsWith('data:')));
});

test('template mesh binding survives selected-motion GLB export and re-import with real deformation', async () => {
  const template = createTemplateRig('human');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    9, 10, 4,
    11, 10, 4,
    10, 12, 4,
  ], 3));
  const imported = new Mesh(geometry, new MeshBasicMaterial());
  imported.name = 'append_export_body';
  const combined = appendMeshesToArmature(template, imported);
  const bound = autoBindMeshes(combined);
  assert.equal(bound.createdMeshes, 1);
  assert.deepEqual(validateRig(bound.root), []);
  const idle = MOTION_PRESETS.find((candidate) => candidate.id === 'idle-1-0.85');
  assert.ok(idle);
  const clip = createMotionClip(bound.root, idle).clip;
  assert.ok(clip);

  const buffer = await exportRig(bound.root, clip);
  const json = glbJson(buffer);
  assert.equal(json.animations.length, 1);
  assert.equal(json.animations[0].name, 'idle-1-0.85');
  assert.ok(json.skins.some((skin) => skin.joints.length >= 40));
  const loaded = await new GLTFLoader().parseAsync(buffer, '');
  assert.equal(loaded.animations.length, 1);
  assert.equal(loaded.animations[0].name, 'idle-1-0.85');
  assert.deepEqual(validateRig(loaded.scene), []);
  const audit = inspectRig(loaded.scene);
  assert.equal(audit.skinnedMeshes, 1);
  assert.equal(audit.skinnedVertices, 3);
  const skin = loaded.scene.getObjectByName('append_export_body');
  assert.ok(skin?.isSkinnedMesh);
  const position = skin.geometry.getAttribute('position');
  const before = skin.applyBoneTransform(0, new Vector3().fromBufferAttribute(position, 0));
  const strongest = skin.skeleton.bones[skin.geometry.getAttribute('skinIndex').getX(0)];
  strongest.position.x += 0.2;
  loaded.scene.updateMatrixWorld(true);
  skin.skeleton.update();
  const after = skin.applyBoneTransform(0, new Vector3().fromBufferAttribute(position, 0));
  assert.notDeepEqual(before.toArray(), after.toArray());
});
