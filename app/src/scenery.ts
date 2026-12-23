import * as THREE from 'three';

export type SceneryPresetId = 'control-room' | 'night-observatory' | 'forest-clearing' | 'desert-ruins';

export type ScenerySettings = {
  preset: SceneryPresetId;
  grid: boolean;
  autoOrbit: boolean;
};

type LightSpec = { color: number; intensity: number };
type SkySpec = {
  top: number;
  horizon: number;
  halo: number;
  haloDirection: [number, number, number];
};
export type SceneryPreset = {
  id: SceneryPresetId;
  label: string;
  description: string;
  background: number;
  fog: { color: number; near: number; far: number };
  floor: { color: number; roughness: number; metalness: number };
  sky: SkySpec;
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
    sky: { top: 0x04060b, horizon: 0x101a26, halo: 0x3d94a6, haloDirection: [0, 1, -0.6] },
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
    sky: { top: 0x02040c, horizon: 0x172a4c, halo: 0x9fb6ff, haloDirection: [-0.42, 0.5, -0.76] },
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
    sky: { top: 0x1b3d38, horizon: 0x8cb58c, halo: 0xffedb8, haloDirection: [-0.5, 0.42, -0.76] },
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
    sky: { top: 0x42291f, horizon: 0xe0a672, halo: 0xffcf8a, haloDirection: [0.5, 0.3, -0.81] },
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
  backdrop: THREE.Group;
  setGridVisible: (visible: boolean) => void;
  update: (elapsed: number) => void;
  dispose: () => void;
};

type Ticker = (elapsed: number) => void;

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
  if (material instanceof THREE.MeshStandardMaterial) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  parent.add(mesh);
  return mesh;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addGlow(parent: THREE.Object3D, name: string, color: number, radius: number, position: [number, number, number]): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(...position);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 32, 24),
    new THREE.MeshBasicMaterial({ color, fog: false }),
  );
  core.name = `${name} disc`;
  group.add(core);
  for (const [scale, opacity] of [[1.7, 0.16], [2.6, 0.07]] as const) {
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * scale, 24, 16),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    halo.name = `${name} halo ${scale}`;
    group.add(halo);
  }
  parent.add(group);
  return group;
}

function buildSkyDome(preset: SceneryPreset): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(100, 48, 24);
  const position = geometry.getAttribute('position');
  const top = new THREE.Color(preset.sky.top);
  const horizon = new THREE.Color(preset.sky.horizon);
  const halo = new THREE.Color(preset.sky.halo);
  const direction = new THREE.Vector3(...preset.sky.haloDirection).normalize();
  const colors = new Float32Array(position.count * 3);
  const dir = new THREE.Vector3();
  const color = new THREE.Color();
  for (let index = 0; index < position.count; index += 1) {
    dir.fromBufferAttribute(position, index).normalize();
    const height = THREE.MathUtils.smoothstep(dir.y, -0.1, 0.72);
    color.copy(horizon).lerp(top, height);
    const streak = Math.pow(Math.max(dir.dot(direction), 0), 5);
    color.lerp(halo, Math.min(0.85, streak * 0.85));
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const dome = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }),
  );
  dome.name = `Sky dome: ${preset.label}`;
  dome.renderOrder = -2;
  return dome;
}

function buildStars(count: number, seed: number, radius = 92): THREE.Points {
  const rng = createRng(seed);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const palette = [new THREE.Color(0xcfe0ff), new THREE.Color(0xffffff), new THREE.Color(0xffe8c8), new THREE.Color(0x9fb6ff)];
  for (let index = 0; index < count; index += 1) {
    const azimuth = rng() * Math.PI * 2;
    const elevation = 0.06 + rng() * 0.94;
    const flat = Math.sqrt(Math.max(0, 1 - elevation * elevation));
    positions[index * 3] = Math.cos(azimuth) * flat * radius;
    positions[index * 3 + 1] = elevation * radius;
    positions[index * 3 + 2] = Math.sin(azimuth) * flat * radius;
    const tint = palette[Math.floor(rng() * palette.length)];
    const brightness = 0.5 + rng() * 0.5;
    colors[index * 3] = tint.r * brightness;
    colors[index * 3 + 1] = tint.g * brightness;
    colors[index * 3 + 2] = tint.b * brightness;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const stars = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      size: 0.24,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      fog: false,
    }),
  );
  stars.name = 'Local star field';
  stars.renderOrder = -1;
  return stars;
}

