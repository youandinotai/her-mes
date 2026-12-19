import { Group, type Object3D } from 'three';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';

export function createSceneCharacter(source: Object3D, name: string): Group {
  const figure = new Group();
  figure.name = name;
  figure.add(cloneRig(source));
  return figure;
}
