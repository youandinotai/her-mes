import type { AnimationClip, Object3D } from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export async function exportRig(root: Object3D, clip?: AnimationClip): Promise<ArrayBuffer> {
  const result = await new GLTFExporter().parseAsync(root, {
    binary: true,
    animations: clip ? [clip] : [],
  });
  if (!(result instanceof ArrayBuffer)) throw new Error('GLB exporter did not return a binary buffer.');
  return result;
}