function addHorizonRing(
  parent: THREE.Object3D,
  options: { name: string; count: number; radius: number; spread: number; minHeight: number; maxHeight: number; minBase: number; maxBase: number; color: number; seed: number },
): void {
  const rng = createRng(options.seed);
  const material = new THREE.MeshStandardMaterial({ color: options.color, roughness: 1, metalness: 0 });
  for (let index = 0; index < options.count; index += 1) {
    const angle = (index / options.count) * Math.PI * 2 + rng() * 0.3;
    const distance = options.radius * (1 - options.spread / 2 + rng() * options.spread);
    const height = options.minHeight + rng() * (options.maxHeight - options.minHeight);
    const base = options.minBase + rng() * (options.maxBase - options.minBase);
    const ridge = addMesh(
      parent,
      `${options.name} ${index + 1}`,
      new THREE.ConeGeometry(base, height, 7),
      material,
      [Math.cos(angle) * distance, height / 2 - 0.4, Math.sin(angle) * distance],
      [0, rng() * Math.PI, 0],
      [1.3, 1, 1],
    );
    // Horizon ridges sit outside the shadow box and stay shadow-free.
    ridge.castShadow = false;
    ridge.receiveShadow = false;
  }
}

function addMistRing(parent: THREE.Object3D, color: number, opacity: number, inner: number, outer: number, ticks: Ticker[]): THREE.Mesh {
  const mist = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, 64),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }),
  );
  mist.name = 'Ground mist';
  mist.rotation.x = -Math.PI / 2;
  mist.position.y = 0.05;
  parent.add(mist);
  ticks.push((elapsed) => { mist.rotation.z = elapsed * 0.012; });
  return mist;
}

function addMotes(
  parent: THREE.Object3D,
  name: string,
  count: number,
  seed: number,
  options: { color: number; size: number; opacity: number; minY: number; maxY: number; minRadius: number; maxRadius: number; blending?: THREE.Blending },
  ticks: Ticker[],
): THREE.Points {
  const rng = createRng(seed);
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    const angle = rng() * Math.PI * 2;
    const distance = options.minRadius + rng() * (options.maxRadius - options.minRadius);
    positions[index * 3] = Math.cos(angle) * distance;
    positions[index * 3 + 1] = options.minY + rng() * (options.maxY - options.minY);
    positions[index * 3 + 2] = Math.sin(angle) * distance;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: options.color,
    size: options.size,
    sizeAttenuation: true,
    transparent: true,
    opacity: options.opacity,
    depthWrite: false,
    fog: false,
    blending: options.blending ?? THREE.NormalBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.name = name;
  parent.add(points);
  ticks.push((elapsed) => {
    points.rotation.y = elapsed * 0.03;
    points.position.y = Math.sin(elapsed * 0.6) * 0.1;
    material.opacity = (options.opacity * 0.72) + (options.opacity * 0.28) * (0.5 + 0.5 * Math.sin(elapsed * 1.4));
  });
  return points;
}

type PulseLight = { material: THREE.MeshBasicMaterial; speed: number; phase: number };

function addBlinker(
  parent: THREE.Object3D,
  lights: PulseLight[],
  name: string,
  color: number,
  position: [number, number, number],
  phase: number,
): void {
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
  addMesh(parent, name, new THREE.SphereGeometry(0.055, 8, 6), material, position);
  lights.push({ material, speed: 1.1 + (phase % 2.3), phase });
}

function addPulseTicker(lights: PulseLight[], ticks: Ticker[]): void {
  if (lights.length === 0) return;
  ticks.push((elapsed) => {
    for (const light of lights) {
      light.material.opacity = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(elapsed * light.speed + light.phase));
    }
  });
}

