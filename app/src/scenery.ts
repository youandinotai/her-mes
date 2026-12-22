import * as THREE from 'three';

export type SceneryPresetId = 'control-room' | 'night-observatory' | 'forest-clearing' | 'desert-ruins';

export type ScenerySettings = {
  preset: SceneryPresetId;
  grid: boolean;
  autoOrbit: boolean;
};

type LightSpec = { color: number; intensity: number };
export type SceneryPreset = {
  id: SceneryPresetId;
  label: string;
  description: string;
  background: number;
  fog: { color: number; near: number; far: number };
  floor: { color: number; roughness: number; metalness: number };
  lighting: {
    sky: LightSpec;
    ground: LightSpec;
    key: LightSpec;
    fill: LightSpec;
    rim: LightSpec;
  };
};

export const SCENERY_PRESETS: readonly SceneryPreset[] = [
  {
    id: 'control-room',
    label: 'Control room',
    description: 'Dark metal, operational consoles, and focused studio lighting.',
    background: 0x080a0f,
    fog: { color: 0x080a0f, near: 18, far: 48 },
    floor: { color: 0x11151b, roughness: 0.72, metalness: 0.48 },
    lighting: {
      sky: { color: 0x9aa8bd, intensity: 0.5 },
      ground: { color: 0x08080a, intensity: 0.5 },
      key: { color: 0xf2f5ff, intensity: 1.45 },
      fill: { color: 0x5bb8c9, intensity: 12 },
      rim: { color: 0xd5a85c, intensity: 24 },
    },
  },
  {
    id: 'night-observatory',
    label: 'Night observatory',
    description: 'A telescope platform under cool moonlight and a local star field.',
    background: 0x030713,
    fog: { color: 0x07101f, near: 20, far: 58 },
    floor: { color: 0x151a25, roughness: 0.86, metalness: 0.18 },
    lighting: {
      sky: { color: 0x6685bb, intensity: 0.42 },
      ground: { color: 0x05070d, intensity: 0.42 },
      key: { color: 0xb8d2ff, intensity: 1.1 },
      fill: { color: 0x476b9a, intensity: 9 },
      rim: { color: 0x9d84d8, intensity: 20 },
    },
  },
  {
    id: 'forest-clearing',
    label: 'Forest clearing',
    description: 'A mossy clearing with mature trees and soft daylight.',
    background: 0x17231f,
    fog: { color: 0x263a31, near: 15, far: 43 },
    floor: { color: 0x26372a, roughness: 0.98, metalness: 0 },
    lighting: {
      sky: { color: 0xb8d5bd, intensity: 0.72 },
      ground: { color: 0x172016, intensity: 0.72 },
      key: { color: 0xffedc4, intensity: 1.7 },
      fill: { color: 0x6b9d80, intensity: 8 },
      rim: { color: 0xd4b675, intensity: 14 },
    },
  },
  {
    id: 'desert-ruins',
    label: 'Desert ruins',
    description: 'Weathered stone columns in a warm, windswept ruin.',
    background: 0x3b2b25,
    fog: { color: 0x6b4b39, near: 17, far: 50 },
    floor: { color: 0x806044, roughness: 1, metalness: 0 },
    lighting: {
      sky: { color: 0xe7c49c, intensity: 0.68 },
      ground: { color: 0x3a2419, intensity: 0.68 },
      key: { color: 0xffd29d, intensity: 1.9 },
      fill: { color: 0xb87b5d, intensity: 8 },
      rim: { color: 0xe89a65, intensity: 16 },
    },
  },
];

export const DEFAULT_SCENERY_SETTINGS: ScenerySettings = {
  preset: 'control-room',
  grid: true,
  autoOrbit: true,
};

export type SceneryHandle = {
  root: THREE.Group;
  floor: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  grid: THREE.GridHelper;
  key: THREE.DirectionalLight;
  fill: THREE.PointLight;
  rim: THREE.PointLight;
  dressing: THREE.Group;
  setGridVisible: (visible: boolean) => void;
  dispose: () => void;
};

function presetById(id: SceneryPresetId): SceneryPreset {
  return SCENERY_PRESETS.find((preset) => preset.id === id) ?? SCENERY_PRESETS[0];
}

