import { Group, type Material, type Object3D, type SkinnedMesh, type Texture } from 'three';
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js';

export function createSceneCharacter(source: Object3D, name: string): Group {
  const figure = new Group();
  figure.name = name;
  figure.add(cloneRig(source));
  return figure;
}

function collectResources(root: Object3D | undefined) {
  const geometries = new Set<unknown>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const skeletons = new Set<SkinnedMesh['skeleton']>();
  root?.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.skeleton) skeletons.add(mesh.skeleton);
    const meshMaterials = mesh.material
      ? Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      : [];
    for (const material of meshMaterials) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if ((value as Texture)?.isTexture) textures.add(value as Texture);
      }
    }
  });
  return { geometries, materials, textures, skeletons };
}

export function disposeSceneTree(root: Object3D, ...preservedRoots: Array<Object3D | null | undefined>): void {
  const owned = collectResources(root);
  const preserved = { geometries: new Set<unknown>(), materials: new Set<Material>(), textures: new Set<Texture>(), skeletons: new Set<SkinnedMesh['skeleton']>() };
  for (const preservedRoot of preservedRoots) {
    const resources = collectResources(preservedRoot ?? undefined);
    for (const geometry of resources.geometries) preserved.geometries.add(geometry);
    for (const material of resources.materials) preserved.materials.add(material);
    for (const texture of resources.textures) preserved.textures.add(texture);
    for (const skeleton of resources.skeletons) preserved.skeletons.add(skeleton);
  }
  for (const geometry of owned.geometries) {
    if (!preserved.geometries.has(geometry)) (geometry as { dispose: () => void }).dispose();
  }
  for (const skeleton of owned.skeletons) {
    if (!preserved.skeletons.has(skeleton)) skeleton.dispose();
  }
  for (const material of owned.materials) {
    if (!preserved.materials.has(material)) material.dispose();
  }
  for (const texture of owned.textures) {
    if (!preserved.textures.has(texture)) texture.dispose();
  }
}