function buildControlRoom(dressing: THREE.Group, ticks: Ticker[]): void {
  const metal = new THREE.MeshStandardMaterial({ color: 0x252c35, roughness: 0.45, metalness: 0.72 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x141920, roughness: 0.52, metalness: 0.62 });
  const screen = new THREE.MeshStandardMaterial({ color: 0x172a31, emissive: 0x3b91a0, emissiveIntensity: 0.7, roughness: 0.25 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x44505f, roughness: 0.34, metalness: 0.86 });
  const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x5bd6e6 });
  const amberGlow = new THREE.MeshBasicMaterial({ color: 0xf2b85a });
  const warmGlow = new THREE.MeshBasicMaterial({ color: 0xfff0c8 });
  const lights: PulseLight[] = [];

  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(11.6, 11.6, 8.4, 48, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x0c1118, roughness: 0.62, metalness: 0.45, side: THREE.BackSide }),
  );
  wall.name = 'Control room wall';
  wall.position.y = 4.1;
  wall.receiveShadow = true;
  dressing.add(wall);

  for (const height of [2.6, 5.9]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(11.45, 0.035, 6, 72), cyanGlow);
    ring.name = `Wall light band ${height}`;
    ring.rotation.x = Math.PI / 2;
    ring.position.y = height;
    dressing.add(ring);
  }
  for (let index = 0; index < 12; index += 1) {
    const angle = (index / 12) * Math.PI * 2;
    addMesh(
      dressing,
      `Wall rib ${index + 1}`,
      new THREE.BoxGeometry(0.22, 8.2, 0.18),
      darkMetal,
      [Math.cos(angle) * 11.4, 4.0, Math.sin(angle) * 11.4],
      [0, -angle + Math.PI / 2, 0],
    );
  }

  const ceilingRing = new THREE.Mesh(new THREE.TorusGeometry(8.6, 0.09, 8, 72), warmGlow);
  ceilingRing.name = 'Ceiling light ring';
  ceilingRing.rotation.x = Math.PI / 2;
  ceilingRing.position.y = 8.2;
  dressing.add(ceilingRing);
  for (let index = 0; index < 4; index += 1) {
    const angle = Math.PI * 0.25 + index * Math.PI * 0.5;
    addMesh(
      dressing,
      `Ceiling beam ${index + 1}`,
      new THREE.BoxGeometry(0.28, 0.14, 5.2),
      darkMetal,
      [Math.cos(angle) * 5.6, 8.34, Math.sin(angle) * 5.6],
      [0, -angle + Math.PI / 2, 0],
    );
  }

  addMesh(dressing, 'Control dais', new THREE.CylinderGeometry(5.2, 5.5, 0.18, 64), metal, [0, -0.12, 0]);
  addMesh(dressing, 'Control dais step', new THREE.CylinderGeometry(6.3, 6.55, 0.1, 64), darkMetal, [0, -0.2, 0]);
  const daisRing = new THREE.Mesh(new THREE.TorusGeometry(5.05, 0.035, 8, 96), cyanGlow);
  daisRing.name = 'Dais light ring';
  daisRing.rotation.x = Math.PI / 2;
  daisRing.position.y = 0.0;
  dressing.add(daisRing);

  const indicatorColors = [0x5bd6e6, 0xf2b85a, 0xfff0c8];
  for (let index = 0; index < 5; index += 1) {
    const angle = -Math.PI * 0.7 + index * Math.PI * 0.35;
    const x = Math.cos(angle) * 7;
    const z = Math.sin(angle) * 7;
    const yaw = -angle + Math.PI / 2;
    addMesh(dressing, `Console ${index + 1}`, new THREE.BoxGeometry(1.9, 0.9, 0.85), metal, [x, 0.45, z], [0, yaw, 0]);
    addMesh(dressing, `Console kick ${index + 1}`, new THREE.BoxGeometry(2.02, 0.14, 0.96), darkMetal, [x, 0.07, z], [0, yaw, 0]);
    addMesh(dressing, `Console display ${index + 1}`, new THREE.BoxGeometry(1.45, 0.68, 0.06), screen, [x, 1.22, z], [-0.22, yaw, 0]);
    addMesh(dressing, `Console trim ${index + 1}`, new THREE.BoxGeometry(1.62, 0.06, 0.1), trim, [x, 1.6, z], [-0.22, yaw, 0]);
    for (let light = 0; light < 3; light += 1) {
      const offset = (light - 1) * 0.46;
      const lx = Math.cos(angle) * 6.52 - Math.sin(angle) * offset;
      const lz = Math.sin(angle) * 6.52 + Math.cos(angle) * offset;
      addBlinker(dressing, lights, `Console light ${index + 1}.${light + 1}`, indicatorColors[light], [lx, 1.02, lz], index * 0.9 + light * 1.3);
    }
  }

  const rackLedColors = [0x5bd6e6, 0x7ee08a, 0xf2b85a];
  for (let index = 0; index < 6; index += 1) {
    const angle = (index / 6) * Math.PI * 2 + 0.52;
    const x = Math.cos(angle) * 9.9;
    const z = Math.sin(angle) * 9.9;
    const yaw = -angle + Math.PI / 2;
    addMesh(dressing, `Server rack ${index + 1}`, new THREE.BoxGeometry(1.05, 2.6, 0.8), darkMetal, [x, 1.3, z], [0, yaw, 0]);
    addMesh(dressing, `Server rack cap ${index + 1}`, new THREE.BoxGeometry(1.15, 0.1, 0.9), trim, [x, 2.64, z], [0, yaw, 0]);
    for (let led = 0; led < 6; led += 1) {
      const offset = (led % 2 === 0 ? -0.26 : 0.26);
      const row = Math.floor(led / 2);
      const lx = Math.cos(angle) * 9.44 - Math.sin(angle) * offset;
      const lz = Math.sin(angle) * 9.44 + Math.cos(angle) * offset;
      addMesh(
        dressing,
        `Rack led ${index + 1}.${led + 1}`,
        new THREE.BoxGeometry(0.08, 0.05, 0.02),
        new THREE.MeshBasicMaterial({ color: rackLedColors[(index + led) % rackLedColors.length], transparent: true, opacity: 0.85 }),
        [lx, 0.5 + row * 0.34, lz],
        [0, yaw, 0],
      );
    }
  }

  const floorBand = new THREE.Mesh(new THREE.TorusGeometry(10.4, 0.03, 6, 96), amberGlow);
  floorBand.name = 'Floor light band';
  floorBand.rotation.x = Math.PI / 2;
  floorBand.position.y = 0.02;
  dressing.add(floorBand);

  addGlow(dressing, 'Ceiling status halo', 0x5bd6e6, 0.35, [0, 8.0, 0]);
  addPulseTicker(lights, ticks);
}

