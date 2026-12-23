// Backdrop presets and local persistence for the studio page background.
// "Colorful Wave" is adapted from AIRI (moeru-ai/airi, MIT License):
// packages/stage-layouts/src/components/Backgrounds/default.
// The cross-grid pattern follows MagicPattern's CSS pattern, credited by AIRI.

export type BackdropPresetId = 'carbon' | 'colorful-wave' | 'custom';

export type BackdropSettings = {
  preset: BackdropPresetId;
  blur: boolean;
};

export type BackdropPreset = {
  id: BackdropPresetId;
  label: string;
  description: string;
  credit?: string;
};

export const BACKDROP_PRESETS: readonly BackdropPreset[] = [
  {
    id: 'carbon',
    label: 'Carbon ground',
    description: 'The dark woven carbon backdrop with the sun glint.',
  },
  {
    id: 'colorful-wave',
    label: 'Colorful Wave',
    description: 'Animated waves over a cross grid.',
    credit: 'Adapted from AIRI (MIT).',
  },
  {
    id: 'custom',
    label: 'Custom image',
    description: 'An image from this device, kept in this browser only.',
  },
];

export const DEFAULT_BACKDROP_SETTINGS: BackdropSettings = { preset: 'carbon', blur: false };
export const BACKDROP_STORAGE_KEY = 'hm_backdrop';
export const BACKDROP_IMAGE_KEY = 'hm_backdrop_image';
export const MAX_BACKDROP_IMAGE_CHARS = 2_200_000;

const PRESET_IDS = BACKDROP_PRESETS.map((preset) => preset.id);
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const IMAGE_FILE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

type BackdropStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): BackdropStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function isBackdropPreset(value: unknown): value is BackdropPresetId {
  return typeof value === 'string' && PRESET_IDS.includes(value as BackdropPresetId);
}

export function isBackdropSettings(value: unknown): value is BackdropSettings {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<BackdropSettings>;
  return isBackdropPreset(candidate.preset) && typeof candidate.blur === 'boolean';
}

export function isBackdropImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_BACKDROP_IMAGE_CHARS && IMAGE_DATA_URL.test(value);
}

export function isBackdropImageFile(type: string): boolean {
  return IMAGE_FILE_TYPES.includes(type);
}

export function resolveBackdropSettings(settings: BackdropSettings, image: string | null): BackdropSettings {
  if (settings.preset === 'custom' && !image) return { preset: 'carbon', blur: settings.blur };
  return settings;
}

export function loadBackdropSettings(storage: BackdropStorage | null = browserStorage()): BackdropSettings {
  if (!storage) return { ...DEFAULT_BACKDROP_SETTINGS };
  try {
    const parsed: unknown = JSON.parse(storage.getItem(BACKDROP_STORAGE_KEY) || 'null');
    if (!isBackdropSettings(parsed)) return { ...DEFAULT_BACKDROP_SETTINGS };
    const image = storage.getItem(BACKDROP_IMAGE_KEY);
    if (parsed.preset === 'custom' && !isBackdropImageDataUrl(image)) return { preset: 'carbon', blur: parsed.blur };
    return { ...parsed };
  } catch {
    return { ...DEFAULT_BACKDROP_SETTINGS };
  }
}

export function saveBackdropSettings(
  settings: BackdropSettings,
  storage: BackdropStorage | null = browserStorage(),
): boolean {
  if (!storage || !isBackdropSettings(settings)) return false;
  try {
    storage.setItem(BACKDROP_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function loadBackdropImage(storage: BackdropStorage | null = browserStorage()): string | null {
  if (!storage) return null;
  try {
    const value = storage.getItem(BACKDROP_IMAGE_KEY);
    return isBackdropImageDataUrl(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveBackdropImage(
  dataUrl: string,
  storage: BackdropStorage | null = browserStorage(),
): boolean {
  if (!storage || !isBackdropImageDataUrl(dataUrl)) return false;
  try {
    storage.setItem(BACKDROP_IMAGE_KEY, dataUrl);
    return true;
  } catch {
    return false;
  }
}

export function clearBackdropImage(storage: BackdropStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(BACKDROP_IMAGE_KEY);
  } catch {
    // Removing from a blocked storage is safe to ignore.
  }
}
