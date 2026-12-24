import type { SpineAssets, SpineVersion } from './spine.ts';

/**
 * Spine stage runtime. Loads the matching official `spine-webgl` build (4.0,
 * 4.1 or 4.2) for the detected skeleton version and serves ZIP-extracted
 * assets from memory. The asset-manager patch and camera fit follow AIRI's
 * `stage-ui-spine` package, which is built on the Spine Runtimes (Spine
 * Runtimes License; each user needs a Spine Editor license).
 */

type SpineRuntime = typeof import('@esotericsoftware/spine-webgl');

export interface SpineStageHandle {
  animations: string[];
  playAnimation: (name: string) => void;
  dispose: () => void;
}

export interface SpineStageOptions {
  /** Do not start the idle animation automatically (manual buttons still work). */
  reducedMotion?: boolean;
  /** Checked after each await so a cancelled mount stops before creating GPU work. */
  isCancelled?: () => boolean;
}

const CANCELLED = 'Spine mount cancelled.';

async function loadSpineRuntime(version: SpineVersion): Promise<SpineRuntime> {
  switch (version) {
    case '4.0':
      return await import('@esotericsoftware/spine-webgl-4-0') as unknown as SpineRuntime;
    case '4.1':
      return await import('@esotericsoftware/spine-webgl-4-1') as unknown as SpineRuntime;
    default:
      return await import('@esotericsoftware/spine-webgl');
  }
}

/** Spine 4.2 needs a physics mode for world transforms; 4.0 and 4.1 take no argument. */
function updateSpineWorldTransform(spine: SpineRuntime, skeleton: any): void {
  if ('Physics' in spine) skeleton.updateWorldTransform(spine.Physics.update);
  else skeleton.updateWorldTransform();
}

/**
 * AssetManager's Downloader treats `rawDataUris` values without a dot as
 * data: URIs, which corrupts blob URLs. Serve text and binary from memory and
 * map texture pages (full path and basename) to their blob URLs instead.
 */
function patchAssetManagerForZipAssets(assetManager: any, blobUrls: Record<string, string>, rawData: Record<string, Uint8Array | string>, texturePaths: string[]): void {
  const downloader = assetManager?.downloader;
  if (!downloader) return;

  const textLookup = new Map<string, string>();
  const binaryLookup = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(rawData)) {
    const slash = path.lastIndexOf('/');
    const bare = slash === -1 ? path : path.slice(slash + 1);
    if (typeof data === 'string') {
      textLookup.set(path, data);
      textLookup.set(bare, data);
    } else {
      binaryLookup.set(path, data);
      binaryLookup.set(bare, data);
    }
  }

  const originalText = downloader.downloadText.bind(downloader);
  const originalBinary = downloader.downloadBinary.bind(downloader);
  downloader.downloadText = (url: string, success: (data: string) => void, error: (status: number, responseText: string) => void) => {
    const data = textLookup.get(url);
    if (data !== undefined) {
      queueMicrotask(() => success(data));
      return;
    }
    originalText(url, success, error);
  };
  downloader.downloadBinary = (url: string, success: (data: Uint8Array) => void, error: (status: number, response: unknown) => void) => {
    const data = binaryLookup.get(url);
    if (data !== undefined) {
      queueMicrotask(() => success(data));
      return;
    }
    originalBinary(url, success, error);
  };

  for (const path of texturePaths) {
    const url = blobUrls[path];
    if (!url) continue;
    downloader.rawDataUris[path] = url;
    const slash = path.lastIndexOf('/');
    if (slash !== -1) downloader.rawDataUris[path.slice(slash + 1)] = url;
  }
}

/**
 * Mounts a Spine skeleton on `canvas` (sized by CSS to `host`) and starts the
 * SpineCanvas render loop. Resolves once the skeleton is initialized and its
 * animation names are known.
 */
