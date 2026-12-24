import JSZip from 'jszip';

/**
 * Archive helpers shared by the local model importers (Live2D, Spine, MMD,
 * Tachie). Every file stays in the browser; nothing is uploaded.
 */

const IGNORED_NAME = (segment: string) => segment === '__MACOSX' || segment === '.DS_Store' || segment.startsWith('._');

/**
 * Decodes a ZIP entry name that may omit its declared filename encoding.
 * Valid UTF-8 wins; GBK is the fallback for legacy archives (same rule as
 * AIRI's `decodeZipFileName`, MIT License, Copyright 2024-PRESENT Neko Ayaka).
 */
export function decodeZipFileName(name: Uint8Array | string[]): string {
  if (Array.isArray(name)) return name.join('');
  if (name.every((byte) => byte < 0x80)) return new TextDecoder('utf-8').decode(name);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(name);
  } catch {
    /* not UTF-8; try a legacy code page */
  }
  try {
    return new TextDecoder('gbk', { fatal: true }).decode(name);
  } catch {
    return new TextDecoder('utf-8').decode(name);
  }
}

export function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeArchivePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

export function archiveDirname(path: string): string {
  const normalized = normalizeArchivePath(path);
  const slash = normalized.lastIndexOf('/');
  return slash === -1 ? '' : normalized.slice(0, slash + 1);
}

export function archiveBasename(path: string): string {
  const normalized = normalizeArchivePath(path);
  const slash = normalized.lastIndexOf('/');
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}

export function archiveStripExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? name : name.slice(0, dot);
}

/** Resolves a relative reference (as written inside model files) against the folder of the referencing file. */
export function resolveArchivePath(baseFilePath: string, reference: string): string {
  const clean = safeDecodeUri(reference.split(/[?#]/)[0]).replace(/\\/g, '/');
  const segments = clean.startsWith('/')
    ? []
    : archiveDirname(normalizeArchivePath(baseFilePath)).split('/').filter(Boolean);
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/');
}

export async function readZip(bytes: Uint8Array | ArrayBuffer): Promise<JSZip> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return JSZip.loadAsync(data, { decodeFileName: decodeZipFileName });
}

/** Archive files in stable order, without folders or macOS metadata entries. */
export function zipFiles(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((path) => {
      const entry = zip.files[path];
      if (!entry || entry.dir) return false;
      const clean = normalizeArchivePath(path);
      if (!clean) return false;
      return !clean.split('/').some(IGNORED_NAME);
    })
    .sort((a, b) => a.localeCompare(b));
}

export async function zipText(zip: JSZip, path: string): Promise<string> {
  const entry = zip.file(path);
  if (!entry) throw new Error(`Missing file in archive: ${path}`);
  return entry.async('string');
}

export async function zipBytes(zip: JSZip, path: string): Promise<Uint8Array> {
  const entry = zip.file(path);
  if (!entry) throw new Error(`Missing file in archive: ${path}`);
  return entry.async('uint8array');
}

/** Finds an archive path: exact first, then case-insensitive, then with URI-encoded characters decoded. */
export function findZipPath(paths: string[], wanted: string): string | undefined {
  const normalized = normalizeArchivePath(wanted);
  const exact = paths.find((path) => normalizeArchivePath(path) === normalized);
  if (exact) return exact;
  const lower = normalized.toLowerCase();
  const insensitive = paths.find((path) => normalizeArchivePath(path).toLowerCase() === lower);
  if (insensitive) return insensitive;
  const decoded = normalizeArchivePath(safeDecodeUri(wanted)).toLowerCase();
  return paths.find((path) => normalizeArchivePath(safeDecodeUri(path)).toLowerCase() === decoded);
}

/** Copies archive bytes into a standalone ArrayBuffer-backed Blob (valid BlobPart for strict DOM types). */
export function bytesToBlob(bytes: Uint8Array, type = ''): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