function buildObservatory(dressing: THREE.Group, ticks: Ticker[]): void {
  const metal = new THREE.MeshStandardMaterial({ color: 0x303746, roughness: 0.38, metalness: 0.8 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x252a35, roughness: 0.9 });
  const darkStone = new THREE.MeshStandardMaterial({ color: 0x1a1f2a, roughness: 0.95 });
  const lensGlow = new THREE.MeshStandardMaterial({ color: 0x203a66, emissive: 0x79a8ff, emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.3 });
  const lights: PulseLight[] = [];

  addHorizonRing(dressing, { name: 'Distant ridge', count: 16, radius: 44, spread: 0.3, minHeight: 5, maxHeight: 13, minBase: 5.5, maxBase: 10, color: 0x0a1220, seed: 0x0b5e01 });

  addMesh(dressing, 'Observatory plinth', new THREE.CylinderGeometry(5.6, 5.9, 0.3, 64), stone, [0, -0.17, 0]);
  addMesh(dressing, 'Observatory step', new THREE.CylinderGeometry(6.9, 7.15, 0.16, 64), darkStone, [0, -0.32, 0]);

  for (let index = 0; index < 8; index += 1) {
    const angle = index * Math.PI * 0.25 + 0.2;
    addMesh(dressing, `Parapet post ${index + 1}`, new THREE.CylinderGeometry(0.14, 0.2, 1.0, 10), stone, [Math.cos(angle) * 6.6, 0.5, Math.sin(angle) * 6.6]);
    addMesh(dressing, `Parapet cap ${index + 1}`, new THREE.BoxGeometry(0.36, 0.1, 0.36), metal, [Math.cos(angle) * 6.6, 1.05, Math.sin(angle) * 6.6]);
  }
  const rail = new THREE.Mesh(new THREE.TorusGeometry(6.6, 0.09, 8, 96), metal);
  rail.name = 'Parapet rail';
  rail.rotation.x = Math.PI / 2;
  rail.position.y = 1.0;
  rail.castShadow = true;
  dressing.add(rail);

  for (let index = 0; index < 5; index += 1) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(7.3, 0.07, 8, 48, Math.PI), metal);
    rib.name = `Dome rib ${index + 1}`;
    rib.rotation.y = (index / 5) * Math.PI;
    rib.castShadow = true;
    dressing.add(rib);
  }
  const ribRing = new THREE.Mesh(new THREE.TorusGeometry(7.25, 0.06, 8, 72), metal);
  ribRing.name = 'Dome rib ring';
  ribRing.rotation.x = Math.PI / 2;
  ribRing.position.y = 5.0;
  dressing.add(ribRing);

  const scope = new THREE.Group();
  scope.name = 'Telescope';
  scope.position.set(-5.8, 0, -3.8);
  addMesh(scope, 'Telescope mount', new THREE.CylinderGeometry(0.36, 0.62, 1.6, 20), metal, [0, 0.8, 0]);
  addMesh(scope, 'Telescope fork', new THREE.BoxGeometry(1.05, 0.22, 0.5), metal, [0, 1.72, 0]);
  addMesh(scope, 'Telescope fork arm A', new THREE.BoxGeometry(0.16, 0.6, 0.5), metal, [-0.45, 1.98, 0]);
  addMesh(scope, 'Telescope fork arm B', new THREE.BoxGeometry(0.16, 0.6, 0.5), metal, [0.45, 1.98, 0]);
  const tube = addMesh(scope, 'Telescope optical tube', new THREE.CylinderGeometry(0.32, 0.44, 3.2, 24), metal, [0, 2.25, 0], [0.72, 0.3, -0.48]);
  addMesh(tube, 'Telescope objective lens', new THREE.CylinderGeometry(0.3, 0.3, 0.06, 24), lensGlow, [0, 1.63, 0]);
  addMesh(tube, 'Telescope finder scope', new THREE.CylinderGeometry(0.07, 0.09, 0.9, 12), metal, [0.42, 0.35, 0], [0, 0, 0]);
  addBlinker(scope, lights, 'Telescope beacon', 0xff6b5a, [0.32, 3.55, 1.1], 0.4);
  dressing.add(scope);

  const moon = addGlow(dressing, 'Moon', 0xdfe8ff, 1.7, [-22, 19, -34]);
  ticks.push((elapsed) => { moon.position.y = 19 + Math.sin(elapsed * 0.12) * 0.25; });

  addMistRing(dressing, 0x5d7fb8, 0.1, 6.9, 15.5, ticks);
  addMotes(dressing, 'Night haze', 70, 0x0b5e02, { color: 0x9fb6ff, size: 0.12, opacity: 0.55, minY: 0.4, maxY: 3.6, minRadius: 3, maxRadius: 11 }, ticks);
  addPulseTicker(lights, ticks);
}

