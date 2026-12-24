import {
  Bone,
  Object3D,
  SkinnedMesh,
  type AnimationClip,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RIG_ROLES, type RigAudit, type RigRole, type RigSource } from './types.ts';

const MAX_LOCAL_RIG_BYTES = 100 * 1024 * 1024;

const ROLE_PATTERNS: Array<[RigRole, RegExp]> = [
  ['handLeft', /^hand[_. -]?(left|l)$|^left[_. -]?hand$/],
  ['handRight', /^hand[_. -]?(right|r)$|^right[_. -]?hand$/],
  ['fingersLeft', /^fingers?[_. -]?(left|l)$|^left[_. -]?fingers?$/],
  ['fingersRight', /^fingers?[_. -]?(right|r)$|^right[_. -]?fingers?$/],
  ['upperArmLeft', /^(upper|upperarm|arm|upper_arm)[_. -]?(left|l)$|^left[_. -]?(upperarm|arm)$/],
  ['upperArmRight', /^(upper|upperarm|arm|upper_arm)[_. -]?(right|r)$|^right[_. -]?(upperarm|arm)$/],
  ['lowerArmLeft', /^(lower|lowerarm|forearm|fore_arm)[_. -]?(left|l)$|^left[_. -]?(lowerarm|forearm)$/],
  ['lowerArmRight', /^(lower|lowerarm|forearm|fore_arm)[_. -]?(right|r)$|^right[_. -]?(lowerarm|forearm)$/],
  ['upperLegLeft', /^(upperleg|thigh|upper_leg)[_. -]?(left|l)$|^left[_. -]?(upperleg|thigh)$/],
  ['upperLegRight', /^(upperleg|thigh|upper_leg)[_. -]?(right|r)$|^right[_. -]?(upperleg|thigh)$/],
  ['lowerLegLeft', /^(lowerleg|shin|calf|lower_leg)[_. -]?(left|l)$|^left[_. -]?(lowerleg|shin)$/],
  ['lowerLegRight', /^(lowerleg|shin|calf|lower_leg)[_. -]?(right|r)$|^right[_. -]?(lowerleg|shin)$/],
  ['footLeft', /^(foot|ankle)[_. -]?(left|l)$|^left[_. -]?(foot|ankle)$/],
  ['footRight', /^(foot|ankle)[_. -]?(right|r)$|^right[_. -]?(foot|ankle)$/],
  ['wingLeft', /^(wing)[_. -]?(left|l)(?:[_. -]?\d+)?$|^left[_. -]?wing/],
  ['wingRight', /^(wing)[_. -]?(right|r)(?:[_. -]?\d+)?$|^right[_. -]?wing/],
  ['tail', /^tail/],
  ['head', /^head$/],
  ['neck', /^neck$/],
  ['chest', /^(chest|upperchest|upper_chest)$/],
  ['spine', /^spine/],
  ['pelvis', /^(pelvis|hips|hip)$/],
  ['root', /^(figure|root|world|motion_rig)$/],
];

export function canonicalBoneRole(name: string): RigRole | null {
  const normalized = name.trim().toLowerCase().replace(/\s+/g, '_');
  return ROLE_PATTERNS.find(([, pattern]) => pattern.test(normalized))?.[0] ?? null;
}

function declaredRigRole(object: Object3D): RigRole | null {
  const declared = object.userData?.rigRole;
  return typeof declared === 'string' && (RIG_ROLES as readonly string[]).includes(declared) ? declared as RigRole : null;
}

export function findRoleBones(root: Object3D): Map<RigRole, Bone[]> {
  const result = new Map<RigRole, Bone[]>();
  root.traverse((object) => {
    if (!(object as Bone).isBone) return;
    // Models with vendor bone names (VRM humanoid, MMD standard bones) carry
    // their role on the bone; everything else falls back to name patterns.
    const role = declaredRigRole(object) ?? canonicalBoneRole(object.name);
    if (!role) return;
    const bones = result.get(role) ?? [];
    bones.push(object as Bone);
    result.set(role, bones);
  });
  return result;
}

