// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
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

import { inspectRig, validateRig } from './rigModel.ts';
import {
  addIndividualFingers,
  addTailBones,
  autoBindMeshes,
  createTemplateRig,
} from './rigOperations.ts';

function existingRig() {
  const figure = new Bone();
  figure.name = 'figure';
  const fingers = new Bone();
  fingers.name = 'fingers_left';
  fingers.position.set(0.5, 1.2, 0);
  figure.add(fingers);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, 0.8, -0.25,
    0.5, 1.2, 0,
    0.55, 1.2, 0,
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
  mesh.bind(new Skeleton([figure, fingers]));
  mesh.updateMatrixWorld(true);
  return mesh;
}

test('human, quadruped, and fantasy templates create real role-specific bones', () => {
  const human = createTemplateRig('human');
  const humanAudit = inspectRig(human);
  assert.ok(humanAudit.roles.includes('upperLegLeft'));
  assert.ok(humanAudit.roles.includes('upperArmRight'));
  assert.ok(humanAudit.bones >= 48);
  assert.equal(human.getObjectByName('thumb_left_1')?.isBone, true);
  assert.equal(human.getObjectByName('pinky_right_3')?.isBone, true);

  const quadruped = createTemplateRig('quadruped');
  assert.ok(inspectRig(quadruped).roles.includes('tail'));
  assert.ok(quadruped.getObjectByName('upperleg_left'));
  assert.ok(quadruped.getObjectByName('upperarm_left'));

  const fantasy = createTemplateRig('fantasy');
  assert.ok(inspectRig(fantasy).roles.includes('wingLeft'));
  assert.ok(inspectRig(fantasy).roles.includes('wingRight'));
  assert.ok(inspectRig(fantasy).roles.includes('tail'));
});

test('Add tail bones extends real skeletons without inventing tail geometry', () => {
  const source = existingRig();
  const result = addTailBones(source, 4);
  assert.equal(result.addedBones, 4);
  assert.equal(result.createdMeshes, 0);
  assert.ok(result.reboundVertices > 0);
  assert.ok(result.warnings.some((warning) => /no tail geometry/i.test(warning)));
  assert.equal(result.root.getObjectByName('tail_4')?.isBone, true);
  assert.deepEqual(validateRig(result.root), []);
  assert.equal(source.getObjectByName('tail_1'), undefined);
});

test('individual fingers add five three-joint chains and transfer editable weights', () => {
  const source = existingRig();
  const result = addIndividualFingers(source);
  assert.equal(result.addedBones, 15);
  assert.ok(result.reboundVertices > 0);
  assert.equal(result.root.getObjectByName('thumb_left_1')?.isBone, true);
  assert.equal(result.root.getObjectByName('pinky_left_3')?.isBone, true);
  assert.deepEqual(validateRig(result.root), []);
});

test('auto-bind preserves existing skins and creates normalized deforming weights for unskinned meshes', () => {
  const source = existingRig();
  const rig = createTemplateRig('human');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, 1.4, 0,
    0.1, 1.5, 0,
    0, 1.6, 0,
  ], 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = 'unskinned_body';
  rig.add(mesh);
  rig.add(source);
  const result = autoBindMeshes(rig);
  assert.equal(result.createdMeshes, 1);
  assert.ok(result.reboundVertices >= 3);
  const bound = result.root.getObjectByName('unskinned_body') as SkinnedMesh;
  assert.ok(bound.isSkinnedMesh);
  const weights = bound.geometry.getAttribute('skinWeight');
  for (let i = 0; i < weights.count; i += 1) {
    const sum = weights.getX(i) + weights.getY(i) + weights.getZ(i) + weights.getW(i);
    assert.ok(Math.abs(sum - 1) < 1e-5);
  }
  const before = bound.applyBoneTransform(0, new Vector3().fromBufferAttribute(bound.geometry.getAttribute('position'), 0));
  const strongestInfluence = bound.skeleton.bones[bound.geometry.getAttribute('skinIndex').getX(0)];
  strongestInfluence.position.x += 0.25;
  result.root.updateMatrixWorld(true);
  bound.skeleton.update();
  const after = bound.applyBoneTransform(0, new Vector3().fromBufferAttribute(bound.geometry.getAttribute('position'), 0));
  assert.notDeepEqual(before.toArray(), after.toArray());
  const originalSource = result.root.getObjectByName('body') as SkinnedMesh;
  assert.equal(originalSource.geometry.getAttribute('skinWeight').getX(0), 1);
});
