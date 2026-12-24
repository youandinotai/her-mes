import JSZip from 'jszip';
import {
  archiveBasename,
  archiveDirname,
  findZipPath,
  normalizeArchivePath,
  readZip,
  resolveArchivePath,
  zipText,
} from './zip.ts';

/**
 * Live2D (Cubism 4) archive inspection. The archive format follows AIRI's
 * `stage-ui-live2d` package (MIT License, Copyright 2024-PRESENT Neko Ayaka):
 * a ZIP holding one `*.model3.json`, its `.moc3`, textures, motions and
 * expressions. Only inspection lives here; rendering is in the Live2D stage.
 */

export const LIVE2D_MAX_BYTES = 100 * 1024 * 1024;

export interface Live2DSummary {
  fileName: string;
  archiveBytes: number;
  modelPath: string;
  mocPath: string;
  /** MOC3 format version byte stored after the "MOC3" magic (3, 4 or 5). */
  mocVersion: number | null;
  textures: number;
  motionGroups: string[];
  motionCount: number;
  expressions: string[];
  warnings: string[];
}

/** Candidate `.model3.json` settings files, shallowest first. */
function live2dModelCandidates(paths: string[]): string[] {
  return paths
    .filter((path) => {
      const lower = path.toLowerCase();
      return lower.endsWith('model3.json') && !lower.endsWith('items_pinned_to_model.json');
    })
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
}

export interface Live2DSelection {
  modelPath: string;
  json: any;
}

/** Path of `targetPath` relative to the folder of `modelPath`, as model settings write references. */
function relativeArchiveRef(modelPath: string, targetPath: string): string {
  const from = archiveDirname(normalizeArchivePath(modelPath)).split('/').filter(Boolean);
  const to = normalizeArchivePath(targetPath).split('/').filter(Boolean);
  let shared = 0;
  while (shared < from.length && shared < to.length && from[shared] === to[shared]) shared += 1;
  return `${'../'.repeat(from.length - shared)}${to.slice(shared).join('/')}`;
}

function resolveRef(modelPath: string, paths: string[], reference: unknown): string | null {
  if (typeof reference !== 'string' || !reference.trim()) return null;
  const found = findZipPath(paths, resolveArchivePath(modelPath, reference));
  return found ? relativeArchiveRef(modelPath, found) : null;
}

/**
 * Rewrites every FileReferences path to the exact archive entry (case and
 * percent-encoding fixed) and drops references that are not in the archive, so
 * one missing motion file cannot stop the model from loading. Used by the
 * inspector and by the Live2D stage runtime.
 */
export function normalizeLive2DSettings(modelPath: string, raw: any, paths: string[]): any {
  const refs = raw?.FileReferences;
  if (!refs || typeof refs !== 'object') return raw;
  const next = { ...raw, FileReferences: { ...refs } } as any;
  const fileRefs = next.FileReferences;

  const moc = resolveRef(modelPath, paths, refs.Moc);
  fileRefs.Moc = moc ?? refs.Moc;

  if (Array.isArray(refs.Textures)) {
    const textures = refs.Textures.map((texture: unknown) => resolveRef(modelPath, paths, texture)).filter(Boolean);
    if (textures.length) fileRefs.Textures = textures;
  }

  for (const key of ['Physics', 'Pose', 'DisplayInfo'] as const) {
    if (typeof refs[key] === 'string') {
      const resolved = resolveRef(modelPath, paths, refs[key]);
      if (resolved) fileRefs[key] = resolved;
      else delete fileRefs[key];
    }
  }

  if (refs.Motions && typeof refs.Motions === 'object') {
    const motions: Record<string, any[]> = {};
    for (const [group, list] of Object.entries(refs.Motions)) {
      if (!Array.isArray(list)) continue;
      const entries: any[] = [];
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const file = resolveRef(modelPath, paths, (entry as any).File);
        if (!file) continue;
        const clean: any = { ...(entry as any), File: file };
        if (typeof clean.Sound === 'string') {
          const sound = resolveRef(modelPath, paths, clean.Sound);
          if (sound) clean.Sound = sound;
          else delete clean.Sound;
        }
        entries.push(clean);
      }
      if (entries.length) motions[group] = entries;
    }
    if (Object.keys(motions).length) fileRefs.Motions = motions;
    else delete fileRefs.Motions;
  }

  if (Array.isArray(refs.Expressions)) {
    const expressions: any[] = [];
    for (const entry of refs.Expressions) {
      if (!entry || typeof entry !== 'object') continue;
      const file = resolveRef(modelPath, paths, (entry as any).File);
      if (!file) continue;
      const name = typeof entry.Name === 'string' && entry.Name.trim()
        ? entry.Name
        : archiveBasename(file).replace(/\.exp3\.json$/i, '');
      expressions.push({ ...entry, Name: name, File: file });
    }
    if (expressions.length) fileRefs.Expressions = expressions;
    else delete fileRefs.Expressions;
  }

  for (const key of Object.keys(fileRefs)) {
    if (fileRefs[key] == null) delete fileRefs[key];
  }
  return next;
}

