// @ts-nocheck -- Node runs this pure Three.js helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';

import { cloneRigSource, inspectRig, validateRig } from './rigModel.ts';
import * as rigOperations from './rigOperations.ts';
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

test('tail extension keeps cloned multi-mesh skeleton inverses and GPU matrices aligned', () => {
  const source = existingRig();
  const second = new SkinnedMesh(source.geometry.clone(), source.material);
  second.name = 'body_second';
  source.add(second);
  second.bind(source.skeleton, source.bindMatrix);

  const result = addTailBones(source, 4);
  const skins: SkinnedMesh[] = [];
  result.root.traverse((object) => {
    if (object instanceof SkinnedMesh) skins.push(object);
  });
  assert.equal(skins.length, 2);
  for (const skin of skins) {
    assert.equal(skin.skeleton.bones.length, 6);
    assert.equal(skin.skeleton.boneInverses.length, skin.skeleton.bones.length);
    assert.equal(skin.skeleton.boneMatrices.length, skin.skeleton.bones.length * 16);
  }

  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  try {
    cloneRigSource(result.root);
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(warnings, []);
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

test('tail counts accept one through twelve and reject invalid values before mutation', () => {
  const source = existingRig();
  assert.equal(addTailBones(source, 1).addedBones, 1);
  assert.equal(addTailBones(source, 12).addedBones, 12);
  for (const count of [0, 13, 2.5, Number.NaN]) {
    assert.throws(() => addTailBones(source, count), /1.*12|integer/i);
    assert.equal(source.getObjectByName('tail_1'), undefined);
  }
});

test('weight transfer deducts only the source influence and merges an existing target', () => {
  const bones = [0, 1, 2, 3].map((index) => {
    const joint = new Bone();
    joint.name = `bone_${index}`;
    return joint;
  });
  const source = new SkinnedMesh(new BufferGeometry());
  source.bind(new Skeleton(bones));
  const geometry = source.geometry.clone();
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 1, 2, 3], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([0.4, 0.1, 0.2, 0.3], 4));
  source.geometry.dispose();
  source.geometry = geometry;
  rigOperations.transferWeight(source, 0, 1, 0.5, 0);
  const weights = source.geometry.getAttribute('skinWeight');
  assert.ok(Math.abs(weights.getX(0) - 0.2) < 1e-6);
  assert.ok(Math.abs(weights.getY(0) - 0.3) < 1e-6);
  assert.ok(Math.abs(weights.getZ(0) - 0.2) < 1e-6);
  assert.ok(Math.abs(weights.getW(0) - 0.3) < 1e-6);
  const indices = source.geometry.getAttribute('skinIndex');
  assert.deepEqual([indices.getX(0), indices.getY(0), indices.getZ(0), indices.getW(0)], [0, 1, 2, 3]);
});

function occupiedTransferFixture() {
  const bones = [0, 1, 2, 3, 4].map((index) => {
    const joint = new Bone();
    joint.name = `bone_${index}`;
    return joint;
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 1, 2, 3], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([0.4, 0.1, 0.2, 0.3], 4));
  const skin = new SkinnedMesh(geometry);
  skin.bind(new Skeleton(bones));
  return { skin, geometry };
}

for (const amount of [0, 0.5]) {
  test(`weight transfer refuses unrepresentable occupied-slot partial transfer at amount=${amount}`, () => {
    const { skin, geometry } = occupiedTransferFixture();
    const beforeIndices = Array.from(geometry.getAttribute('skinIndex').array);
    const beforeWeights = Array.from(geometry.getAttribute('skinWeight').array);
    assert.equal(rigOperations.transferWeight(skin, 0, 4, amount, 0), false);
    assert.deepEqual(Array.from(geometry.getAttribute('skinIndex').array), beforeIndices);
    assert.deepEqual(Array.from(geometry.getAttribute('skinWeight').array), beforeWeights);
  });
}

test('weight transfer uses the donor slot for full transfer when all four influences are occupied', () => {
  const { skin, geometry } = occupiedTransferFixture();
  assert.equal(rigOperations.transferWeight(skin, 0, 4, 1, 0), true);
  assert.deepEqual(Array.from(geometry.getAttribute('skinIndex').array), [4, 1, 2, 3]);
  const weights = Array.from(geometry.getAttribute('skinWeight').array);
  weights.forEach((weight, index) => assert.ok(Math.abs(weight - [0.4, 0.1, 0.2, 0.3][index]) < 1e-6));
});

test('tail edits disclose vertices left unchanged by unrepresentable partial transfers', () => {
  const figure = new Bone();
  figure.name = 'figure';
  const influences = [figure, ...[1, 2, 3].map((index) => {
    const joint = new Bone();
    joint.name = `extra_${index}`;
    figure.add(joint);
    return joint;
  })];
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, -0.25], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 1, 2, 3], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([0.4, 0.1, 0.2, 0.3], 4));
  const source = new SkinnedMesh(geometry, new MeshBasicMaterial());
  source.add(figure);
  source.bind(new Skeleton(influences));
  source.updateMatrixWorld(true);

  const result = addTailBones(source, 1);
  assert.equal(result.reboundVertices, 0);
  assert.ok(result.warnings.some((warning) => /1 vertex.*unchanged.*four.*fifth/i.test(warning)));
  assert.deepEqual(Array.from((result.root as SkinnedMesh).geometry.getAttribute('skinIndex').array), [0, 1, 2, 3]);
});