function buildForest(dressing: THREE.Group, ticks: Ticker[]): void {
  const rng = createRng(0x5eed01);
  const bark = new THREE.MeshStandardMaterial({ color: 0x3b2d24, roughness: 1 });
  const leafMats = [
    new THREE.MeshStandardMaterial({ color: 0x2b5a3c, roughness: 0.95 }),
    new THREE.MeshStandardMaterial({ color: 0x356b46, roughness: 0.95 }),
    new THREE.MeshStandardMaterial({ color: 0x1f4630, roughness: 0.95 }),
  ];
  const stone = new THREE.MeshStandardMaterial({ color: 0x6b6f6c, roughness: 0.95 });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x4c8352, roughness: 0.95 });
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x2f6040, roughness: 0.95 });

  addHorizonRing(dressing, { name: 'Distant hills', count: 18, radius: 41, spread: 0.25, minHeight: 6, maxHeight: 14, minBase: 6, maxBase: 11, color: 0x1c3329, seed: 0x5eed02 });

  for (let index = 0; index < 14; index += 1) {
    const angle = index * 2.399963 + 0.2;
    const radius = 8.6 + rng() * 4.2;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = 4.2 + rng() * 2.2;
    addMesh(dressing, `Tree trunk ${index + 1}`, new THREE.CylinderGeometry(0.2, 0.38, height, 10), bark, [x, height / 2, z], [0.02 * (rng() - 0.5), angle, 0.03 * (index % 2 ? 1 : -1)]);
    for (let lobe = 0; lobe < 3; lobe += 1) {
      const size = 1.5 + rng() * 0.5;
      const ox = lobe === 0 ? 0 : (lobe === 1 ? 0.85 : -0.8);
      const oz = lobe === 0 ? 0 : (lobe === 1 ? 0.35 : -0.45);
      addMesh(
        dressing,
        `Tree crown ${index + 1}.${lobe + 1}`,
        new THREE.IcosahedronGeometry(size, 1),
        leafMats[(index + lobe) % leafMats.length],
        [x + ox, height + 0.4 + (lobe === 0 ? 0.55 : 0), z + oz],
        [0, rng() * Math.PI, 0],
        [1, 1.25, 1],
      );
    }
  }

  for (let index = 0; index < 12; index += 1) {
    const angle = index * 0.52 + 0.4 + rng() * 0.3;
    const radius = 6.4 + rng() * 2.1;
    const size = 0.45 + rng() * 0.35;
    addMesh(dressing, `Bush ${index + 1}`, new THREE.IcosahedronGeometry(size, 1), bushMat, [Math.cos(angle) * radius, size * 0.6, Math.sin(angle) * radius], [0, rng() * Math.PI, 0], [1.2, 0.8, 1.1]);
  }
  for (let index = 0; index < 9; index += 1) {
    const angle = index * 0.7 + 0.9 + rng() * 0.3;
    const radius = 4.8 + rng() * 2.2;
    const size = 0.26 + rng() * 0.34;
    addMesh(dressing, `Rock ${index + 1}`, new THREE.DodecahedronGeometry(size, 0), stone, [Math.cos(angle) * radius, size * 0.55, Math.sin(angle) * radius], [rng(), rng() * Math.PI, rng()], [1.2, 0.8, 1]);
  }
  for (let index = 0; index < 26; index += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = 4.6 + rng() * 3.4;
    const height = 0.5 + rng() * 0.35;
    addMesh(dressing, `Grass tuft ${index + 1}`, new THREE.ConeGeometry(0.13, height, 4), grassMat, [Math.cos(angle) * radius, height / 2, Math.sin(angle) * radius], [0.08 * (rng() - 0.5), rng() * Math.PI, 0.08 * (rng() - 0.5)]);
  }

  const stream = new THREE.Group();
  stream.name = 'Stream';
  stream.position.set(4.6, 0.02, 4.2);
  stream.rotation.y = -0.72;
  const waterMaterial = new THREE.MeshStandardMaterial({ color: 0x2f6f7a, roughness: 0.12, metalness: 0.65, transparent: true, opacity: 0.72 });
  const water = addMesh(stream, 'Stream water', new THREE.PlaneGeometry(11, 2.2), waterMaterial, [0, 0, 0], [-Math.PI / 2, 0, 0]);
  water.receiveShadow = true;
  for (const side of [-1, 1]) {
    addMesh(stream, `Stream bank ${side}`, new THREE.BoxGeometry(11, 0.1, 0.2), stone, [0, 0.03, side * 1.18]);
  }
  dressing.add(stream);
  ticks.push((elapsed) => {
    waterMaterial.opacity = 0.64 + 0.08 * Math.sin(elapsed * 1.1);
    water.position.x = Math.sin(elapsed * 0.5) * 0.08;
  });

  addMotes(dressing, 'Fireflies', 54, 0x5eed03, { color: 0xffe58a, size: 0.16, opacity: 0.9, minY: 0.5, maxY: 3.3, minRadius: 2.5, maxRadius: 10, blending: THREE.AdditiveBlending }, ticks);
  addMistRing(dressing, 0xb8d5bd, 0.09, 6.9, 16, ticks);
  const sun = addGlow(dressing, 'Sun', 0xfff0c0, 2.0, [-26, 19, -32]);
  ticks.push((elapsed) => { sun.position.y = 19 + Math.sin(elapsed * 0.1) * 0.2; });
}

