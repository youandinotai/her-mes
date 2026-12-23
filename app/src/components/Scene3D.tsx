import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createAnimationController, watchReducedMotion, type SceneAnimationController } from '../sceneAnimation';
import { createSceneCharacter, disposeSceneTree } from '../sceneRig';
import { createMotionClip } from '../rigging/motionLibrary';
import type { MotionPreset, RigPlayback, RigSource } from '../rigging/types';
import {
  applyScenery,
  loadScenerySettings,
  saveScenerySettings,
  shouldAutoOrbit,
  type SceneryHandle,
  type ScenerySettings,
} from '../scenery';
import { SceneryPanel } from './SceneryPanel';
import type { Character, SceneObject } from '../types';

type Props = {
  objects: SceneObject[];
  characters: Character[];
  accent: string;
  worldId?: string;
  selectedId: string | null;
  onSelect?: (id: string | null) => void;
  rigSource?: RigSource | null;
  baselineRigSource?: RigSource | null;
  onRigSource?: (source: RigSource) => void;
  onPlaybackFinished?: () => void;
  onPlaybackTime?: (time: number) => void;
  showSkeleton?: boolean;
  activePreset?: MotionPreset | null;
  playback?: RigPlayback;
  seekRequest?: { time: number; revision: number };
};

function geometryFor(shape: SceneObject['shape']): THREE.BufferGeometry {
  switch (shape) {
    case 'sphere':
      return new THREE.SphereGeometry(0.72, 28, 20);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.42, 0.62, 1.9, 24);
    case 'torus':
      return new THREE.TorusGeometry(0.72, 0.24, 20, 40);
    case 'cone':
      return new THREE.ConeGeometry(0.78, 1.9, 28);
    case 'plane':
      return new THREE.PlaneGeometry(2.1, 2.1);
    default:
      return new THREE.BoxGeometry(1.1, 1.1, 1.1);
  }
}

