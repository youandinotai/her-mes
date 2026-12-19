import {
  Bone,
  Float32BufferAttribute,
  Mesh,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import type { RigEditResult, RigRole } from './types.ts';
import { cloneRigSource, findRoleBones } from './rigModel.ts';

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
    for (const addition of additions) {
      if (skin.skeleton.bones.includes(addition)) continue;
      skin.skeleton.bones.push(addition);
      skin.skeleton.boneInverses.push(addition.matrixWorld.clone().invert());
    }
    skin.skeleton.update();
  }
  return skins;
}

function normalizedWeights(values: number[]) {
  const sum = values.reduce((total, value) => total + Math.max(0, value), 0);
  if (sum <= 1e-8) return [1, 0, 0, 0];
  return values.map((value) => Math.max(0, value) / sum);
}

function transferWeight(
  skin: SkinnedMesh,
  vertex: number,
  targetIndex: number,
  amount: number,
) {
  const indices = skin.geometry.getAttribute('skinIndex');
  const weights = skin.geometry.getAttribute('skinWeight');
  const current = [weights.getX(vertex), weights.getY(vertex), weights.getZ(vertex), weights.getW(vertex)];
  const targetAmount = Math.min(0.9, Math.max(0.05, amount));
  const retained = current.map((value) => value * (1 - targetAmount));
  retained[3] += targetAmount;
  const normalized = normalizedWeights(retained);
  indices.setW(vertex, targetIndex);
  weights.setXYZW(vertex, normalized[0], normalized[1], normalized[2], normalized[3]);
  indices.needsUpdate = true;
  weights.needsUpdate = true;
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
  const root = cloneRigSource(source);
  const boundedCount = Math.max(2, Math.min(12, Math.round(count)));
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
  for (const skin of skins) {
    const positions = skin.geometry.getAttribute('position');
    const weights = skin.geometry.getAttribute('skinWeight');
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
      if (target >= 0 && weights.getW(index) < 0.89) {
        transferWeight(skin, index, target, 0.65);
        reboundVertices += 1;
      }
    }
  }
  return {
    root,
    addedBones: additions.length,
    createdMeshes: 0,
    reboundVertices,
    warnings: [
      'Tail bones were added; no tail geometry was invented.',
      reboundVertices > 0
        ? `Transferred initial weights on ${reboundVertices} nearby vertices; inspect and refine them.`
        : 'No existing vertices were close enough behind the body for initial tail weights.',
    ],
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
  for (const skin of skins) {
    const positions = skin.geometry.getAttribute('position');
    const vertex = new Vector3();
    for (let index = 0; index < positions.count; index += 1) {
      vertex.fromBufferAttribute(positions, index).applyMatrix4(skin.matrixWorld);
      let nearest: Bone | undefined;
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
            nearestDistance = distance;
          }
        }
      }
      if (!nearest) continue;
      const target = skin.skeleton.bones.indexOf(nearest);
      if (target >= 0) {
        transferWeight(skin, index, target, 0.7);
        reboundVertices += 1;
      }
    }
  }
  return {
    root,
    addedBones: additions.length,
    createdMeshes: 0,
    reboundVertices,
    warnings: additions.length === 0
      ? ['No compatible hand or grouped finger bones were found; no finger chains were added.']
      : ['Finger chains have deterministic initial weights; refine them before production deformation.'],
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
  if (bones.length === 0) throw new Error('Create or import a rig before auto-binding meshes.');
  root.updateMatrixWorld(true);
  let reboundVertices = 0;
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
    skinned.castShadow = mesh.castShadow;
    skinned.receiveShadow = mesh.receiveShadow;
    mesh.parent?.add(skinned);
    mesh.parent?.remove(mesh);
    root.updateMatrixWorld(true);
    skinned.bind(new Skeleton(bones), skinned.matrixWorld);
    reboundVertices += positions.count;
  }
  return {
    root,
    addedBones: 0,
    createdMeshes: reboundVertices > 0 ? meshes.length : 0,
    reboundVertices,
    warnings: meshes.length > 0
      ? ['Nearest-bone initial weights require visual refinement; existing skin weights were preserved.']
      : ['No unskinned meshes were found; existing skins were left unchanged.'],
  };
}