function isSettings(value: unknown): value is ScenerySettings {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ScenerySettings>;
  return SCENERY_PRESETS.some((preset) => preset.id === candidate.preset)
    && typeof candidate.grid === 'boolean'
    && typeof candidate.autoOrbit === 'boolean';
}

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadScenerySettings(
  worldId: string,
  storage: Pick<Storage, 'getItem'> = browserStorage() as Storage,
): ScenerySettings {
  if (!worldId || !storage) return { ...DEFAULT_SCENERY_SETTINGS };
  try {
    const parsed: unknown = JSON.parse(storage.getItem(`hm_scenery_${worldId}`) || 'null');
    return isSettings(parsed) ? { ...parsed } : { ...DEFAULT_SCENERY_SETTINGS };
  } catch {
    return { ...DEFAULT_SCENERY_SETTINGS };
  }
}

export function saveScenerySettings(
  worldId: string,
  settings: ScenerySettings,
  storage: Pick<Storage, 'setItem'> = browserStorage() as Storage,
): void {
  if (!worldId || !storage || !isSettings(settings)) return;
  try {
    storage.setItem(`hm_scenery_${worldId}`, JSON.stringify(settings));
  } catch {
    // The active scene remains usable when browser storage is blocked or full.
  }
}

export function shouldAutoOrbit(settings: ScenerySettings, reducedMotion: boolean): boolean {
  return settings.autoOrbit && !reducedMotion;
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else material?.dispose();
  });
}

function addMesh(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position: [number, number, number],
  rotation: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.scale.set(...scale);
  parent.add(mesh);
  return mesh;
}

function buildControlRoom(parent: THREE.Group): void {
  const metal = new THREE.MeshStandardMaterial({ color: 0x252c35, roughness: 0.45, metalness: 0.72 });
  const screen = new THREE.MeshStandardMaterial({ color: 0x172a31, emissive: 0x3b91a0, emissiveIntensity: 0.5, roughness: 0.25 });
  addMesh(parent, 'Control dais', new THREE.CylinderGeometry(5.2, 5.5, 0.18, 64), metal, [0, -0.12, 0]);
  for (let index = 0; index < 5; index += 1) {
    const angle = -Math.PI * 0.7 + index * Math.PI * 0.35;
    const x = Math.cos(angle) * 7;
    const z = Math.sin(angle) * 7;
    addMesh(parent, `Console ${index + 1}`, new THREE.BoxGeometry(1.8, 0.85, 0.8), metal, [x, 0.42, z], [0, -angle + Math.PI / 2, 0]);
    addMesh(parent, `Console display ${index + 1}`, new THREE.BoxGeometry(1.35, 0.65, 0.06), screen, [x, 1.15, z], [-0.2, -angle + Math.PI / 2, 0]);
  }
}

function buildObservatory(parent: THREE.Group): void {
  const metal = new THREE.MeshStandardMaterial({ color: 0x303746, roughness: 0.38, metalness: 0.8 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x252a35, roughness: 0.9 });
  addMesh(parent, 'Observatory plinth', new THREE.CylinderGeometry(5.6, 5.9, 0.3, 64), stone, [0, -0.17, 0]);
  addMesh(parent, 'Telescope mount', new THREE.CylinderGeometry(0.35, 0.55, 1.5, 20), metal, [-5.8, 0.75, -3.8]);
  addMesh(parent, 'Telescope optical tube', new THREE.CylinderGeometry(0.32, 0.45, 2.8, 24), metal, [-5.8, 1.85, -3.8], [0.7, 0, -0.45]);
  const positions = new Float32Array(180 * 3);
  for (let index = 0; index < 180; index += 1) {
    const angle = index * 2.399963;
    const radius = 20 + (index % 17) * 1.7;
    positions[index * 3] = Math.cos(angle) * radius;
    positions[index * 3 + 1] = 8 + (index % 23) * 0.8;
    positions[index * 3 + 2] = Math.sin(angle) * radius;
  }
  const starsGeometry = new THREE.BufferGeometry();
  starsGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const stars = new THREE.Points(starsGeometry, new THREE.PointsMaterial({ color: 0xc9dcff, size: 0.09, sizeAttenuation: true }));
  stars.name = 'Local star field';
  parent.add(stars);
}