export async function mountSpine(
  canvas: HTMLCanvasElement,
  assets: SpineAssets,
  version: SpineVersion,
  options: SpineStageOptions = {},
): Promise<SpineStageHandle> {
  const spine = await loadSpineRuntime(version);
  if (options.isCancelled?.()) throw new Error(CANCELLED);
  const { layout, rawData, blobUrls } = assets;

  return await new Promise<SpineStageHandle>((resolve, reject) => {
    let settled = false;
    let skeleton: any;
    let state: any;
    let spineCanvas: any;
    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      action();
    };

    const app = {
      loadAssets: (sc: any) => {
        const am = sc.assetManager;
        // Patch before any load call: loadAssets runs inside the SpineCanvas constructor.
        patchAssetManagerForZipAssets(am, blobUrls, rawData, layout.texturePaths);
        if (layout.skeletonFormat === 'binary') am.loadBinary(layout.skeletonPath);
        else am.loadJson(layout.skeletonPath);
        am.loadTextureAtlas(layout.atlasPath);
      },
      initialize: (sc: any) => {
        try {
          if (options.isCancelled?.()) {
            try {
              spineCanvas?.dispose();
            } catch {
              /* already disposed */
            }
            throw new Error(CANCELLED);
          }
          const am = sc.assetManager;
          const atlas = am.require(layout.atlasPath);
          const attachmentLoader = new spine.AtlasAttachmentLoader(atlas);
          const data = layout.skeletonFormat === 'binary'
            ? new spine.SkeletonBinary(attachmentLoader).readSkeletonData(am.require(layout.skeletonPath) as Uint8Array)
            : new spine.SkeletonJson(attachmentLoader).readSkeletonData(am.require(layout.skeletonPath) as string);

          skeleton = new spine.Skeleton(data);
          skeleton.setToSetupPose();
          // Some rigs have no default skin; attachments resolve only after a skin is active.
          if (!data.defaultSkin && data.skins.length > 0) {
            skeleton.setSkinByName(data.skins[0].name);
            skeleton.setSlotsToSetupPose();
          }

          const stateData = new spine.AnimationStateData(data);
          stateData.defaultMix = 0.2;
          state = new spine.AnimationState(stateData);
          const animations: string[] = data.animations.map((animation: any) => animation.name);
          const first = animations.find((name) => /idle/i.test(name)) ?? animations[0];
          if (first && !options.reducedMotion) state.setAnimation(0, first, true);

          settle(() => resolve({
            animations,
            playAnimation(name: string) {
              try {
                if (animations.includes(name)) state.setAnimation(0, name, true);
              } catch {
                /* the stage was disposed */
              }
            },
            dispose() {
              try {
                spineCanvas?.dispose();
              } catch {
                /* already disposed */
              }
              spineCanvas = null;
            },
          }));
        } catch (error) {
          settle(() => reject(error instanceof Error ? error : new Error(String(error))));
        }
      },
      update: (_sc: any, delta: number) => {
        if (!skeleton || !state) return;
        state.update(delta);
        state.apply(skeleton);
        updateSpineWorldTransform(spine, skeleton);
      },
      render: (sc: any) => {
        if (!skeleton) return;
        const renderer = sc.renderer;
        // Expand keeps world units equal to canvas pixels at zoom 1 (and resizes the backing canvas).
        renderer.resize(spine.ResizeMode.Expand);
        const offset = new spine.Vector2();
        const size = new spine.Vector2();
        skeleton.getBounds(offset, size, []);
        const camera = renderer.camera;
        if (size.x > 0 && size.y > 0) {
          camera.position.x = offset.x + size.x / 2;
          camera.position.y = offset.y + size.y / 2;
          camera.zoom = Math.max(size.x / camera.viewportWidth, size.y / camera.viewportHeight) * 1.12;
          camera.update();
        }
        const gl = sc.gl;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        renderer.begin();
        renderer.drawSkeleton(skeleton, true);
        renderer.end();
      },
      error: (_sc: any, errors: Record<string, string>) => {
        settle(() => reject(new Error(`Spine assets could not be loaded: ${Object.values(errors).join('; ')}`)));
      },
      dispose: () => {},
    };

    try {
      spineCanvas = new (spine.SpineCanvas as any)(canvas, {
        app,
        pathPrefix: '',
        webglConfig: { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true },
      });
    } catch (error) {
      settle(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
}
