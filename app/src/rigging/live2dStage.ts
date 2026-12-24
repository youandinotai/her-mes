import JSZip from 'jszip';
import { normalizeLive2DSettings, selectLive2DSettings } from './live2d.ts';
import { archiveBasename, decodeZipFileName } from './zip.ts';

/**
 * Live2D (Cubism 4) stage runtime. The model stays in the browser: the ZIP is
 * read with JSZip and given to `pixi-live2d-display` through its zip loader
 * hooks. The archive handling follows AIRI's `stage-ui-live2d` package
 * (MIT License, Copyright 2024-PRESENT Neko Ayaka). Settings selection and
 * path normalization live in `live2d.ts` and are shared with the inspector.
 */

export interface Live2DStageHandle {
  expressions: string[];
  motionGroups: string[];
  playExpression: (name: string) => void;
  playMotion: (group: string) => void;
  dispose: () => void;
}

export interface Live2DStageOptions {
  /** Do not start the idle motion automatically (manual buttons still work). */
  reducedMotion?: boolean;
  /** Checked after each await so a cancelled mount stops before creating GPU work. */
  isCancelled?: () => boolean;
}

const CUBISM_CORE_SRC = '/vendor/live2d/live2dcubismcore.min.js';
const CANCELLED = 'Live2D mount cancelled.';

let cubismCorePromise: Promise<void> | null = null;

/** Loads the vendored Live2D Cubism Core before the pixi-live2d-display module is imported (it throws without it). */
function loadCubismCore(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Live2D needs a browser window.'));
  if ((window as unknown as { Live2DCubismCore?: unknown }).Live2DCubismCore) return Promise.resolve();
  if (!cubismCorePromise) {
    cubismCorePromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = CUBISM_CORE_SRC;
      script.async = true;
      script.onload = () => {
        if ((window as unknown as { Live2DCubismCore?: unknown }).Live2DCubismCore) resolve();
        else reject(new Error('The Live2D Cubism Core did not start.'));
      };
      script.onerror = () => {
        cubismCorePromise = null;
        script.remove();
        reject(new Error('The Live2D Cubism Core file is missing from /vendor/live2d/.'));
      };
      document.head.appendChild(script);
    });
  }
  return cubismCorePromise;
}

function isIgnoredEntry(path: string): boolean {
  return path.split('/').some((segment) => segment === '__MACOSX' || segment === '.DS_Store' || segment.startsWith('._'));
}

/**
 * Mounts a Live2D model on `canvas`, filling `host`. The caller owns the canvas;
 * `dispose()` releases the model, the PIXI application and the resize observer.
 */
export async function mountLive2D(
  canvas: HTMLCanvasElement,
  host: HTMLElement,
  file: File,
  options: Live2DStageOptions = {},
): Promise<Live2DStageHandle> {
  await loadCubismCore();
  if (options.isCancelled?.()) throw new Error(CANCELLED);
  const [PIXI, live2d] = await Promise.all([
    import('pixi.js'),
    import('pixi-live2d-display/cubism4'),
  ]);
  if (options.isCancelled?.()) throw new Error(CANCELLED);

  // pixi-live2d-display 0.4 ships its zip loader as stubs; give it JSZip.
  const Zip = live2d.ZipLoader as any;
  Zip.zipReader = (data: Blob) => JSZip.loadAsync(data, { decodeFileName: decodeZipFileName });
  Zip.getFilePaths = async (zip: JSZip) => {
    const paths: string[] = [];
    zip.forEach((relativePath, entry) => {
      if (!entry.dir && !isIgnoredEntry(relativePath)) paths.push(relativePath);
    });
    return paths;
  };
  Zip.readText = async (zip: JSZip, path: string) => {
    const entry = zip.file(path);
    if (!entry) throw new Error(`Cannot find file in archive: ${path}`);
    return entry.async('string');
  };
  Zip.getFiles = async (zip: JSZip, paths: string[]) => Promise.all(paths.map(async (path: string) => {
    const blob = await zip.file(path)!.async('blob');
    return new File([blob], archiveBasename(path));
  }));
  Zip.createSettings = async (zip: JSZip) => {
    const paths: string[] = await Zip.getFilePaths(zip);
    const { modelPath, json } = await selectLive2DSettings(zip, paths);
    const normalized = normalizeLive2DSettings(modelPath, json, paths);
    normalized.url = modelPath;
    return new live2d.Cubism4ModelSettings(normalized);
  };
  live2d.Live2DModel.registerTicker(PIXI.Ticker);

  const app = new PIXI.Application({
    view: canvas,
    width: Math.max(1, host.clientWidth),
    height: Math.max(1, host.clientHeight),
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: false,
    resolution: 1,
  });

  const zipUrl = URL.createObjectURL(file);
  let model: any;
  try {
    model = await live2d.Live2DModel.from(`zip://${zipUrl}`, { autoInteract: false });
  } catch (error) {
    URL.revokeObjectURL(zipUrl);
    try {
      app.destroy(true, { children: true, texture: true, baseTexture: true });
    } catch {
      /* the renderer may not have started */
    }
    if (options.isCancelled?.()) throw new Error(CANCELLED);
    throw new Error(`Live2D model could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (options.isCancelled?.()) {
    try {
      URL.revokeObjectURL(zipUrl);
    } catch {
      /* already revoked by the model */
    }
    try {
      model.destroy({ children: true });
      app.destroy(true, { children: true, texture: true, baseTexture: true });
    } catch {
      /* the stage was already torn down */
    }
    throw new Error(CANCELLED);
  }

  app.stage.addChild(model);
  const baseWidth = model.width || 1;
  const baseHeight = model.height || 1;
  model.anchor.set(0.5, 0.5);

  const fit = () => {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    app.renderer.resize(width, height);
    const scale = Math.min((width * 0.84) / baseWidth, (height * 0.9) / baseHeight);
    model.scale.set(scale);
    model.position.set(width / 2, height / 2);
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(host);

  const settings = model.internalModel?.settings ?? {};
  const expressions: string[] = (Array.isArray(settings.expressions) ? settings.expressions : [])
    .map((entry: any, index: number) => entry?.Name || archiveBasename(String(entry?.File ?? '')).replace(/\.exp3\.json$/i, '') || `Expression ${index + 1}`);
  const motionGroups: string[] = Object.keys(settings.motions ?? {});

  if (!options.reducedMotion && motionGroups.includes('Idle')) {
    try {
      void Promise.resolve(model.motion('Idle')).catch(() => {});
    } catch {
      /* idle is optional */
    }
  }

  return {
    expressions,
    motionGroups,
    playExpression(name: string) {
      try {
        void Promise.resolve(model.expression(name)).catch(() => {});
      } catch {
        /* the model was disposed */
      }
    },
    playMotion(group: string) {
      try {
        void Promise.resolve(model.motion(group)).catch(() => {});
      } catch {
        /* the model was disposed */
      }
    },
    dispose() {
      observer.disconnect();
      try {
        model.destroy({ children: true });
      } catch {
        /* already destroyed */
      }
      try {
        app.destroy(false);
      } catch {
        /* already destroyed */
      }
    },
  };
}