function buildDesert(dressing: THREE.Group, ticks: Ticker[]): void {
  const rng = createRng(0xde5e27);
  const stone = new THREE.MeshStandardMaterial({ color: 0x8c7157, roughness: 0.96 });
  const stoneDark = new THREE.MeshStandardMaterial({ color: 0x6f5743, roughness: 0.98 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd9a85a, roughness: 0.35, metalness: 0.7 });
  const duneMat = new THREE.MeshStandardMaterial({ color: 0x8a6548, roughness: 1 });
  const lights: PulseLight[] = [];

  for (let index = 0; index < 10; index += 1) {
    const angle = (index / 10) * Math.PI * 2 + rng() * 0.3;
    const distance = 34 + rng() * 10;
    const dune = addMesh(
      dressing,
      `Dune ${index + 1}`,
      new THREE.SphereGeometry(9 + rng() * 3, 20, 10),
      duneMat,
      [Math.cos(angle) * distance, -1.6, Math.sin(angle) * distance],
      [0, rng() * Math.PI, 0],
      [1.4, 0.24, 1],
    );
    // Far dunes sit outside the shadow box and stay shadow-free.
    dune.castShadow = false;
    dune.receiveShadow = false;
  }

  for (let index = 0; index < 6; index += 1) {
    const angle = index * Math.PI / 3 + 0.3;
    const broken = index === 4;
    const height = broken ? 1.3 : 2.3 + (index % 3) * 0.7;
    const x = Math.cos(angle) * 7.6;
    const z = Math.sin(angle) * 7.6;
    addMesh(dressing, `Ruined column ${index + 1}`, new THREE.CylinderGeometry(0.38, 0.48, height, 12), stone, [x, height / 2, z], [0.02 * index, angle, 0.025 * (index % 2)]);
    addMesh(dressing, `Column base ${index + 1}`, new THREE.BoxGeometry(1.15, 0.28, 1.15), stone, [x, 0.14, z], [0, angle, 0]);
    if (!broken) {
      addMesh(dressing, `Column capital ${index + 1}`, new THREE.BoxGeometry(1.05, 0.22, 1.05), stoneDark, [x, height + 0.1, z], [0, angle, 0]);
    }
  }
  addMesh(dressing, 'Fallen lintel', new THREE.BoxGeometry(3.4, 0.45, 0.65), stone, [5.4, 0.3, -4.6], [0.12, 0.55, 0.08]);

  const archAngle = 2.35;
  const archRadius = 7.15;
  const archCenter: [number, number, number] = [Math.cos(archAngle) * archRadius, 0, Math.sin(archAngle) * archRadius];
  const tangent: [number, number, number] = [-Math.sin(archAngle), 0, Math.cos(archAngle)];
  for (const side of [-1, 1]) {
    addMesh(
      dressing,
      `Arch pillar ${side}`,
      new THREE.BoxGeometry(0.55, 2.55, 0.55),
      stone,
      [archCenter[0] + tangent[0] * 1.4 * side, 1.275, archCenter[2] + tangent[2] * 1.4 * side],
      [0, -archAngle + Math.PI / 2, 0],
    );
    addMesh(
      dressing,
      `Arch pillar base ${side}`,
      new THREE.BoxGeometry(0.8, 0.3, 0.8),
      stoneDark,
      [archCenter[0] + tangent[0] * 1.4 * side, 0.15, archCenter[2] + tangent[2] * 1.4 * side],
      [0, -archAngle + Math.PI / 2, 0],
    );
  }
  const arch = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.28, 10, 24, Math.PI), stone);
  arch.name = 'Broken arch';
  arch.position.set(archCenter[0], 2.55, archCenter[2]);
  arch.rotation.y = -(archAngle + Math.PI / 2);
  arch.castShadow = true;
  arch.receiveShadow = true;
  dressing.add(arch);

  for (const [angle, radius] of [[0.55, 8.2], [3.95, 8.9], [4.45, 8.6]] as const) {
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    addMesh(dressing, `Obelisk base ${angle}`, new THREE.BoxGeometry(1.0, 0.4, 1.0), stoneDark, [x, 0.2, z], [0, angle, 0]);
    addMesh(dressing, `Obelisk shaft ${angle}`, new THREE.CylinderGeometry(0.3, 0.56, 4.0, 4), stone, [x, 2.4, z], [0, angle + Math.PI / 4, 0]);
    addMesh(dressing, `Obelisk cap ${angle}`, new THREE.ConeGeometry(0.3, 0.5, 4), gold, [x, 4.65, z], [0, angle + Math.PI / 4, 0]);
  }

  const sunGroup = addGlow(dressing, 'Sun', 0xffd9a0, 2.8, [30, 17, -34]);
  ticks.push((elapsed) => { sunGroup.position.y = 17 + Math.sin(elapsed * 0.1) * 0.25; });
  addMotes(dressing, 'Dust haze', 90, 0xde5e28, { color: 0xffe0b0, size: 0.11, opacity: 0.5, minY: 0.3, maxY: 3.5, minRadius: 2, maxRadius: 12 }, ticks);
  addMistRing(dressing, 0xe0b48a, 0.07, 7.4, 16.5, ticks);

  for (const angle of [2.9, 3.05, 5.5]) {
    addBlinker(dressing, lights, `Ruin ember ${angle}`, 0xffb066, [Math.cos(angle) * 6.6, 1.1, Math.sin(angle) * 6.6], angle * 2.1);
  }
  addPulseTicker(lights, ticks);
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
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 60;
  key.shadow.camera.left = -20;
  key.shadow.camera.right = 20;
  key.shadow.camera.top = 20;
  key.shadow.camera.bottom = -20;
  key.shadow.bias = -0.0006;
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
  floor.receiveShadow = true;
  root.add(floor);

  const grid = new THREE.GridHelper(36, 36, 0x59616c, 0x282d34);
  grid.name = 'Scenery grid';
  grid.position.y = 0.005;
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.4;
  grid.visible = settings.grid;
  root.add(grid);

  const backdrop = new THREE.Group();
  backdrop.name = `${preset.label} backdrop`;
  backdrop.add(buildSkyDome(preset));
  if (preset.id === 'night-observatory') {
    backdrop.add(buildStars(420, 0x57a201));
  } else if (preset.id === 'forest-clearing') {
    backdrop.add(buildStars(90, 0x57a202));
  } else if (preset.id === 'desert-ruins') {
    backdrop.add(buildStars(130, 0x57a203));
  }
  root.add(backdrop);

  const dressing = new THREE.Group();
  dressing.name = `${preset.label} set dressing`;
  const ticks: Ticker[] = [];
  if (preset.id === 'control-room') buildControlRoom(dressing, ticks);
  if (preset.id === 'night-observatory') buildObservatory(dressing, ticks);
  if (preset.id === 'forest-clearing') buildForest(dressing, ticks);
  if (preset.id === 'desert-ruins') buildDesert(dressing, ticks);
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
    backdrop,
    setGridVisible: (visible) => { grid.visible = visible; },
    update: (elapsed) => {
      if (disposed) return;
      for (const tick of ticks) tick(elapsed);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      scene.remove(root);
      disposeTree(root);
      key.dispose();
      if (scene.background === background) scene.background = originalBackground;
      if (scene.fog === fog) scene.fog = originalFog;
    },
  };
}
