import type { LocationMedia, LocationMediaItem, LocationMediaMime } from './types';

const extensions: Record<LocationMediaMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
};

const stillMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const motionMimes = new Set(['image/gif', 'video/mp4']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidItem(
  value: unknown,
  setId: string,
  expectedFile: string,
  allowedMimes: Set<string>,
): value is LocationMediaItem {
  if (!isRecord(value)) return false;
  const mime = typeof value.mime === 'string' ? value.mime : '';
  if (!allowedMimes.has(mime) || !(mime in extensions)) return false;
  if (value.file !== expectedFile || expectedFile.split('.').pop() !== extensions[mime as LocationMediaMime]) return false;
  if (!Number.isSafeInteger(value.bytes) || (value.bytes as number) <= 0 || (value.bytes as number) > 25 * 1024 * 1024) return false;
  if (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) return false;
  if (typeof value.alt !== 'string' || value.alt.trim() !== value.alt || value.alt.length < 8 || value.alt.length > 240) return false;
  if (typeof value.url !== 'string') return false;
  const match = /^\/api\/location-media\/([A-Za-z0-9-]+)\/([^/]+)\/([^/]+)$/.exec(value.url);
  return Boolean(match && match[2] === setId && match[3] === expectedFile);
}

export function isCompleteLocationMedia(value: unknown): value is LocationMedia {
  if (!isRecord(value)) return false;
  if (typeof value.setId !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(value.setId)) return false;
  if (typeof value.sourceNote !== 'string' || value.sourceNote.trim() !== value.sourceNote || value.sourceNote.length < 8 || value.sourceNote.length > 500) return false;
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt))) return false;
  if (!Array.isArray(value.stills) || value.stills.length !== 3) return false;
  if (!isRecord(value.motion) || typeof value.motion.mime !== 'string' || !motionMimes.has(value.motion.mime)) return false;
  const motionExtension = extensions[value.motion.mime as LocationMediaMime];
  if (!isValidItem(value.motion, value.setId, `motion.${motionExtension}`, motionMimes)) return false;
  return value.stills.every((still, index) => {
    if (!isRecord(still) || typeof still.mime !== 'string' || !stillMimes.has(still.mime)) return false;
    const extension = extensions[still.mime as LocationMediaMime];
    return isValidItem(still, value.setId as string, `still-${index + 1}.${extension}`, stillMimes);
  });
}

export function shouldShowGif(mime: string, reducedMotion: boolean, optedIn: boolean): boolean {
  return mime === 'image/gif' && (!reducedMotion || optedIn);
}
