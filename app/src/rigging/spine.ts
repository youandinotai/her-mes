import JSZip from 'jszip';
import {
  archiveBasename,
  archiveDirname,
  archiveStripExt,
  bytesToBlob,
  findZipPath,
  normalizeArchivePath,
  readZip,
  resolveArchivePath,
  zipBytes,
  zipText,
} from './zip.ts';

/**
 * Spine archive inspection and asset extraction. The archive layout and
 * version routing follow AIRI's `stage-ui-spine` package (MIT License for the
 * original code, Copyright 2024-PRESENT Neko Ayaka). The Spine Runtimes used
 * to render a skeleton are © Esoteric Software LLC and need a Spine Editor
 * license; see the README.
 */

export const SPINE_MAX_BYTES = 100 * 1024 * 1024;

export type SpineVersion = '4.0' | '4.1' | '4.2';

export interface SpineLayout {
  skeletonPath: string;
  skeletonFormat: 'binary' | 'json';
  atlasPath: string;
  texturePaths: string[];
  variants: string[];
}

export interface SpineAssets {
  layout: SpineLayout;
  rawData: Record<string, string | Uint8Array>;
  blobUrls: Record<string, string>;
  dispose: () => void;
}

export interface SpineSummary {
  fileName: string;
  archiveBytes: number;
  layout: SpineLayout;
  version: SpineVersion;
  rawVersion: string | null;
  animations: string[];
  skins: string[];
  warnings: string[];
}

const TEXTURE_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg', '.gif'];

export function isSpineAtlasPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.atlas') || lower.endsWith('.atlas.txt');
}

export function isSpineTexturePath(path: string): boolean {
  const lower = path.toLowerCase();
  return TEXTURE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Texture page file names listed at the top of each atlas page block. */
export function spineAtlasPages(atlasText: string): string[] {
  const pages: string[] = [];
  for (const rawLine of atlasText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.includes(':')) continue;
    if (isSpineTexturePath(line)) pages.push(line);
  }
  return [...new Set(pages)];
}

function parseVersion(version: string | null | undefined): SpineVersion | undefined {
  if (typeof version !== 'string') return undefined;
  const match = version.match(/^(\d+)\.(\d+)/);
  if (!match) return undefined;
  const key = `${match[1]}.${match[2]}`;
  return key === '4.0' || key === '4.1' || key === '4.2' ? key : undefined;
}

/** Reads the Spine editor version from a binary `.skel` header (8 hash bytes, then a varint-prefixed string). */
export function spineVersionFromBinary(data: Uint8Array): string | null {
  try {
    let offset = 8;
    let length = 0;
    let shift = 0;
    let bytesRead = 0;
    while (offset < data.byteLength) {
      const byte = data[offset++];
      bytesRead += 1;
      length |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
      if (bytesRead > 5) return null;
    }
    if (length <= 1 || offset + length - 1 > data.byteLength) return null;
    return new TextDecoder().decode(data.slice(offset, offset + length - 1));
  } catch {
    return null;
  }
}

export function spineVersionFromJson(text: string): string | null {
  try {
    const root = JSON.parse(text);
    return typeof root?.skeleton?.spine === 'string' ? root.skeleton.spine : null;
  } catch {
    return null;
  }
}

export function detectSpineVersionFromBinary(data: Uint8Array): SpineVersion | undefined {
  return parseVersion(spineVersionFromBinary(data));
}

export function detectSpineVersionFromJson(text: string): SpineVersion | undefined {
  return parseVersion(spineVersionFromJson(text));
}

/**
 * Finds skeleton + atlas pairs in an archive. A pair shares a base name in
 * the same folder; an archive with one skeleton and one atlas that use
 * different names is accepted too.
 */
export function detectSpineLayouts(paths: string[], atlasTexts: Record<string, string>): SpineLayout[] {
  const atlasPaths = paths.filter(isSpineAtlasPath);
  if (atlasPaths.length === 0) throw new Error('Spine archive must contain a .atlas file (for example hero.atlas).');

  const layouts: Array<{ skeletonPath: string; skeletonFormat: 'binary' | 'json'; atlasPath: string }> = [];
  for (const atlasPath of atlasPaths) {
    const base = archiveStripExt(archiveBasename(archiveStripExt(atlasPath)));
    const dir = archiveDirname(atlasPath);
    const binary = findZipPath(paths, `${dir}${base}.skel`);
    const json = findZipPath(paths, `${dir}${base}.json`);
    if (binary) {
      layouts.push({ skeletonPath: binary, skeletonFormat: 'binary', atlasPath });
    } else if (json && !/\.(package|manifest)\b/i.test(json)) {
      layouts.push({ skeletonPath: json, skeletonFormat: 'json', atlasPath });
    }
  }

  if (layouts.length === 0 && atlasPaths.length === 1) {
    const skeletons = paths.filter((path) => {
      const lower = path.toLowerCase();
      if (lower.endsWith('.skel')) return true;
      if (!lower.endsWith('.json')) return false;
      if (lower.endsWith('package.json') || lower.endsWith('manifest.json')) return false;
      return true;
    });
    // Only pair an unmatched skeleton when the archive has exactly one plausible skeleton.
    const candidates = skeletons.filter((path) => !isSpineAtlasPath(path));
    if (candidates.length === 1) {
      const skeletonPath = candidates[0]!;
      layouts.push({
        skeletonPath,
        skeletonFormat: skeletonPath.toLowerCase().endsWith('.skel') ? 'binary' : 'json',
        atlasPath: atlasPaths[0]!,
      });
    }
  }

  if (layouts.length === 0) {
    throw new Error('Spine archive must pair a .skel or .json skeleton with a matching .atlas file.');
  }

  return layouts.map((layout) => {
    const atlasText = atlasTexts[layout.atlasPath] ?? '';
    const texturePaths: string[] = [];
    for (const page of spineAtlasPages(atlasText)) {
      const resolved = findZipPath(paths, resolveArchivePath(layout.atlasPath, page))
        ?? findZipPath(paths, page);
      if (resolved) texturePaths.push(resolved);
    }
    return {
      ...layout,
      texturePaths: [...new Set(texturePaths)],
      variants: layouts.map((candidate) => archiveStripExt(archiveBasename(candidate.skeletonPath))),
    };
  });
}

