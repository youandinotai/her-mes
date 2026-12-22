import {
  Bone,
  Box3,
  Float32BufferAttribute,
  Group,
  Mesh,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import type { RigEditResult, RigRole } from './types.ts';
import { assertAcceptableRig, cloneRigSource, findRoleBones } from './rigModel.ts';

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;

function firstRole(root: Object3D, roles: RigRole[]) {
  const found = findRoleBones(root);
  for (const role of roles) {
    const match = found.get(role)?.[0];
    if (match) return match;
  }
  return undefined;
}

function bone(name: string, x = 0, y = 0, z = 0) {
  const result = new Bone();
  result.name = name;
  result.position.set(x, y, z);
  return result;
}

function addHumanBones() {
  const root = bone('root');
  const pelvis = bone('pelvis', 0, 0.9, 0);
  const spine = bone('spine', 0, 0.25, 0);
  const chest = bone('chest', 0, 0.3, 0);
  const neck = bone('neck', 0, 0.25, 0);
  const head = bone('head', 0, 0.2, 0);
  root.add(pelvis);
  pelvis.add(spine);
  spine.add(chest);
  chest.add(neck);
  neck.add(head);
  for (const [side, sign] of [['left', 1], ['right', -1]] as const) {
    const upperArm = bone(`upperarm_${side}`, sign * 0.22, 0.15, 0);
    const lowerArm = bone(`forearm_${side}`, sign * 0.28, 0, 0);
    const hand = bone(`hand_${side}`, sign * 0.25, 0, 0);
    chest.add(upperArm);
    upperArm.add(lowerArm);
    lowerArm.add(hand);
    const upperLeg = bone(`upperleg_${side}`, sign * 0.12, -0.05, 0);
    const lowerLeg = bone(`lowerleg_${side}`, 0, -0.45, 0);
    const foot = bone(`foot_${side}`, 0, -0.45, 0.08);
    pelvis.add(upperLeg);
    upperLeg.add(lowerLeg);
    lowerLeg.add(foot);
  }
  root.updateMatrixWorld(true);
  return root;
}

function appendBonesToSkins(root: Object3D, additions: Bone[]) {
  const skins: SkinnedMesh[] = [];
  root.traverse((object) => {
    if (object instanceof SkinnedMesh) skins.push(object);
  });
  root.updateMatrixWorld(true);
  for (const skin of skins) {
    const missing = additions.filter((addition) => !skin.skeleton.bones.includes(addition));
    if (missing.length === 0) continue;
    skin.skeleton.bones = [...skin.skeleton.bones, ...missing];
    skin.skeleton.boneInverses = [
      ...skin.skeleton.boneInverses,
      ...missing.map((addition) => addition.matrixWorld.clone().invert()),
    ];
    skin.skeleton.boneTexture?.dispose();
    skin.skeleton.boneTexture = null;
    skin.skeleton.init();
    skin.skeleton.update();
  }
  return skins;
}

function normalizedWeights(values: number[]) {
  const sum = values.reduce((total, value) => total + Math.max(0, value), 0);
  if (sum <= 1e-8) return [1, 0, 0, 0];
  return values.map((value) => Math.max(0, value) / sum);
}

function hasUnrepresentablePartialTransfer(
  skin: SkinnedMesh,
  vertex: number,
  targetIndex: number,
  sourceIndex: number,
): boolean {
  const indices = skin.geometry.getAttribute('skinIndex');
  const weights = skin.geometry.getAttribute('skinWeight');
  let hasDonor = false;
  let hasTarget = false;
  let hasFreeSlot = false;
  for (let component = 0; component < 4; component += 1) {
    const index = indices.getComponent(vertex, component);
    const weight = Math.max(0, weights.getComponent(vertex, component));
    if (index === sourceIndex && weight > 1e-8) hasDonor = true;
    if (index === targetIndex) hasTarget = true;
    if (weight <= 1e-8) hasFreeSlot = true;
  }
  return hasDonor && !hasTarget && !hasFreeSlot;
}

function unrepresentableTransferWarning(count: number): string {
  return `${count} ${count === 1 ? 'vertex was' : 'vertices were'} left unchanged because four occupied influence slots cannot represent a fifth influence during partial transfer.`;
}

export function transferWeight(
  skin: SkinnedMesh,
  vertex: number,
  targetIndex: number,
  amount: number,
  sourceIndex: number,
): boolean {
  if (sourceIndex === targetIndex) return false;
  const indices = skin.geometry.getAttribute('skinIndex');
  const weights = skin.geometry.getAttribute('skinWeight');
  const entries = [0, 1, 2, 3].map((component) => ({
    component,
    index: indices.getComponent(vertex, component),
    weight: Math.max(0, weights.getComponent(vertex, component)),
  }));
  const donors = entries.filter((entry) => entry.index === sourceIndex && entry.weight > 1e-8);
  const donorWeight = donors.reduce((sum, entry) => sum + entry.weight, 0);
  if (donorWeight <= 1e-8) return false;

  const transferAmount = Math.max(0, Math.min(1, amount));
  let target = entries.find((entry) => entry.index === targetIndex);
  if (!target) target = entries.find((entry) => entry.weight <= 1e-8);
  if (!target) {
    if (transferAmount !== 1) return false;
    // A full transfer can replace the donor without adding a fifth influence.
    donors[0].index = targetIndex;
    donors[0].weight = donorWeight;
    for (const donor of donors.slice(1)) donor.weight = 0;
  } else {
    const transferred = donorWeight * transferAmount;
    for (const donor of donors) donor.weight -= transferred * (donor.weight / donorWeight);
    if (target.index !== targetIndex) {
      target.index = targetIndex;
      target.weight = 0;
    }
    target.weight += transferred;
  }

  const normalized = normalizedWeights(entries.map((entry) => entry.weight));
  for (const entry of entries) {
    indices.setComponent(vertex, entry.component, entry.index);
    weights.setComponent(vertex, entry.component, normalized[entry.component]);
  }
  indices.needsUpdate = true;
  weights.needsUpdate = true;
  return true;
}

function pointSegmentDistance(point: Vector3, start: Vector3, end: Vector3) {
  const direction = end.clone().sub(start);
  const lengthSquared = direction.lengthSq();
  const t = lengthSquared > 1e-10
    ? Math.max(0, Math.min(1, point.clone().sub(start).dot(direction) / lengthSquared))
    : 0;
  return point.distanceTo(start.clone().addScaledVector(direction, t));
}

export function addTailBones(source: Object3D, count = 4): RigEditResult {
  if (!Number.isInteger(count) || count < 1 || count > 12) {
    throw new Error('Tail bone count must be an integer from 1 to 12.');
  }
  const root = cloneRigSource(source);
  const boundedCount = count;
  const parent = firstRole(root, ['pelvis', 'root']) || root;
  const additions: Bone[] = [];
  let previous = parent;
  for (let index = 1; index <= boundedCount; index += 1) {
    const segment = bone(
      `tail_${index}`,
      0,
      index === 1 && parent.name !== 'pelvis' ? 0.8 : 0,
      index === 1 ? -0.12 : -0.18,
    );
    previous.add(segment);
    additions.push(segment);
    previous = segment;
  }
  root.updateMatrixWorld(true);
  const skins = appendBonesToSkins(root, additions);
  let reboundVertices = 0;
  let unrepresentableVertices = 0;
  for (const skin of skins) {
    const positions = skin.geometry.getAttribute('position');
    const vertex = new Vector3();
    for (let index = 0; index < positions.count; index += 1) {
      vertex.fromBufferAttribute(positions, index).applyMatrix4(skin.matrixWorld);
      if (vertex.z >= parent.getWorldPosition(new Vector3()).z - 0.02) continue;
      let nearest = additions[0];
      let nearestDistance = Infinity;
      for (const segment of additions) {
        const end = segment.getWorldPosition(new Vector3());
        const start = segment.parent instanceof Bone
          ? segment.parent.getWorldPosition(new Vector3())
          : end;
        const distance = pointSegmentDistance(vertex, start, end);
        if (distance < nearestDistance) {
          nearest = segment;
          nearestDistance = distance;
        }
      }
      if (nearestDistance > 0.65) continue;
      const target = skin.skeleton.bones.indexOf(nearest);
      const donor = parent instanceof Bone ? skin.skeleton.bones.indexOf(parent) : -1;
      if (target >= 0 && donor >= 0) {
        if (transferWeight(skin, index, target, 0.65, donor)) reboundVertices += 1;
        else if (hasUnrepresentablePartialTransfer(skin, index, target, donor)) unrepresentableVertices += 1;
      }
    }
  }
  const warnings = [
    'Tail bones were added; no tail geometry was invented.',
    reboundVertices > 0
      ? `Transferred initial weights on ${reboundVertices} nearby vertices; inspect and refine them.`
      : unrepresentableVertices > 0
        ? 'No tail weights were transferred.'
        : 'No existing vertices were close enough behind the body for initial tail weights.',
  ];
  if (unrepresentableVertices > 0) warnings.push(unrepresentableTransferWarning(unrepresentableVertices));
  return {
    root,
    addedBones: additions.length,
    createdMeshes: 0,
    reboundVertices,
    warnings,
  };
}

export function addIndividualFingers(source: Object3D): RigEditResult {
  const root = cloneRigSource(source);
  const additions: Bone[] = [];
  const parents: Bone[] = [];
  for (const [side, sign] of [['left', 1], ['right', -1]] as const) {
    const parent = firstRole(root, side === 'left'
      ? ['handLeft', 'fingersLeft']
      : ['handRight', 'fingersRight']);
    if (!parent) continue;
    if (parent.getObjectByName('thumb_' + side + '_1')) continue;
    parents.push(parent);
    FINGERS.forEach((finger, fingerIndex) => {
      let previous = parent;
      for (let joint = 1; joint <= 3; joint += 1) {
        const segment = bone(
          `${finger}_${side}_${joint}`,
          joint === 1 ? sign * (fingerIndex - 2) * 0.025 : sign * 0.045,
          joint === 1 ? -0.025 : 0,
          joint === 1 ? 0.035 : 0,
        );
        previous.add(segment);
        additions.push(segment);
        previous = segment;
      }
    });
  }
  root.updateMatrixWorld(true);
  const skins = appendBonesToSkins(root, additions);
  let reboundVertices = 0;
  let unrepresentableVertices = 0;
  for (const skin of skins) {
    const positions = skin.geometry.getAttribute('position');
    const vertex = new Vector3();
    for (let index = 0; index < positions.count; index += 1) {
      vertex.fromBufferAttribute(positions, index).applyMatrix4(skin.matrixWorld);
      let nearest: Bone | undefined;
      let nearestParent = -1;
      let nearestDistance = Infinity;
      for (const parent of parents) {
        const parentIndex = skin.skeleton.bones.indexOf(parent);
        if (parentIndex < 0) continue;
        const weights = skin.geometry.getAttribute('skinWeight');
        const parentWeight = [0, 1, 2, 3].reduce((sum, component) => {
          const attribute = ['getX', 'getY', 'getZ', 'getW'][component] as 'getX' | 'getY' | 'getZ' | 'getW';
          return sum + (skin.geometry.getAttribute('skinIndex')[attribute](index) === parentIndex
            ? weights[attribute](index)
            : 0);
        }, 0);
        if (parentWeight < 0.2) continue;
        for (const addition of additions) {
          if (addition.parent !== parent || !addition.name.endsWith('_1')) continue;
          const distance = vertex.distanceTo(addition.getWorldPosition(new Vector3()));
          if (distance < nearestDistance) {
            nearest = addition;
            nearestParent = parentIndex;
            nearestDistance = distance;
          }
        }
      }
      if (!nearest) continue;
      const target = skin.skeleton.bones.indexOf(nearest);
      if (target >= 0 && nearestParent >= 0) {
        if (transferWeight(skin, index, target, 0.7, nearestParent)) reboundVertices += 1;
        else if (hasUnrepresentablePartialTransfer(skin, index, target, nearestParent)) unrepresentableVertices += 1;
      }
    }
  }
  const warnings = additions.length === 0
    ? ['No compatible hand or grouped finger bones were found; no finger chains were added.']
    : ['Finger chains have deterministic initial weights; refine them before production deformation.'];
  if (unrepresentableVertices > 0) warnings.push(unrepresentableTransferWarning(unrepresentableVertices));
  return {
    root,
    addedBones: additions.length,
    createdMeshes: 0,
    reboundVertices,
    warnings,
  };
}

export function createTemplateRig(template: 'human' | 'quadruped' | 'fantasy'): Object3D {
  let root: Object3D = addHumanBones();
  if (template === 'human' || template === 'fantasy') {
    root = addIndividualFingers(root).root;
  }
  if (template === 'quadruped') {
    root = addTailBones(root, 5).root;
    root.getObjectByName('upperleg_left')?.position.set(0.16, -0.05, -0.15);
    root.getObjectByName('upperleg_right')?.position.set(-0.16, -0.05, -0.15);
    root.getObjectByName('upperarm_left')?.position.set(0.16, -0.2, 0.1);
    root.getObjectByName('upperarm_right')?.position.set(-0.16, -0.2, 0.1);
  }
  if (template === 'fantasy') {
    root = addTailBones(root, 5).root;
    const chest = firstRole(root, ['chest']);
    if (chest) {
      for (const [side, sign] of [['left', 1], ['right', -1]] as const) {
        const wing = bone(`wing_${side}`, sign * 0.18, 0.12, -0.08);
        wing.add(bone(`wing_${side}_2`, sign * 0.5, 0.25, -0.1));
        chest.add(wing);
      }
    }
  }
  root.updateMatrixWorld(true);
  return root;
}

export function prepareRigImport(current: Object3D | null, imported: Object3D): Object3D {
  assertAcceptableRig(imported);
  if (!current) return imported;
  let currentBones = 0;
  let currentMeshes = 0;
  let importedMeshes = 0;
  let importedSkinnedMeshes = 0;
  current.traverse((object) => {
    if (object instanceof Bone) currentBones += 1;
    if ((object as Mesh).isMesh) currentMeshes += 1;
  });
  imported.traverse((object) => {
    if ((object as Mesh).isMesh) importedMeshes += 1;
    if ((object as SkinnedMesh).isSkinnedMesh) importedSkinnedMeshes += 1;
  });
  return currentBones > 0 && currentMeshes === 0 && importedMeshes > 0 && importedSkinnedMeshes === 0
    ? appendMeshesToArmature(current, imported)
    : imported;
}

export function appendMeshesToArmature(armature: Object3D, imported: Object3D): Object3D {
  const armatureClone = cloneRigSource(armature);
  const importedClone = cloneRigSource(imported);
  const bones: Bone[] = [];
  armatureClone.traverse((object) => {
    if (object instanceof Bone) bones.push(object);
  });
  let meshCount = 0;
  importedClone.traverse((object) => {
    if ((object as Mesh).isMesh) meshCount += 1;
  });
  if (bones.length === 0) throw new Error('The current template has no bones.');
  if (meshCount === 0) throw new Error('The imported file has no meshes to append.');

  const combined = new Group();
  combined.name = 'rigging_workspace';
  combined.add(armatureClone, importedClone);
  combined.updateMatrixWorld(true);
  const armatureBounds = new Box3();
  for (const joint of bones) armatureBounds.expandByPoint(joint.getWorldPosition(new Vector3()));
  const meshBounds = new Box3().setFromObject(importedClone, true);
  if (armatureBounds.isEmpty() || meshBounds.isEmpty()) {
    throw new Error('Measured armature and mesh bounds are required for fitting.');
  }
  const armatureSize = armatureBounds.getSize(new Vector3());
  const meshSize = meshBounds.getSize(new Vector3());
  const scale = meshSize.y > 1e-6 && armatureSize.y > 1e-6
    ? meshSize.y / armatureSize.y
    : Math.max(meshSize.x, meshSize.y, meshSize.z) / Math.max(armatureSize.x, armatureSize.y, armatureSize.z, 1e-6);
  const armatureCenter = armatureBounds.getCenter(new Vector3());
  const meshCenter = meshBounds.getCenter(new Vector3());
  armatureClone.scale.multiplyScalar(scale);
  armatureClone.position.set(
    meshCenter.x - armatureCenter.x * scale,
    meshBounds.min.y - armatureBounds.min.y * scale,
    meshCenter.z - armatureCenter.z * scale,
  );
  combined.animations = [...armatureClone.animations, ...importedClone.animations];
  combined.updateMatrixWorld(true);
  return combined;
}

function nearestBoneWeights(root: Object3D, bones: Bone[], vertex: Vector3) {
  root.updateMatrixWorld(true);
  const distances = bones.map((candidate, index) => {
    const end = candidate.getWorldPosition(new Vector3());
    const start = candidate.parent instanceof Bone
      ? candidate.parent.getWorldPosition(new Vector3())
      : end;
    return { index, distance: Math.max(0.015, pointSegmentDistance(vertex, start, end)) };
  });
  distances.sort((a, b) => a.distance - b.distance);
  const nearest = distances.slice(0, 4);
  const raw = nearest.map(({ distance }) => 1 / (distance * distance));
  const sum = raw.reduce((total, value) => total + value, 0);
  return nearest.map(({ index }, position) => ({ index, weight: raw[position] / sum }));
}

export function autoBindMeshes(source: Object3D): RigEditResult {
  const root = cloneRigSource(source);
  const bones: Bone[] = [];
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Bone) bones.push(object);
    if (object instanceof Mesh && !(object instanceof SkinnedMesh)) meshes.push(object);
  });
  if (bones.length === 0) {
    return {
      root,
      addedBones: 0,
      createdMeshes: 0,
      reboundVertices: 0,
      warnings: ['Create or import a rig with bones before auto-binding meshes; the rig was not changed.'],
    };
  }
  root.updateMatrixWorld(true);
  let reboundVertices = 0;
  let createdMeshes = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry.clone();
    const positions = geometry.getAttribute('position');
    if (!positions) continue;
    const skinIndices: number[] = [];
    const skinWeights: number[] = [];
    const vertex = new Vector3();
    for (let index = 0; index < positions.count; index += 1) {
      vertex.fromBufferAttribute(positions, index).applyMatrix4(mesh.matrixWorld);
      const nearest = nearestBoneWeights(root, bones, vertex);
      for (let component = 0; component < 4; component += 1) {
        skinIndices.push(nearest[component]?.index || 0);
        skinWeights.push(nearest[component]?.weight || 0);
      }
    }
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndices, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeights, 4));
    const skinned = new SkinnedMesh(geometry, mesh.material);
    skinned.name = mesh.name;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    skinned.visible = mesh.visible;
    skinned.frustumCulled = mesh.frustumCulled;
    skinned.renderOrder = mesh.renderOrder;
    skinned.layers.mask = mesh.layers.mask;
    skinned.matrix.copy(mesh.matrix);
    skinned.matrixWorld.copy(mesh.matrixWorld);
    skinned.matrixAutoUpdate = mesh.matrixAutoUpdate;
    skinned.matrixWorldAutoUpdate = mesh.matrixWorldAutoUpdate;
    skinned.matrixWorldNeedsUpdate = mesh.matrixWorldNeedsUpdate;
    skinned.castShadow = mesh.castShadow;
    skinned.receiveShadow = mesh.receiveShadow;
    skinned.userData = JSON.parse(JSON.stringify(mesh.userData));
    for (const child of [...mesh.children]) skinned.add(child);
    skinned.updateMorphTargets();
    if (mesh.morphTargetInfluences) skinned.morphTargetInfluences = [...mesh.morphTargetInfluences];
    if (mesh.morphTargetDictionary) skinned.morphTargetDictionary = { ...mesh.morphTargetDictionary };
    mesh.parent?.add(skinned);
    mesh.parent?.remove(mesh);
    root.updateMatrixWorld(true);
    skinned.bind(new Skeleton(bones), skinned.matrixWorld);
    reboundVertices += positions.count;
    createdMeshes += 1;
  }
  return {
    root,
    addedBones: 0,
    createdMeshes,
    reboundVertices,
    warnings: meshes.length > 0
      ? ['Nearest-bone initial weights require visual refinement; existing skin weights were preserved.']
      : ['No unskinned meshes were found; existing skins were left unchanged.'],
  };
}