test('weight transfer combines duplicate donor influences without changing unrelated weights', () => {
  const bones = [0, 1, 2].map((index) => {
    const joint = new Bone();
    joint.name = `bone_${index}`;
    return joint;
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([0, 0, 1, 2], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([0.2, 0.3, 0.1, 0.4], 4));
  const skin = new SkinnedMesh(geometry);
  skin.bind(new Skeleton(bones));

  assert.equal(rigOperations.transferWeight(skin, 0, 2, 0.5, 0), true);
  assert.deepEqual(Array.from(geometry.getAttribute('skinIndex').array), [0, 0, 1, 2]);
  const weights = Array.from(geometry.getAttribute('skinWeight').array);
  [0.1, 0.15, 0.1, 0.65].forEach((expected, index) => {
    assert.ok(Math.abs(weights[index] - expected) < 1e-6);
  });
});

test('auto-bind preserves a manually authored matrix when automatic updates are disabled', () => {
  const rig = createTemplateRig('human');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 1.4, 0, 0.1, 1.5, 0, 0, 1.6, 0], 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = 'manual_matrix_mesh';
  mesh.matrixAutoUpdate = false;
  mesh.matrix.makeTranslation(5, 0, 0);
  mesh.matrixWorldNeedsUpdate = true;
  rig.add(mesh);

  const result = autoBindMeshes(rig);
  const bound = result.root.getObjectByName('manual_matrix_mesh') as SkinnedMesh;
  assert.equal(bound.matrixAutoUpdate, false);
  assert.equal(bound.matrix.elements[12], 5);
  assert.equal(bound.matrixWorld.elements[12], 5);
  assert.equal(bound.bindMatrix.elements[12], 5);
});

test('auto-bind preserves a manually authored world matrix when both automatic updates are disabled', () => {
  const rig = createTemplateRig('human');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 1.4, 0, 0.1, 1.5, 0, 0, 1.6, 0], 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = 'manual_world_matrix_mesh';
  mesh.matrixAutoUpdate = false;
  mesh.matrixWorldAutoUpdate = false;
  mesh.matrix.makeTranslation(5, 0, 0);
  mesh.matrixWorld.makeTranslation(7, 2, -1);
  rig.add(mesh);

  const result = autoBindMeshes(rig);
  const bound = result.root.getObjectByName('manual_world_matrix_mesh') as SkinnedMesh;
  assert.equal(bound.matrixAutoUpdate, false);
  assert.equal(bound.matrixWorldAutoUpdate, false);
  assert.deepEqual(bound.matrixWorld.elements.slice(12, 15), [7, 2, -1]);
  assert.deepEqual(bound.bindMatrix.elements.slice(12, 15), [7, 2, -1]);
});