async function readArchive(file: File): Promise<{ zip: JSZip; paths: string[] }> {
  if (file.size > SPINE_MAX_BYTES) throw new Error('Spine archives must be 100 MB or smaller.');
  if (!file.name.toLowerCase().endsWith('.zip')) throw new Error('Choose a Spine .zip archive (skeleton, atlas and textures).');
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
  return { zip, paths };
}

async function resolveLayouts(zip: JSZip, paths: string[]): Promise<SpineLayout[]> {
  const atlasTexts: Record<string, string> = {};
  for (const path of paths.filter(isSpineAtlasPath)) atlasTexts[path] = await zipText(zip, path);
  const layouts = detectSpineLayouts(paths, atlasTexts);
  const layout = layouts[0]!;
  for (const page of spineAtlasPages(atlasTexts[layout.atlasPath] ?? '')) {
    const resolved = findZipPath(paths, resolveArchivePath(layout.atlasPath, page)) ?? findZipPath(paths, page);
    if (!resolved) throw new Error(`Missing texture page referenced by ${archiveBasename(layout.atlasPath)}: ${page}`);
  }
  return layouts;
}

/** Loads the archive bytes needed by the SpineCanvas stage and keeps texture blob URLs alive. */
export async function loadSpineZipAssets(file: File): Promise<SpineAssets> {
  const { zip, paths } = await readArchive(file);
  const layouts = await resolveLayouts(zip, paths);
  const layout = layouts[0]!;
  const rawData: Record<string, string | Uint8Array> = {};
  rawData[layout.atlasPath] = await zipText(zip, layout.atlasPath);
  rawData[layout.skeletonPath] = layout.skeletonFormat === 'binary'
    ? await zipBytes(zip, layout.skeletonPath)
    : await zipText(zip, layout.skeletonPath);
  const blobUrls: Record<string, string> = {};
  for (const texturePath of layout.texturePaths) {
    const bytes = await zipBytes(zip, texturePath);
    blobUrls[texturePath] = URL.createObjectURL(bytesToBlob(bytes));
  }
  return {
    layout,
    rawData,
    blobUrls,
    dispose: () => {
      for (const url of Object.values(blobUrls)) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* already revoked */
        }
      }
    },
  };
}

export async function inspectSpineArchive(file: File): Promise<SpineSummary> {
  const { zip, paths } = await readArchive(file);
  const layouts = await resolveLayouts(zip, paths);
  const layout = layouts[0]!;
  const warnings: string[] = [];
  if (layouts.length > 1) warnings.push(`Archive has ${layouts.length} Spine models; using ${archiveBasename(layout.skeletonPath)}.`);

  const skeletonBytes = await zip.files[layout.skeletonPath]!.async('uint8array');
  let rawVersion: string | null = null;
  let version: SpineVersion | undefined;
  let animations: string[] = [];
  let skins: string[] = [];
  if (layout.skeletonFormat === 'binary') {
    rawVersion = spineVersionFromBinary(skeletonBytes);
    version = parseVersion(rawVersion);
  } else {
    const text = new TextDecoder().decode(skeletonBytes);
    rawVersion = spineVersionFromJson(text);
    version = parseVersion(rawVersion);
    try {
      const json = JSON.parse(text);
      if (json?.animations && typeof json.animations === 'object') animations = Object.keys(json.animations);
      if (Array.isArray(json?.skins)) {
        skins = json.skins.map((skin: any) => (typeof skin?.name === 'string' ? skin.name : '')).filter(Boolean);
      } else if (json?.skins && typeof json.skins === 'object') {
        skins = Object.keys(json.skins);
      }
    } catch {
      throw new Error(`The Spine skeleton JSON is not valid JSON: ${archiveBasename(layout.skeletonPath)}.`);
    }
  }
  if (!version) {
    if (rawVersion) {
      throw new Error(`Spine ${rawVersion} is not supported. Export the model with Spine 4.0, 4.1 or 4.2.`);
    }
    version = '4.2';
    warnings.push('The Spine version was not found in the skeleton; trying Spine 4.2.');
  }

  return {
    fileName: file.name,
    archiveBytes: file.size,
    layout,
    version,
    rawVersion,
    animations,
    skins,
    warnings,
  };
}
