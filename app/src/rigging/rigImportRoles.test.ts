// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Group } from 'three';
import { findRoleBones } from './rigModel.ts';
import { mmdBoneRole, mmdRolePlan } from './mmdRig.ts';
import { vrmRolePlan } from './vrmRig.ts';

test('VRM humanoid plan maps standard bones and uses upperChest only as a chest fallback', () => {
  const names = ['hips', 'spine', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'leftIndexProximal', 'rightIndexProximal', 'upperChest'];
  const withoutChest = vrmRolePlan((name) => names.includes(name));
  assert.equal(withoutChest.hips, 'pelvis');
  assert.equal(withoutChest.upperChest, 'chest');
  assert.equal(withoutChest.leftUpperArm, 'upperArmLeft');
  assert.equal(withoutChest.rightFoot, 'footRight');
  assert.equal(withoutChest.leftIndexProximal, 'fingersLeft');
  const withChest = vrmRolePlan((name) => [...names, 'chest'].includes(name));
  assert.equal(withChest.chest, 'chest');
  assert.equal(withChest.upperChest, undefined);
});

test('MMD bone names map to rig roles in Japanese and English', () => {
  assert.equal(mmdBoneRole('センター'), 'root');
  assert.equal(mmdBoneRole('下半身'), 'pelvis');
  assert.equal(mmdBoneRole('上半身'), 'spine');
  assert.equal(mmdBoneRole('上半身2'), 'chest');
  assert.equal(mmdBoneRole('左腕'), 'upperArmLeft');
  assert.equal(mmdBoneRole('左ひじ'), 'lowerArmLeft');
  assert.equal(mmdBoneRole('左手首'), 'handLeft');
  assert.equal(mmdBoneRole('右足首'), 'footRight');
  assert.equal(mmdBoneRole('Left Elbow'), 'lowerArmLeft');
  assert.equal(mmdBoneRole('upper_body_2'), 'chest');
  assert.equal(mmdBoneRole('左足ＩＫ'), null);
  const plan = mmdRolePlan(['センター', '下半身', '左腕', '左腕', '髪']);
  assert.deepEqual(plan, { 'センター': 'root', '下半身': 'pelvis', '左腕': 'upperArmLeft' });
});

test('bones with a declared rigRole override name heuristics', () => {
  const root = new Group();
  const hips = new Bone();
  hips.name = 'J_Bip_C_Hips';
  hips.userData.rigRole = 'pelvis';
  const head = new Bone();
  head.name = 'head';
  head.userData.rigRole = 'not-a-role';
  const custom = new Bone();
  custom.name = 'Left Arm';
  custom.userData.rigRole = 'upperArmLeft';
  root.add(hips, head, custom);
  const roles = findRoleBones(root);
  assert.deepEqual(roles.get('pelvis'), [hips]);
  assert.deepEqual(roles.get('head'), [head]);
  assert.deepEqual(roles.get('upperArmLeft'), [custom]);
});
