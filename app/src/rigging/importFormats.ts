/**
 * Rig Studio import menu. The order and labels follow AIRI's model Import
 * menu (Live2D, VRM, Spine, MMD, Tachie); GLB / glTF stays as the existing
 * local rig import and keeps working the same way.
 */

export type RigImportFormat = 'live2d' | 'vrm' | 'spine' | 'mmd' | 'tachie' | 'glb';

export interface RigImportFormatInfo {
  id: RigImportFormat;
  label: string;
  accept: string;
  hint: string;
  twoDimensional: boolean;
}

export const RIG_IMPORT_FORMATS: RigImportFormatInfo[] = [
  {
    id: 'live2d',
    label: 'Live2D',
    accept: '.zip,application/zip',
    hint: 'Cubism 4 .zip with a .model3.json',
    twoDimensional: true,
  },
  {
    id: 'vrm',
    label: 'VRM',
    accept: '.vrm',
    hint: 'VRM 0.x or VRM 1.0 avatar file',
    twoDimensional: false,
  },
  {
    id: 'spine',
    label: 'Spine',
    accept: '.zip,application/zip',
    hint: 'Spine 4.0, 4.1 or 4.2 .zip (skeleton, atlas, textures)',
    twoDimensional: true,
  },
  {
    id: 'mmd',
    label: 'MMD',
    accept: '.zip,.pmx,.pmd,application/zip',
    hint: 'PMX or PMD model, bare or in a .zip with its textures',
    twoDimensional: false,
  },
  {
    id: 'tachie',
    label: 'Tachie',
    accept: '.tachie.zip,.zip,application/zip',
    hint: '.tachie.zip with emotion images (neutral is required)',
    twoDimensional: true,
  },
  {
    id: 'glb',
    label: 'GLB / glTF',
    accept: '.glb,.gltf',
    hint: 'Existing local rig import (GLB or self-contained glTF)',
    twoDimensional: false,
  },
];

export function importFormatInfo(id: RigImportFormat): RigImportFormatInfo {
  const format = RIG_IMPORT_FORMATS.find((candidate) => candidate.id === id);
  if (!format) throw new Error(`Unknown import format: ${id}`);
  return format;
}

/** Menu entries for the 2D stage, in AIRI's order. */
export const TWO_D_IMPORT_FORMATS = RIG_IMPORT_FORMATS.filter((format) => format.twoDimensional);

/** Menu entries that become a Three.js rig in the live scene. */
export const THREE_D_IMPORT_FORMATS = RIG_IMPORT_FORMATS.filter((format) => !format.twoDimensional);
