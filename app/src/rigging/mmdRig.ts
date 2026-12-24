import { Box3, LoadingManager, Vector3, type Object3D, type SkinnedMesh } from 'three';
import { assertAcceptableRig } from './rigModel.ts';
import type { RigRole, RigSource } from './types.ts';
import { archiveBasename, bytesToBlob, readZip, zipBytes } from './zip.ts';

/**
 * MMD (PMX / PMD) import for Rig Studio using Three.js's own MMDLoader, so no
 * extra runtime is added. A model can be a bare `.pmx`/`.pmd` or a `.zip` with
 * the model and its textures; archive handling follows AIRI's `stage-ui-mmd`
 * package (MIT License, Copyright 2024-PRESENT Neko Ayaka).
 */

export const MMD_MAX_BYTES = 100 * 1024 * 1024;

const MMD_BONE_ROLES: Record<string, RigRole> = {
  'センター': 'root',
  '全ての親': 'root',
  '下半身': 'pelvis',
  '上半身': 'spine',
  '上半身2': 'chest',
  '首': 'neck',
  '頭': 'head',
  '左腕': 'upperArmLeft',
  '左ひじ': 'lowerArmLeft',
  '左手首': 'handLeft',
  '右腕': 'upperArmRight',
  '右ひじ': 'lowerArmRight',
  '右手首': 'handRight',
  '左足': 'upperLegLeft',
  '左ひざ': 'lowerLegLeft',
  '左足首': 'footLeft',
  '右足': 'upperLegRight',
  '右ひざ': 'lowerLegRight',
  '右足首': 'footRight',
};

const MMD_ENGLISH_BONE_ROLES: Record<string, RigRole> = {
  center: 'root',
  'all parent': 'root',
  'lower body': 'pelvis',
  'upper body': 'spine',
  'upper body 2': 'chest',
  'upper body2': 'chest',
  neck: 'neck',
  head: 'head',
  'left arm': 'upperArmLeft',
  'left elbow': 'lowerArmLeft',
  'left wrist': 'handLeft',
  'right arm': 'upperArmRight',
  'right elbow': 'lowerArmRight',
  'right wrist': 'handRight',
  'left leg': 'upperLegLeft',
  'left knee': 'lowerLegLeft',
  'left ankle': 'footLeft',
  'right leg': 'upperLegRight',
  'right knee': 'lowerLegRight',
  'right ankle': 'footRight',
};

/** Maps a standard MMD bone name (Japanese or English) to a rig role. */
export function mmdBoneRole(name: string): RigRole | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (MMD_BONE_ROLES[trimmed]) return MMD_BONE_ROLES[trimmed]!;
  const normalized = trimmed.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return MMD_ENGLISH_BONE_ROLES[normalized] ?? null;
}

/** Assigns rig roles for every MMD bone name that matches the standard skeleton. */
export function mmdRolePlan(boneNames: string[]): Record<string, RigRole> {
  const plan: Record<string, RigRole> = {};
  for (const name of boneNames) {
    const role = mmdBoneRole(name);
    if (role && !(role in plan)) plan[name] = role;
  }
  return plan;
}