function buildForest(parent: THREE.Group): void {
  const bark = new THREE.MeshStandardMaterial({ color: 0x3b2d24, roughness: 1 });
  const leaves = new THREE.MeshStandardMaterial({ color: 0x284c36, roughness: 0.95 });
  for (let index = 0; index < 10; index += 1) {
    const angle = index * Math.PI * 0.2 + 0.18;
    const radius = 8.5 + (index % 3) * 1.4;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = 3.8 + (index % 4) * 0.55;
    addMesh(parent, `Tree trunk ${index + 1}`, new THREE.CylinderGeometry(0.2, 0.38, height, 10), bark, [x, height / 2, z], [0, angle, 0.03 * (index % 2 ? 1 : -1)]);
    addMesh(parent, `Tree crown ${index + 1}`, new THREE.IcosahedronGeometry(1.45 + (index % 3) * 0.18, 1), leaves, [x, height + 0.45, z], [0, angle, 0], [1, 1.35, 1]);
  }
}

function buildDesert(parent: THREE.Group): void {
  const stone = new THREE.MeshStandardMaterial({ color: 0x8c7157, roughness: 0.96 });
  for (let index = 0; index < 6; index += 1) {
    const angle = index * Math.PI / 3 + 0.3;
    const height = 2.3 + (index % 3) * 0.7;
    const x = Math.cos(angle) * 7.6;
    const z = Math.sin(angle) * 7.6;
    addMesh(parent, `Ruined column ${index + 1}`, new THREE.CylinderGeometry(0.38, 0.48, height, 12), stone, [x, height / 2, z], [0.02 * index, angle, 0.025 * (index % 2)]);
    addMesh(parent, `Column base ${index + 1}`, new THREE.BoxGeometry(1.15, 0.28, 1.15), stone, [x, 0.14, z], [0, angle, 0]);
  }
  addMesh(parent, 'Fallen lintel', new THREE.BoxGeometry(3.4, 0.45, 0.65), stone, [5.4, 0.3, -4.6], [0.12, 0.55, 0.08]);
}

export function applyScenery(scene: THREE.Scene, settings: ScenerySettings): SceneryHandle {
  const preset = presetById(settings.preset);
  const originalBackground = scene.background;
  const originalFog = scene.fog;
  const background = new THREE.Color(preset.background);
  const fog = new THREE.Fog(preset.fog.color, preset.fog.near, preset.fog.far);
  scene.background = background;
  scene.fog = fog;

  const root = new THREE.Group();
  root.name = `Scenery: ${preset.label}`;
  const hemisphere = new THREE.HemisphereLight(preset.lighting.sky.color, preset.lighting.ground.color, preset.lighting.sky.intensity);
  hemisphere.name = 'Scenery hemisphere';
  root.add(hemisphere);
  const key = new THREE.DirectionalLight(preset.lighting.key.color, preset.lighting.key.intensity);
  key.name = 'Scenery key';
  key.position.set(5, 9, 6);
  root.add(key);
  const rim = new THREE.PointLight(preset.lighting.rim.color, preset.lighting.rim.intensity, 26, 2);
  rim.name = 'Scenery rim';
  rim.position.set(-6, 2.4, -5);
  root.add(rim);
  const fill = new THREE.PointLight(preset.lighting.fill.color, preset.lighting.fill.intensity, 24, 2);
  fill.name = 'Scenery fill';
  fill.position.set(6, 3.2, 6);
  root.add(fill);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(18, 96),
    new THREE.MeshStandardMaterial({ color: preset.floor.color, roughness: preset.floor.roughness, metalness: preset.floor.metalness }),
  );
  floor.name = 'Scenery floor';
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  root.add(floor);

  const grid = new THREE.GridHelper(36, 36, 0x59616c, 0x282d34);
  grid.name = 'Scenery grid';
  grid.position.y = 0.005;
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.4;
  grid.visible = settings.grid;
  root.add(grid);

  const dressing = new THREE.Group();
  dressing.name = `${preset.label} set dressing`;
  if (preset.id === 'control-room') buildControlRoom(dressing);
  if (preset.id === 'night-observatory') buildObservatory(dressing);
  if (preset.id === 'forest-clearing') buildForest(dressing);
  if (preset.id === 'desert-ruins') buildDesert(dressing);
  root.add(dressing);
  scene.add(root);

  let disposed = false;
  return {
    root,
    floor,
    grid,
    key,
    fill,
    rim,
    dressing,
    setGridVisible: (visible) => { grid.visible = visible; },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      scene.remove(root);
      disposeTree(root);
      if (scene.background === background) scene.background = originalBackground;
      if (scene.fog === fog) scene.fog = originalFog;
    },
  };
}
