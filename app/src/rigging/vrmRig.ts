import type { Object3D } from 'three';
import { assertAcceptableRig } from './rigModel.ts';
import type { RigRole, RigSource } from './types.ts';

/**
 * VRM import for Rig Studio. A `.vrm` file is a GLB with VRM humanoid data;
 * `@pixiv/three-vrm` (MIT) reads both VRM 0.x and VRM 1.0. Humanoid bones are
 * tagged with `userData.rigRole` so the audit and motion presets find them
 * even when the file uses vendor bone names.
 */

export const VRM_MAX_BYTES = 100 * 1024 * 1024;

export const VRM_HUMANOID_ROLES: Record<string, RigRole> = {
  hips: 'pelvis',
  spine: 'spine',
  chest: 'chest',
  neck: 'neck',
  head: 'head',
  leftUpperArm: 'upperArmLeft',
  leftLowerArm: 'lowerArmLeft',
  leftHand: 'handLeft',
  rightUpperArm: 'upperArmRight',
  rightLowerArm: 'lowerArmRight',
  rightHand: 'handRight',
  leftUpperLeg: 'upperLegLeft',
  leftLowerLeg: 'lowerLegLeft',
  leftFoot: 'footLeft',
  rightUpperLeg: 'upperLegRight',
  rightLowerLeg: 'lowerLegRight',
  rightFoot: 'footRight',
  leftIndexProximal: 'fingersLeft',
  rightIndexProximal: 'fingersRight',
};

/**
 * Chooses which VRM humanoid bones become rig roles. `has(name)` says whether
 * the avatar has that humanoid bone. `upperChest` is used for the chest role
 * only when the avatar has no `chest` bone, so one role never drives two
 * torso bones at once.
 */
export function vrmRolePlan(has: (humanBone: string) => boolean): Record<string, RigRole> {
  const plan: Record<string, RigRole> = {};
  for (const [humanBone, role] of Object.entries(VRM_HUMANOID_ROLES)) {
    if (role === 'chest') continue;
    if (has(humanBone)) plan[humanBone] = role;
  }
  if (has('chest')) plan.chest = 'chest';
  else if (has('upperChest')) plan.upperChest = 'chest';
  return plan;
}

export async function loadVrmRig(file: File): Promise<Object3D> {
  if (file.size > VRM_MAX_BYTES) throw new Error('Rig files must be 100 MB or smaller.');
  if (!file.name.toLowerCase().endsWith('.vrm')) throw new Error('Choose a .vrm file.');
  const bytes = await file.arrayBuffer();

  const [{ GLTFLoader }, { VRMLoaderPlugin, VRMUtils }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('@pixiv/three-vrm'),
  ]);
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  let gltf: Awaited<ReturnType<typeof loader.parseAsync>>;
  try {
    gltf = await loader.parseAsync(bytes, '');
  } catch (error) {
    throw new Error(`The VRM file could not be read: ${error instanceof Error ? error.message : 'invalid GLB data'}`);
  }
  const vrm = gltf.userData?.vrm;
  if (!vrm) throw new Error('The file has no VRM data. Choose a valid VRM 0.x or VRM 1.0 file.');

  if (vrm.meta?.metaVersion === '0') VRMUtils.rotateVRM0(vrm);

  const plan = vrmRolePlan((name) => Boolean(vrm.humanoid?.getRawBoneNode(name as never)));
  for (const [humanBone, role] of Object.entries(plan)) {
    const bone = vrm.humanoid.getRawBoneNode(humanBone as never);
    if (bone) bone.userData.rigRole = role;
  }
  vrm.update(0);

  assertAcceptableRig(gltf.scene);
  gltf.scene.animations = gltf.animations;
  (gltf.scene as Object3D & { rigSource?: RigSource }).rigSource = {
    name: file.name,
    root: gltf.scene,
    clips: gltf.animations,
  };
  return gltf.scene;
}