const MISSING_TEXTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const IMAGE_FILE = /\.(png|jpe?g|bmp|gif|webp)$/i;
const TARGET_HEIGHT = 1.7;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function loadMmdRig(file: File): Promise<Object3D> {
  if (file.size > MMD_MAX_BYTES) throw new Error('Rig files must be 100 MB or smaller.');
  const lower = file.name.toLowerCase();
  const extension = lower.split('.').pop() ?? '';
  if (extension !== 'zip' && extension !== 'pmx' && extension !== 'pmd') {
    throw new Error('Choose an MMD .pmx or .pmd file, or a .zip with the model and its textures.');
  }

  const input = new Uint8Array(await file.arrayBuffer());
  const created: string[] = [];
  try {
    let modelBytes: Uint8Array = input;
    let modelName = file.name;
    const textureUrls = new Map<string, string>();

    if (extension === 'zip') {
      let zip;
      try {
        zip = await readZip(input);
      } catch {
        throw new Error('That file is not a readable ZIP archive.');
      }
      const paths = Object.keys(zip.files).filter((path) => {
        const entry = zip.files[path];
        return Boolean(entry && !entry.dir) && !path.split('/').some((segment) => segment === '__MACOSX' || segment === '.DS_Store' || segment.startsWith('._'));
      }).sort((a, b) => a.localeCompare(b));
      const models = paths
        .filter((path) => /\.(pmx|pmd)$/i.test(path))
        .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
      if (models.length === 0) throw new Error('MMD archive must contain a .pmx or .pmd model file.');
      const modelPath = models[0]!;
      modelName = archiveBasename(modelPath);
      modelBytes = await zipBytes(zip, modelPath);
      for (const path of paths.filter((candidate) => candidate !== modelPath && IMAGE_FILE.test(candidate))) {
        const bytes = await zipBytes(zip, path);
        const url = URL.createObjectURL(bytesToBlob(bytes));
        created.push(url);
        const key = archiveBasename(path).toLowerCase();
        if (!textureUrls.has(key)) textureUrls.set(key, url);
      }
    }

    const modelUrl = URL.createObjectURL(bytesToBlob(modelBytes));
    created.push(modelUrl);
    const modelKey = modelName.toLowerCase();

    const manager = new LoadingManager();
    manager.setURLModifier((requested) => {
      if (requested.startsWith('data:')) return requested;
      const clean = requested.split(/[?#]/)[0];
      const base = safeDecode(clean).replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
      if (base === modelKey) return modelUrl;
      const textureUrl = textureUrls.get(base);
      if (textureUrl) return textureUrl;
      // A bare PMX/PMD cannot carry its textures. Missing ones become a 1x1
      // transparent pixel instead of a request to the studio server.
      return IMAGE_FILE.test(base) ? MISSING_TEXTURE : requested;
    });

    const { MMDLoader } = await import('three/examples/jsm/loaders/MMDLoader.js');
    const loader = new MMDLoader(manager);
    loader.setResourcePath('mmd/');
    const mesh = await new Promise<SkinnedMesh>((resolve, reject) => {
      loader.load(modelUrl, (loaded) => resolve(loaded as SkinnedMesh), undefined, (error) => {
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    }).catch((error: unknown) => {
      throw new Error(`The MMD model could not be read: ${error instanceof Error ? error.message : 'invalid PMX/PMD data'}`);
    });

    if (!(mesh as SkinnedMesh).isSkinnedMesh || !mesh.skeleton) {
      throw new Error('The MMD model has no skinned mesh or skeleton to rig.');
    }
    const plan = mmdRolePlan(mesh.skeleton.bones.map((bone) => bone.name));
    for (const bone of mesh.skeleton.bones) {
      const role = plan[bone.name];
      if (role) bone.userData.rigRole = role;
    }

    // MMD units are much larger than studio units. Fit the model to the stage
    // height and put its feet on the floor ring.
    mesh.updateMatrixWorld(true);
    const initial = new Box3().setFromObject(mesh);
    if (!initial.isEmpty()) {
      const size = initial.getSize(new Vector3());
      if (size.y > 1e-6) {
        mesh.scale.multiplyScalar(TARGET_HEIGHT / size.y);
        mesh.updateMatrixWorld(true);
        const fitted = new Box3().setFromObject(mesh);
        if (!fitted.isEmpty()) {
          const center = fitted.getCenter(new Vector3());
          mesh.position.x -= center.x;
          mesh.position.y -= fitted.min.y;
          mesh.position.z -= center.z;
          mesh.updateMatrixWorld(true);
        }
      }
    }

    assertAcceptableRig(mesh);
    mesh.animations = [];
    (mesh as Object3D & { rigSource?: RigSource }).rigSource = {
      name: file.name,
      root: mesh,
      clips: [],
    };
    return mesh;
  } finally {
    for (const url of created) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* already revoked */
      }
    }
  }
}
