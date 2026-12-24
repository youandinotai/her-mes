import JSZip from 'jszip';
import { archiveBasename, archiveDirname, archiveStripExt, bytesToBlob, normalizeArchivePath, readZip, zipBytes } from './zip.ts';

/**
 * Tachie archive format follows AIRI's `stage-ui-tachie` package (MIT License,
 * Copyright 2024-PRESENT Neko Ayaka): a `.tachie.zip` with one complete image
 * per emotion. `neutral` is required; every other emotion falls back to it.
 */

export const TACHIE_MAX_BYTES = 100 * 1024 * 1024;
export const TACHIE_ARCHIVE_SUFFIX = '.tachie.zip';

export const TACHIE_EMOTIONS = [
  'happy',
  'sad',
  'angry',
  'think',
  'surprised',
  'awkward',
  'question',
  'curious',
  'neutral',
] as const;

export type TachieEmotion = (typeof TACHIE_EMOTIONS)[number];
export const DEFAULT_TACHIE_EMOTION: TachieEmotion = 'neutral';

export function isTachieEmotion(value: string): value is TachieEmotion {
  return (TACHIE_EMOTIONS as readonly string[]).includes(value);
}

export function tachieEmotionFromFileName(fileName: string): TachieEmotion | undefined {
  const stem = archiveStripExt(archiveBasename(fileName)).toLowerCase();
  return isTachieEmotion(stem) ? stem : undefined;
}

export interface ImageSize {
  width: number;
  height: number;
}

export type ImageMeasure = (bytes: Uint8Array, fileName: string) => Promise<ImageSize | null>;

export interface TachieSummary {
  fileName: string;
  archiveBytes: number;
  /** Recognized emotions in stable protocol order. */
  emotions: TachieEmotion[];
  /** Archive files that are not emotion images and will not be shown. */
  ignored: string[];
  width: number | null;
  height: number | null;
  warnings: string[];
}

async function measureWithBitmap(bytes: Uint8Array, fileName: string): Promise<ImageSize | null> {
  if (typeof createImageBitmap !== 'function') return null;
  const extension = fileName.toLowerCase().split('.').pop();
  const type = extension === 'png' ? 'image/png'
    : extension === 'gif' ? 'image/gif'
      : extension === 'webp' ? 'image/webp'
        : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
          : 'application/octet-stream';
  const blob = bytesToBlob(bytes, type);
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/**
 * Inspects a Tachie archive without keeping decoded images. In the browser
 * every recognized image is decoded to confirm it is readable and that all
 * images share one pixel size; tests can pass their own `measureImage`.
 */
export async function inspectTachieArchive(
  file: File,
  options: { measureImage?: ImageMeasure } = {},
): Promise<TachieSummary> {
  if (file.size > TACHIE_MAX_BYTES) throw new Error('Tachie archives must be 100 MB or smaller.');
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.zip')) {
    throw new Error('Choose a .tachie.zip archive of emotion images (neutral.png, happy.png, ...).');
  }

  let zip: JSZip;
  try {
    zip = await readZip(await file.arrayBuffer());
  } catch {
    throw new Error('That file is not a readable ZIP archive.');
  }
  const paths = Object.keys(zip.files).filter((path) => {
    const entry = zip.files[path];
    if (!entry || entry.dir) return false;
    const clean = normalizeArchivePath(path);
    if (!clean) return false;
    return !clean.split('/').some((segment) => segment === '__MACOSX' || segment === '.DS_Store' || segment.startsWith('._'));
  }).sort((a, b) => a.localeCompare(b));

  const warnings: string[] = [];
  if (!lowerName.endsWith(TACHIE_ARCHIVE_SUFFIX)) {
    warnings.push(`Tachie archives normally end with ${TACHIE_ARCHIVE_SUFFIX}.`);
  }

  const detected = new Map<TachieEmotion, string>();
  const ignored: string[] = [];
  let folder: string | null = null;
  for (const path of paths) {
    const emotion = tachieEmotionFromFileName(path);
    if (!emotion) {
      ignored.push(path);
      continue;
    }
    const parent = archiveDirname(path);
    if (folder === null) folder = parent;
    else if (folder !== parent) {
      throw new Error('Keep every Tachie emotion image in one folder (with at most one wrapping folder).');
    }
    if (detected.has(emotion)) {
      throw new Error(`Found more than one image for Tachie emotion "${emotion}" (${archiveBasename(detected.get(emotion)!)} and ${archiveBasename(path)}).`);
    }
    detected.set(emotion, path);
  }
  if (detected.size === 0) {
    throw new Error('Tachie archive has no emotion images. Name the files neutral.png, happy.png, sad.png, and so on.');
  }
  if (!detected.has(DEFAULT_TACHIE_EMOTION)) {
    throw new Error('Tachie archive needs a neutral image (neutral.png, neutral.webp, ...).');
  }
  if (ignored.length > 0) {
    warnings.push(`Ignored ${ignored.length} file${ignored.length === 1 ? '' : 's'} that ${ignored.length === 1 ? 'is' : 'are'} not emotion images.`);
  }

  const measure = options.measureImage ?? measureWithBitmap;
  let shared: ImageSize | null = null;
  let firstEmotion: TachieEmotion | null = null;
  for (const [emotion, path] of detected) {
    const bytes = await zipBytes(zip, path);
    const size = await measure(bytes, archiveBasename(path));
    if (!size) throw new Error(`Could not read the Tachie image: ${archiveBasename(path)}.`);
    if (!shared) {
      shared = size;
      firstEmotion = emotion;
    } else if (size.width !== shared.width || size.height !== shared.height) {
      throw new Error(
        `All Tachie images must have the same pixel size: "${firstEmotion}" is ${shared.width}×${shared.height} but "${emotion}" is ${size.width}×${size.height}.`,
      );
    }
  }

  return {
    fileName: file.name,
    archiveBytes: file.size,
    emotions: TACHIE_EMOTIONS.filter((emotion) => detected.has(emotion)),
    ignored,
    width: shared?.width ?? null,
    height: shared?.height ?? null,
    warnings,
  };
}

/** Reads the active emotion image bytes from the archive (falls back to neutral). */
export async function readTachieImage(file: File, emotion: TachieEmotion): Promise<{ bytes: Uint8Array; fileName: string }> {
  const zip = await readZip(await file.arrayBuffer());
  const paths = Object.keys(zip.files).filter((path) => {
    const entry = zip.files[path];
    return Boolean(entry && !entry.dir);
  });
  const byEmotion = new Map<TachieEmotion, string>();
  for (const path of paths) {
    const entryEmotion = tachieEmotionFromFileName(path);
    if (entryEmotion && !byEmotion.has(entryEmotion)) byEmotion.set(entryEmotion, path);
  }
  const path = byEmotion.get(emotion) ?? byEmotion.get(DEFAULT_TACHIE_EMOTION);
  if (!path) throw new Error('Tachie archive needs a neutral image.');
  return { bytes: await zipBytes(zip, path), fileName: archiveBasename(path) };
}