export function validateRig(root: Object3D): string[] {
  const errors: string[] = [];
  root.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const position = mesh.geometry.getAttribute('position');
    const skinIndex = mesh.geometry.getAttribute('skinIndex');
    const skinWeight = mesh.geometry.getAttribute('skinWeight');
    if (!position || !skinIndex || !skinWeight) {
      errors.push(`${mesh.name || 'unnamed mesh'}: missing position or skin attributes`);
      return;
    }
    if (skinIndex.count !== position.count || skinWeight.count !== position.count) {
      errors.push(`${mesh.name || 'unnamed mesh'}: skin attribute counts do not match vertices`);
      return;
    }
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      let sum = 0;
      for (let influence = 0; influence < 4; influence += 1) {
        const weight = skinWeight.getComponent(vertex, influence);
        const index = skinIndex.getComponent(vertex, influence);
        if (!Number.isFinite(weight) || !Number.isFinite(index)) {
          errors.push(`${mesh.name || 'unnamed mesh'}: non-finite skin influence at vertex ${vertex}`);
          return;
        }
        if (weight < 0) errors.push(`${mesh.name || 'unnamed mesh'}: negative weight at vertex ${vertex}`);
        if (!Number.isInteger(index) || index < 0 || index >= mesh.skeleton.bones.length) {
          errors.push(`${mesh.name || 'unnamed mesh'}: bone index out of range at vertex ${vertex}`);
        }
        sum += weight;
      }
      if (sum <= 1e-8) errors.push(`${mesh.name || 'unnamed mesh'}: zero-weight vertex ${vertex}`);
    }
  });
  return [...new Set(errors)];
}

export function assertAcceptableRig(root: Object3D): void {
  let meaningfulContent = false;
  root.traverse((object) => {
    if ((object as Bone).isBone || (object as SkinnedMesh).isMesh) meaningfulContent = true;
  });
  if (!meaningfulContent) throw new Error('The local file is empty; it contains no mesh or bones to rig.');
  const errors = validateRig(root);
  if (errors.length > 0) throw new Error(`Rig validation failed: ${errors.join(' ')}`);
}

export function inspectRig(root: Object3D): RigAudit {
  let meshes = 0;
  let skinnedMeshes = 0;
  let bones = 0;
  let skinnedVertices = 0;
  root.traverse((object) => {
    if ((object as SkinnedMesh).isMesh) meshes += 1;
    if ((object as SkinnedMesh).isSkinnedMesh) {
      skinnedMeshes += 1;
      skinnedVertices += (object as SkinnedMesh).geometry.getAttribute('position')?.count ?? 0;
    }
    if ((object as Bone).isBone) bones += 1;
  });
  return {
    meshes,
    skinnedMeshes,
    bones,
    skinnedVertices,
    clips: ((root as Object3D & { animations?: AnimationClip[] }).animations ?? []).length,
    roles: [...findRoleBones(root).keys()],
    errors: validateRig(root),
  };
}

export function cloneRigSource(root: Object3D): Object3D {
  const clone = cloneSkeleton(root);
  clone.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isMesh) mesh.geometry = mesh.geometry.clone();
  });
  (clone as Object3D & { animations?: AnimationClip[] }).animations =
    (root as Object3D & { animations?: AnimationClip[] }).animations ?? [];
  return clone;
}

function assertEmbeddedResources(document: any): void {
  for (const collection of [document?.buffers, document?.images]) {
    if (!Array.isArray(collection)) continue;
    for (const entry of collection) {
      if (entry?.uri && !String(entry.uri).startsWith('data:')) {
        throw new Error('External resources are not allowed; use GLB or self-contained glTF.');
      }
    }
  }
}

function glbJson(bytes: ArrayBuffer): any {
  const view = new DataView(bytes);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Not a valid GLB file.');
  }
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLength > bytes.byteLength) {
    throw new Error('Not a valid GLB JSON chunk.');
  }
  return JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)));
}

export async function loadLocalRig(file: File): Promise<Object3D> {
  if (file.size > MAX_LOCAL_RIG_BYTES) throw new Error('Rig files must be 100 MB or smaller.');
  const extension = file.name.toLowerCase().split('.').pop();
  if (extension !== 'glb' && extension !== 'gltf') throw new Error('Choose a .glb or self-contained .gltf file.');
  const bytes = await file.arrayBuffer();
  let document: any;
  if (extension === 'glb') document = glbJson(bytes);
  else {
    try { document = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { throw new Error('Not a valid glTF JSON file.'); }
  }
  if (document?.asset?.version !== '2.0') throw new Error('Only valid glTF 2.0 rigs are supported.');
  assertEmbeddedResources(document);
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(extension === 'glb' ? bytes : JSON.stringify(document), '');
  assertAcceptableRig(gltf.scene);
  gltf.scene.animations = gltf.animations;
  (gltf.scene as Object3D & { rigSource?: RigSource }).rigSource = {
    name: file.name,
    root: gltf.scene,
    clips: gltf.animations,
  };
  return gltf.scene;
}
