// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Bone,
  Float32BufferAttribute,
  Group,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
} from 'three';
import * as rigModel from './rigModel.ts';

if (!globalThis.ProgressEvent) {
  globalThis.ProgressEvent = class ProgressEvent {
    type: string;
    loaded: number;
    total: number;
    lengthComputable: boolean;
    constructor(type: string, init: { loaded?: number; total?: number; lengthComputable?: boolean } = {}) {
      this.type = type;
      this.loaded = init.loaded ?? 0;
      this.total = init.total ?? 0;
      this.lengthComputable = init.lengthComputable ?? false;
    }
  };
}

import {
  cloneRigSource,
  inspectRig,
  loadLocalRig,
  validateRig,
} from './rigModel.ts';

function skinnedFixture() {
  const root = new Bone();
  root.name = 'figure';
  const head = new Bone();
  head.name = 'head';
  head.position.y = 1;
  root.add(head);
  const geometry = new (requireGeometry())();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new SkinnedMesh(geometry);
  mesh.name = 'body';
  mesh.add(root);
  mesh.bind(new Skeleton([root, head]));
  root.updateMatrixWorld(true);
  return { mesh, root, head };
}

// Kept as a function so the fixture reads clearly without a second Three.js import alias.
function requireGeometry() {
  return BufferGeometry;
}

import { BufferGeometry } from 'three';

function glbFromJson(value: unknown): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(value));
  const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20);
  padded.set(json);
  const result = new Uint8Array(12 + 8 + padded.length);
  const view = new DataView(result.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, result.length, true);
  view.setUint32(12, padded.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  result.set(padded, 20);
  return result;
}

test('hand and grouped-finger roles remain distinct', () => {
  const root = new Group();
  const hand = new Bone();
  hand.name = 'hand_left';
  const fingers = new Bone();
  fingers.name = 'fingers_left';
  root.add(hand, fingers);
  const roles = rigModel.findRoleBones(root);
  assert.equal(roles.get('handLeft')?.[0], hand);
  assert.equal(roles.get('fingersLeft')?.[0], fingers);
  assert.equal(rigModel.canonicalBoneRole('hand_right'), 'handRight');
  assert.equal(rigModel.canonicalBoneRole('fingers_right'), 'fingersRight');
});

test('inspection counts real meshes, joints, vertices, clips, and canonical roles', () => {
  const { mesh } = skinnedFixture();
  mesh.animations = [{ name: 'wave' }];
  const audit = inspectRig(mesh);
  assert.equal(audit.meshes, 1);
  assert.equal(audit.skinnedMeshes, 1);
  assert.equal(audit.bones, 2);
  assert.equal(audit.skinnedVertices, 2);
  assert.equal(audit.clips, 1);
  assert.ok(audit.roles.includes('root'));
  assert.ok(audit.roles.includes('head'));
  assert.deepEqual(audit.errors, []);
});

test('cloning a rig produces independent bones and skin attributes', () => {
  const { mesh } = skinnedFixture();
  const clone = cloneRigSource(mesh);
  const originalBone = mesh.getObjectByName('head');
  const clonedBone = clone.getObjectByName('head');
  assert.ok(clonedBone);
  assert.notEqual(clonedBone, originalBone);
  clonedBone.position.y = 3;
  assert.equal(originalBone.position.y, 1);
  const clonedMesh = clone as SkinnedMesh;
  assert.ok(clonedMesh.isSkinnedMesh);
  assert.notEqual(clonedMesh.geometry, mesh.geometry);
});

test('validation reports empty, non-finite, and out-of-range skin influences', () => {
  const empty = skinnedFixture().mesh;
  empty.geometry.getAttribute('skinWeight').setXYZW(0, 0, 0, 0, 0);
  assert.ok(validateRig(empty).some((error) => error.includes('zero-weight')));

  const nonFinite = skinnedFixture().mesh;
  nonFinite.geometry.getAttribute('skinWeight').setX(1, Number.NaN);
  assert.ok(validateRig(nonFinite).some((error) => error.includes('non-finite')));

  const invalidIndex = skinnedFixture().mesh;
  invalidIndex.geometry.getAttribute('skinIndex').setX(1, 9);
  assert.ok(validateRig(invalidIndex).some((error) => error.includes('out of range')));
});

function meshDocument() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uri = `data:application/octet-stream;base64,${Buffer.from(positions.buffer).toString('base64')}`;
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'ImportedRig', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
    buffers: [{ uri, byteLength: positions.byteLength }],
  };
}

test('local import accepts GLB and self-contained glTF with meaningful geometry', async () => {
  const document = meshDocument();
  const glb = await loadLocalRig(new File([glbFromJson(document)], 'rig.glb'));
  assert.equal(glb.getObjectByName('ImportedRig')?.name, 'ImportedRig');

  const gltf = await loadLocalRig(new File([JSON.stringify(document)], 'rig.gltf'));
  assert.equal(gltf.getObjectByName('ImportedRig')?.name, 'ImportedRig');
});

test('local import rejects an empty scene instead of replacing a valid rig', async () => {
  const document = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'EmptyRig' }],
  };
  await assert.rejects(loadLocalRig(new File([glbFromJson(document)], 'empty.glb')), /mesh|bone|empty/i);
});

test('rig acceptance rejects invalid skin weights before a source can be committed', () => {
  const { mesh } = skinnedFixture();
  mesh.geometry.getAttribute('skinWeight').setXYZW(0, 0, 0, 0, 0);
  assert.throws(() => rigModel.assertAcceptableRig(mesh), /zero-weight/i);
  assert.throws(() => rigModel.assertAcceptableRig(new Object3D()), /mesh|bone|empty/i);
});

test('local import rejects external resources and malformed files', async () => {
  const external = {
    asset: { version: '2.0' },
    buffers: [{ uri: 'https://example.com/private.bin', byteLength: 4 }],
  };
  await assert.rejects(
    loadLocalRig(new File([JSON.stringify(external)], 'rig.gltf')),
    /external resources/i,
  );
  await assert.rejects(loadLocalRig(new File(['not a rig'], 'bad.glb')), /valid|parse|glb/i);
});