/**
 * Picks the `.model3.json` for an archive: shallowest first, preferring one
 * whose moc file exists so a stale or unrelated settings file cannot hide the
 * real model. Returns the parsed settings JSON without normalizing it.
 */
export async function selectLive2DSettings(zip: JSZip, paths: string[]): Promise<Live2DSelection> {
  const candidates = live2dModelCandidates(paths);
  if (candidates.length === 0) {
    if (paths.some((path) => path.toLowerCase().endsWith('model.json'))) {
      throw new Error('Cubism 2 models (.model.json) are not supported. Export the model with Cubism 4 or newer (.model3.json).');
    }
    throw new Error('Live2D archive must contain a .model3.json file.');
  }
  let fallback: Live2DSelection | null = null;
  for (const modelPath of candidates) {
    let json: any;
    try {
      json = JSON.parse(await zipText(zip, modelPath));
    } catch {
      continue;
    }
    const selection = { modelPath, json };
    if (!fallback) fallback = selection;
    const mocRef = json?.FileReferences?.Moc;
    if (typeof mocRef === 'string' && findZipPath(paths, resolveArchivePath(modelPath, mocRef))) return selection;
  }
  if (fallback) return fallback;
  throw new Error(`The model settings file is not valid JSON: ${archiveBasename(candidates[0]!)}.`);
}

export function readMocVersion(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 5) return null;
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'MOC3') return null;
  return bytes[4];
}

export async function inspectLive2DArchive(file: File): Promise<Live2DSummary> {
  if (file.size > LIVE2D_MAX_BYTES) throw new Error('Live2D archives must be 100 MB or smaller.');
  if (!file.name.toLowerCase().endsWith('.zip')) {
    throw new Error('Choose a Live2D .zip archive (Cubism 4, with a .model3.json file).');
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
  const modelFiles = live2dModelCandidates(paths);
  const { modelPath, json } = await selectLive2DSettings(zip, paths);
  if (modelFiles.length > 1) {
    warnings.push(`Archive has ${modelFiles.length} .model3.json files; using ${modelPath}.`);
  }
  const references = json?.FileReferences;
  const moc = typeof references?.Moc === 'string' ? references.Moc : '';
  const textureRefs: string[] = Array.isArray(references?.Textures)
    ? references.Textures.filter((entry: unknown): entry is string => typeof entry === 'string' && entry.length > 0)
    : [];
  if (!moc || textureRefs.length === 0) {
    throw new Error(`The model settings file has no moc or texture references: ${archiveBasename(modelPath)}.`);
  }

  const mocPath = findZipPath(paths, resolveArchivePath(modelPath, moc));
  if (!mocPath) throw new Error(`Missing moc file referenced by the model: ${moc}`);
  const mocBytes = await zip.files[mocPath]!.async('uint8array');
  const mocVersion = readMocVersion(mocBytes);
  if (mocVersion === null) throw new Error(`The moc file is not a valid MOC3 file: ${archiveBasename(mocPath)}.`);

  const missingTextures: string[] = [];
  for (const reference of textureRefs) {
    const found = findZipPath(paths, resolveArchivePath(modelPath, reference));
    if (!found) missingTextures.push(reference);
  }
  if (missingTextures.length > 0) {
    throw new Error(`Missing texture files referenced by the model: ${missingTextures.slice(0, 4).join(', ')}${missingTextures.length > 4 ? '…' : ''}`);
  }

  const motionGroups: string[] = [];
  let motionCount = 0;
  let missingMotions = 0;
  const motions = references?.Motions && typeof references.Motions === 'object' ? references.Motions : {};
  for (const [group, entries] of Object.entries<any>(motions)) {
    if (!Array.isArray(entries) || entries.length === 0) continue;
    motionGroups.push(group);
    for (const entry of entries) {
      if (typeof entry?.File !== 'string') continue;
      motionCount += 1;
      if (!findZipPath(paths, resolveArchivePath(modelPath, entry.File))) missingMotions += 1;
    }
  }
  if (missingMotions > 0) {
    warnings.push(`${missingMotions} referenced motion file${missingMotions === 1 ? ' is' : 's are'} not in the archive and will be skipped.`);
  }

  const expressions: string[] = [];
  let missingExpressions = 0;
  const expressionRefs: any[] = Array.isArray(references?.Expressions) ? references.Expressions : [];
  for (const [index, entry] of expressionRefs.entries()) {
    if (typeof entry?.File !== 'string') continue;
    const name = typeof entry.Name === 'string' && entry.Name ? entry.Name : `Expression ${index + 1}`;
    expressions.push(name);
    if (!findZipPath(paths, resolveArchivePath(modelPath, entry.File))) missingExpressions += 1;
  }
  if (missingExpressions > 0) {
    warnings.push(`${missingExpressions} referenced expression file${missingExpressions === 1 ? ' is' : 's are'} not in the archive and will be skipped.`);
  }

  return {
    fileName: file.name,
    archiveBytes: file.size,
    modelPath,
    mocPath,
    mocVersion,
    textures: textureRefs.length,
    motionGroups,
    motionCount,
    expressions,
    warnings,
  };
}
