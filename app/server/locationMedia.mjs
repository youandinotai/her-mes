import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const STILL_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MOTION_MIMES = new Set(['image/gif', 'video/mp4']);
const ITEM_KEYS = new Set(['name', 'mime', 'dataBase64', 'alt']);
const EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
};

export class LocationMediaError extends Error {
  constructor(message, status = 400, code = 'BAD_LOCATION_MEDIA') {
    super(message);
    this.name = 'LocationMediaError';
    this.status = status;
    this.code = code;
  }
}

function bad(message) {
  throw new LocationMediaError(message);
}

function detectMime(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString())) return 'image/gif';
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString() === 'ftyp') return 'video/mp4';
  return '';
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0) bad('dataBase64 must be canonical base64.');
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const contentEnd = value.length - padding;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const valid = (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
      || (code >= 48 && code <= 57) || code === 43 || code === 47;
    if ((index < contentEnd && !valid) || (index >= contentEnd && value[index] !== '=')) {
      bad('dataBase64 must be canonical base64.');
    }
  }
  const buffer = Buffer.from(value, 'base64');
  if (buffer.toString('base64') !== value) bad('dataBase64 must be canonical base64.');
  return buffer;
}

function parseItem(value, label, allowedMimes) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(`${label} must be an object.`);
  if (Object.keys(value).some((key) => !ITEM_KEYS.has(key))) bad(`${label} contains unknown fields.`);
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 160 || /[\x00-\x1f]/.test(value.name)) {
    bad(`${label}.name must be a short filename.`);
  }
  if (typeof value.alt !== 'string') bad(`${label}.alt is required.`);
  const alt = value.alt.trim();
  if (alt.length < 8 || alt.length > 240) bad(`${label}.alt must be 8–240 characters.`);
  if (typeof value.mime !== 'string' || !allowedMimes.has(value.mime)) bad(`${label} has an unsupported MIME type.`);
  const buffer = decodeBase64(value.dataBase64);
  if (buffer.length > MAX_FILE_BYTES) bad(`${label} exceeds the 25 MiB file limit.`);
  const mime = detectMime(buffer);
  if (!mime || mime !== value.mime) bad(`${label} declared MIME does not match its bytes.`);
  return { buffer, mime, alt, extension: EXTENSIONS[mime] };
}

export function parseLocationMediaSet(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) bad('A location media set is required.');
  if (Object.keys(body).some((key) => !['sourceNote', 'motion', 'stills'].includes(key))) bad('The media set contains unknown fields.');
  if (typeof body.sourceNote !== 'string') bad('sourceNote is required.');
  const sourceNote = body.sourceNote.trim();
  if (sourceNote.length < 8 || sourceNote.length > 500) bad('sourceNote must be 8–500 characters.');
  if (!Array.isArray(body.stills) || body.stills.length !== 3) bad('Exactly three stills are required.');
  const motion = parseItem(body.motion, 'motion', MOTION_MIMES);
  const stills = body.stills.map((item, index) => parseItem(item, `stills[${index}]`, STILL_MIMES));
  const total = motion.buffer.length + stills.reduce((sum, item) => sum + item.buffer.length, 0);
  if (total > MAX_TOTAL_BYTES) bad('The decoded media set exceeds the 30 MiB total limit.');
  return { sourceNote, motion, stills };
}

function safeLocationId(locationId) {
  return typeof locationId === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/.test(locationId);
}

function publicItem(item, file, url) {
  return {
    file,
    mime: item.mime,
    bytes: item.buffer.length,
    sha256: crypto.createHash('sha256').update(item.buffer).digest('hex'),
    alt: item.alt,
    url,
  };
}

export async function writeLocationMediaSet(dataDir, locationId, parsed) {
  if (!safeLocationId(locationId)) bad('A safe location ID is required.');
  const setId = crypto.randomUUID();
  const root = path.resolve(dataDir, 'location-media');
  const directory = path.resolve(root, locationId, setId);
  if (!directory.startsWith(`${root}${path.sep}`)) bad('The media destination is not contained.');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const files = [
    { item: parsed.motion, file: `motion.${parsed.motion.extension}` },
    ...parsed.stills.map((item, index) => ({ item, file: `still-${index + 1}.${item.extension}` })),
  ];
  for (const { item, file } of files) {
    await fs.writeFile(path.join(directory, file), item.buffer, { flag: 'wx', mode: 0o600 });
  }
  const prefix = `/api/location-media/${locationId}/${setId}`;
  return {
    setId,
    sourceNote: parsed.sourceNote,
    createdAt: new Date().toISOString(),
    motion: publicItem(parsed.motion, files[0].file, `${prefix}/${files[0].file}`),
    stills: files.slice(1).map(({ item, file }) => publicItem(item, file, `${prefix}/${file}`)),
  };
}

export function findLocationMediaItem(location, history, setId, file) {
  if (!location || typeof setId !== 'string' || typeof file !== 'string') return null;
  const sets = [location.media, ...(Array.isArray(history) ? history : [])].filter(Boolean);
  for (const set of sets) {
    if (set.setId !== setId) continue;
    const item = [set.motion, ...(Array.isArray(set.stills) ? set.stills : [])]
      .find((candidate) => candidate?.file === file);
    if (item) return { set, item };
  }
  return null;
}