export function Scene3D({
  objects,
  characters,
  accent,
  worldId = 'preview',
  selectedId,
  onSelect,
  rigSource = null,
  baselineRigSource = null,
  onRigSource,
  onPlaybackFinished,
  onPlaybackTime,
  showSkeleton = false,
  activePreset = null,
  playback,
  seekRequest,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sceneryRef = useRef<SceneryHandle | null>(null);
  const worldGroup = useRef<THREE.Group | null>(null);
  const meshById = useRef(new Map<string, THREE.Mesh>());
  const characterById = useRef(new Map<string, THREE.Group>());
  const animationControllers = useRef(new Map<string, SceneAnimationController>());
  const reducedMotionRef = useRef(false);
  const renderedAssetRef = useRef<THREE.Object3D | null>(null);
  const [loadedSource, setLoadedSource] = useState<RigSource | null>(null);
  const loadedSourceRef = useRef<RigSource | null>(null);
  const activeSource = rigSource ?? loadedSource;
  const activeSourceRef = useRef<RigSource | null>(activeSource);
  const baselineSourceRef = useRef<RigSource | null>(baselineRigSource);
  const characterAsset = activeSource?.root ?? null;
  const generatedMotion = useMemo(
    () => characterAsset && activePreset ? createMotionClip(characterAsset, activePreset) : null,
    [characterAsset, activePreset],
  );
  const characterClips = useMemo(
    () => activePreset ? (generatedMotion?.clip ? [generatedMotion.clip] : []) : (activeSource?.clips ?? []),
    [activeSource, activePreset, generatedMotion],
  );
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [sceneryState, setSceneryState] = useState(() => ({ worldId, settings: loadScenerySettings(worldId) }));
  const scenerySettings = sceneryState.worldId === worldId ? sceneryState.settings : loadScenerySettings(worldId);
  const [internalAnimationName, setInternalAnimationName] = useState('');
  const [internalAnimationPlaying, setInternalAnimationPlaying] = useState(!reducedMotion);
  const animationName = playback ? (activePreset?.id ?? playback.animationName) : internalAnimationName;
  const animationPlaying = playback?.playing ?? internalAnimationPlaying;
  const [sceneError, setSceneError] = useState<string | null>(null);
  const onSelectRef = useRef(onSelect);
  const onRigSourceRef = useRef(onRigSource);
  const onPlaybackFinishedRef = useRef(onPlaybackFinished);
  const onPlaybackTimeRef = useRef(onPlaybackTime);
  const animationNameRef = useRef(animationName);
  const animationPlayingRef = useRef(animationPlaying);
  onSelectRef.current = onSelect;
  onRigSourceRef.current = onRigSource;
  onPlaybackFinishedRef.current = onPlaybackFinished;
  onPlaybackTimeRef.current = onPlaybackTime;
  activeSourceRef.current = activeSource;
  baselineSourceRef.current = baselineRigSource;
  loadedSourceRef.current = loadedSource;
  reducedMotionRef.current = reducedMotion;
  animationNameRef.current = animationName;
  animationPlayingRef.current = animationPlaying;

  useEffect(() => watchReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)'), setReducedMotion), []);

  useEffect(() => {
    for (const controller of animationControllers.current.values()) controller.setReducedMotion(reducedMotion);
    if (reducedMotion) setInternalAnimationPlaying(false);
  }, [reducedMotion]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
    camera.position.set(8.4, 5.6, 9.6);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setSceneError('WebGL is unavailable. The object list and studio controls still work; no avatar preview is shown.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.setAttribute('aria-label', 'Live 3D scene preview');
    host.appendChild(renderer.domElement);
    sceneRef.current = scene;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.1, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.45;
    controls.update();
    controlsRef.current = controls;

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.3, 4.34, 96),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.32, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);

    const group = new THREE.Group();
    scene.add(group);
    worldGroup.current = group;

    let cancelled = false;
    if (!rigSource) {
      new GLTFLoader().load(
        '/api/studio/mannequin/lod1',
        (gltf) => {
          if (cancelled) {
            disposeSceneTree(gltf.scene);
            return;
          }
          const clips = gltf.animations || [];
          gltf.scene.animations = clips;
          const next = { name: 'Supplied animated GLB', root: gltf.scene, clips };
          setLoadedSource(next);
          onRigSourceRef.current?.(next);
          setInternalAnimationName((current) => clips.some((clip) => clip.name === current) ? current : clips[0]?.name || '');
        },
        undefined,
        () => {
          if (!cancelled) {
            setSceneError('The local rigged avatar could not be loaded. World objects and studio controls remain available.');
          }
        },
      );
    }

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setSceneError('The 3D preview lost its WebGL context. Reload the preview to restore the local rigged avatars.');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const clock = new THREE.Clock();
    let frame = 0;
    let lastReportedTime = -1;
    let lastTimeReportAt = -Infinity;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      animationControllers.current.forEach((controller) => controller.update(delta));
      const controller = animationControllers.current.values().next().value as SceneAnimationController | undefined;
      const playbackState = controller?.getState();
      const now = performance.now();
      if (playbackState && Math.abs(playbackState.time - lastReportedTime) > 0.001 && now - lastTimeReportAt >= 100) {
        lastReportedTime = playbackState.time;
        lastTimeReportAt = now;
        onPlaybackTimeRef.current?.(playbackState.time);
      }
      if (!reducedMotionRef.current) {
        sceneryRef.current?.update(t);
        group.children.forEach((child, index) => {
          if (child.userData.bob) {
            child.position.y = child.userData.baseY + Math.sin(t * 0.9 + index * 1.7) * 0.035;
          }
          if (child.userData.character && !child.userData.animated) {
            child.rotation.y = child.userData.baseRotation + Math.sin(t * 0.45 + child.userData.phase) * 0.025;
          }
        });
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downAt = { x: 0, y: 0 };

    const pick = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(group.children, true);
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object;
        while (node && !node.userData.objectId) node = node.parent;
        if (node?.userData.objectId) return node.userData.objectId as string;
      }
      return null;
    };

    const onPointerDown = (event: PointerEvent) => {
      downAt = { x: event.clientX, y: event.clientY };
    };
    const onPointerUp = (event: PointerEvent) => {
      const moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y);
      if (moved > 6) return;
      onSelectRef.current?.(pick(event));
    };
    const onPointerMove = (event: PointerEvent) => {
      renderer.domElement.style.cursor = pick(event) ? 'pointer' : 'grab';
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      animationControllers.current.forEach((controller) => controller.dispose());
      animationControllers.current.clear();
      disposeSceneTree(scene, activeSourceRef.current?.root, baselineSourceRef.current?.root);
      if (!onRigSourceRef.current && loadedSourceRef.current) disposeSceneTree(loadedSourceRef.current.root);
      renderedAssetRef.current = null;
      loadedSourceRef.current = null;
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
      controlsRef.current = null;
      sceneryRef.current = null;
      worldGroup.current = null;
      meshById.current.clear();
      characterById.current.clear();
    };
    // The scene is built once; data updates are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setSceneryState((current) => current.worldId === worldId
      ? current
      : { worldId, settings: loadScenerySettings(worldId) });
  }, [worldId]);

  useEffect(() => {
    if (sceneryState.worldId === worldId) saveScenerySettings(worldId, sceneryState.settings);
  }, [worldId, sceneryState]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const handle = applyScenery(scene, scenerySettings);
    sceneryRef.current = handle;
    return () => {
      handle.dispose();
      if (sceneryRef.current === handle) sceneryRef.current = null;
    };
  }, [scenerySettings.preset]);

  useEffect(() => {
    sceneryRef.current?.setGridVisible(scenerySettings.grid);
  }, [scenerySettings.grid, scenerySettings.preset]);

  useEffect(() => {
    if (controlsRef.current) controlsRef.current.autoRotate = shouldAutoOrbit(scenerySettings, reducedMotion);
  }, [scenerySettings, reducedMotion]);

  useEffect(() => {
    const group = worldGroup.current;
    if (!group) return;
    const previousAsset = renderedAssetRef.current;
    for (const child of [...group.children]) {
      group.remove(child);
      disposeSceneTree(child, characterAsset, baselineRigSource?.root, previousAsset);
    }
    meshById.current.clear();
    characterById.current.clear();
    animationControllers.current.forEach((controller) => controller.dispose());
    animationControllers.current.clear();

    objects.forEach((object) => {
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(object.color),
        roughness: 0.32,
        metalness: 0.5,
        emissive: new THREE.Color(object.color),
        emissiveIntensity: 0.1,
      });
      const mesh = new THREE.Mesh(geometryFor(object.shape), material);
      mesh.position.set(object.position[0], object.position[1], object.position[2]);
      if (object.shape === 'plane') mesh.rotation.x = -Math.PI / 2;
      mesh.scale.setScalar(object.scale);
      mesh.name = `Blockout object: ${object.name}`;
      mesh.userData.objectId = object.id;
      mesh.userData.blockout = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      meshById.current.set(object.id, mesh);
    });

    const total = Math.max(characters.length, 1);
    if (characterAsset) {
      characters.forEach((character, index) => {
        const angle = (index / total) * Math.PI * 2 - Math.PI / 2;
        const radius = characters.length > 4 ? 4.1 : 3.3;
        const figure = createSceneCharacter(characterAsset, `Rigged character: ${character.name}`);
        const color = new THREE.Color(character.color);
        figure.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
        figure.rotation.y = -angle + Math.PI / 2;
        figure.userData.objectId = character.id;
        figure.userData.character = true;
        figure.userData.baseY = 0;
        figure.userData.baseRotation = figure.rotation.y;
        figure.userData.phase = index * 1.7;
        figure.userData.bob = characterClips.length === 0;
        figure.userData.animated = characterClips.length > 0;

        figure.traverse((node) => {
          const mesh = node as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.geometry = mesh.geometry.clone();
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const tinted = materials.map((material) => {
            const next = material.clone();
            const name = material.name.toLowerCase();
            if (characterClips.length === 0 && next instanceof THREE.MeshStandardMaterial && /coat|cyan|amber/.test(name)) {
              next.color.lerp(color, name.includes('dark') ? 0.45 : 0.7);
              next.emissive.copy(color);
              next.emissiveIntensity = 0.04;
            }
            return next;
          });
          mesh.material = Array.isArray(mesh.material) ? tinted : tinted[0];
        });

        if (characterClips.length > 0) {
          const controller = createAnimationController(figure, characterClips, reducedMotionRef.current, () => {
            setInternalAnimationPlaying(false);
            onPlaybackFinishedRef.current?.();
          });
          controller.select(animationNameRef.current || characterClips[0].name);
          controller.setPlaying(animationPlayingRef.current);
          animationControllers.current.set(character.id, controller);
        }

        const base = new THREE.Mesh(
          new THREE.TorusGeometry(0.4, 0.014, 10, 48),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 }),
        );
        base.rotation.x = -Math.PI / 2;
        base.position.y = 0.02;
        base.name = `Selection ring: ${character.name}`;
        figure.add(base);
        figure.userData.selectionRing = base;

        group.add(figure);
        if (showSkeleton) {
          const helper = new THREE.SkeletonHelper(figure);
          helper.name = `Skeleton: ${character.name}`;
          group.add(helper);
        }
        characterById.current.set(character.id, figure);
      });
    }
    if (previousAsset && previousAsset !== characterAsset && previousAsset !== baselineRigSource?.root) {
      disposeSceneTree(previousAsset, characterAsset, baselineRigSource?.root);
      if (loadedSourceRef.current?.root === previousAsset) {
        loadedSourceRef.current = null;
        setLoadedSource(null);
      }
    }
    renderedAssetRef.current = characterAsset;
  }, [objects, characters, characterAsset, characterClips, showSkeleton, baselineRigSource]);

  useEffect(() => {
    animationControllers.current.forEach((controller) => {
      controller.select(animationName || characterClips[0]?.name || '');
      controller.setPlaying(animationPlaying);
      controller.setSpeed(playback?.speed ?? 1);
      controller.setLoop(playback?.loop ?? true);
    });
  }, [animationName, animationPlaying, characterClips, characterAsset, playback?.speed, playback?.loop]);

  useEffect(() => {
    if (!seekRequest) return;
    animationControllers.current.forEach((controller) => controller.seek(seekRequest.time));
    onPlaybackTimeRef.current?.(seekRequest.time);
  }, [seekRequest]);

  useEffect(() => {
    meshById.current.forEach((mesh, id) => {
      const material = mesh.material as THREE.MeshStandardMaterial;
      material.emissiveIntensity = id === selectedId ? 0.85 : 0.1;
    });
    characterById.current.forEach((figure, id) => {
      const selected = id === selectedId;
      const ring = figure.userData.selectionRing as THREE.Mesh | undefined;
      if (ring) {
        (ring.material as THREE.MeshBasicMaterial).opacity = selected ? 1 : 0.7;
        ring.scale.setScalar(selected ? 1.18 : 1);
      }
      figure.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach((material) => {
          if (material instanceof THREE.MeshStandardMaterial && material.emissiveIntensity > 0) {
            material.emissiveIntensity = selected ? 0.16 : 0.04;
          }
        });
      });
    });
  }, [selectedId, objects, characters, characterAsset]);

  const motionError = activePreset && generatedMotion && generatedMotion.missing.length > 0
    ? `${generatedMotion.clip ? 'Partial motion' : 'Motion unavailable'}. Missing anatomy: ${generatedMotion.missing.join(', ')}.`
    : null;
  const status = sceneError || motionError || (!characterAsset && characters.length > 0 ? 'Loading local rigged avatars…' : null);
  return (
    <div className="scene-host" ref={hostRef}>
      <SceneryPanel
        settings={scenerySettings}
        reducedMotion={reducedMotion}
        onChange={(settings: ScenerySettings) => setSceneryState({ worldId, settings })}
      />
      {status && <p className="canvas-fallback scene-status" role="status">{status}</p>}
      {!playback && characterClips.length > 0 && (
        <div className="scene-animation-controls">
          <label>
            <span>Motion</span>
            <select aria-label="Avatar motion" value={animationName || characterClips[0].name} onChange={(event) => setInternalAnimationName(event.target.value)}>
              {characterClips.map((clip) => <option key={clip.name} value={clip.name}>{clip.name}</option>)}
            </select>
          </label>
          <button type="button" aria-pressed={animationPlaying} onClick={() => setInternalAnimationPlaying((playing) => !playing)}>
            {animationPlaying ? 'Pause motion' : 'Play motion'}
          </button>
        </div>
      )}
    </div>
  );
}