test('auto-bind preserves mesh children, visibility, layers, morph state, and metadata', () => {
  const rig = createTemplateRig('human');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 1.4, 0, 0.1, 1.5, 0, 0, 1.6, 0], 3));
  geometry.morphAttributes.position = [new Float32BufferAttribute([0, 1.5, 0, 0.1, 1.6, 0, 0, 1.7, 0], 3)];
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = 'stateful_mesh';
  mesh.visible = false;
  mesh.renderOrder = 7;
  mesh.layers.set(3);
  mesh.userData.privateMarker = 'retain';
  mesh.morphTargetInfluences = [0.4];
  const attachment = new Object3D();
  attachment.name = 'attachment_subtree';
  mesh.add(attachment);
  rig.add(mesh);

  const result = autoBindMeshes(rig);
  const bound = result.root.getObjectByName('stateful_mesh') as SkinnedMesh;
  assert.ok(bound.isSkinnedMesh);
  assert.equal(bound.visible, false);
  assert.equal(bound.renderOrder, 7);
  assert.equal(bound.layers.mask, 1 << 3);
  assert.equal(bound.userData.privateMarker, 'retain');
  assert.deepEqual(bound.morphTargetInfluences, [0.4]);
  assert.equal(result.root.getObjectByName('attachment_subtree')?.parent, bound);
});

test('import preparation rejects empty content and appends meshes to an armature transactionally', () => {
  const template = createTemplateRig('human');
  const originalHead = template.getObjectByName('head');
  assert.throws(() => rigOperations.prepareRigImport(template, new Object3D()), /mesh|bone|empty/i);
  assert.equal(template.getObjectByName('head'), originalHead);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 2, 0], 3));
  const imported = new Mesh(geometry, new MeshBasicMaterial());
  const prepared = rigOperations.prepareRigImport(template, imported);
  assert.ok(prepared.getObjectByName('head'));
  assert.equal(inspectRig(prepared).meshes, 1);
  assert.equal(inspectRig(template).meshes, 0);

  const rigged = existingRig();
  const replacement = rigOperations.prepareRigImport(template, rigged);
  assert.equal(replacement, rigged, 'an already-rigged import replaces the template instead of duplicating its armature');
  assert.equal(inspectRig(replacement).skinnedMeshes, 1);
  assert.equal(inspectRig(replacement).bones, inspectRig(rigged).bones);
  assert.equal(inspectRig(template).meshes, 0);
});

test('template to imported mesh to auto-bind produces a fitted deforming rig', () => {
  const template = createTemplateRig('human');
  const originalHead = template.getObjectByName('head');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([9, 10, 4, 11, 10, 4, 10, 12, 4], 3));
  const imported = new Mesh(geometry, new MeshBasicMaterial());
  imported.name = 'imported_body';

  const combined = rigOperations.appendMeshesToArmature(template, imported);
  assert.ok(combined.getObjectByName('imported_body'));
  assert.ok(combined.getObjectByName('head'));
  assert.equal(inspectRig(template).meshes, 0);
  assert.equal(inspectRig(imported).meshes, 1);
  const fittedHead = combined.getObjectByName('head');
  combined.updateMatrixWorld(true);
  const headPosition = fittedHead.getWorldPosition(new Vector3());
  assert.ok(Math.abs(headPosition.y - 12) < 1e-6);

  const bound = autoBindMeshes(combined);
  assert.equal(bound.createdMeshes, 1);
  assert.deepEqual(validateRig(bound.root), []);
  const skin = bound.root.getObjectByName('imported_body') as SkinnedMesh;
  const before = skin.applyBoneTransform(0, new Vector3().fromBufferAttribute(skin.geometry.getAttribute('position'), 0));
  const strongest = skin.skeleton.bones[skin.geometry.getAttribute('skinIndex').getX(0)];
  strongest.position.x += 0.2;
  bound.root.updateMatrixWorld(true);
  skin.skeleton.update();
  const after = skin.applyBoneTransform(0, new Vector3().fromBufferAttribute(skin.geometry.getAttribute('position'), 0));
  assert.notDeepEqual(before.toArray(), after.toArray());
  assert.equal(template.getObjectByName('head'), originalHead);
  assert.notEqual(fittedHead, originalHead);
});
