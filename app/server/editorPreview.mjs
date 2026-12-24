// Editor preview hub: pairs a 3D editor adapter (Blender, Godot, Unity, Unreal
// Engine, Roblox Studio) with the studio page. A browser owner starts a
// session and gets a pairing code; the adapter pushes PNG/JPEG/WebP frames with
// that code, and the studio page polls the newest frame. Everything is kept in
// memory only and expires after 20 minutes.
import { createHash, randomInt as nodeRandomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import JSZip from 'jszip';

export const ADAPTERS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'editor-adapters');
export const EDITOR_PREVIEW_TTL_MS = 20 * 60 * 1000;
export const EDITOR_PREVIEW_MAX_FRAME_BYTES = Math.floor(2.5 * 1024 * 1024);
export const EDITOR_PREVIEW_POLL_MS = 600;

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const FRAME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const ADAPTER_SOURCES = {
  blender: { fileName: 'hermes_editor_preview_blender.py', contentType: 'text/plain; charset=utf-8' },
  godot: { fileName: 'hermes_editor_preview_godot.zip', contentType: 'application/zip' },
  unity: { fileName: 'HerMesEditorPreview.cs', contentType: 'text/plain; charset=utf-8' },
  unreal: { fileName: 'hermes_editor_preview_unreal.py', contentType: 'text/plain; charset=utf-8' },
  roblox: { fileName: 'hermes_editor_preview_roblox.zip', contentType: 'application/zip' },
};

export const EDITOR_PREVIEW_EDITORS = [
  {
    id: 'blender',
    label: 'Blender',
    summary: 'Python add-on. Sends the 3D Viewport you are looking at.',
    fileName: ADAPTER_SOURCES.blender.fileName,
    steps: [
      'Blender 3.6 or newer. In Edit > Preferences > Add-ons, open the drop-down menu and choose Install from Disk... (Install... in older versions).',
      'Select hermes_editor_preview_blender.py and enable "Her-Me Editor Preview".',
      'In the 3D Viewport press N, open the Her-Me tab, paste the pairing code, then click Start preview.',
    ],
  },
  {
    id: 'godot',
    label: 'Godot',
    summary: 'Editor plugin (Godot 4.2 or newer). Sends the edited 3D viewport.',
    fileName: ADAPTER_SOURCES.godot.fileName,
    steps: [
      'Unzip the archive into your project so that addons/hermes_editor_preview/plugin.cfg exists.',
      'Open Project > Project Settings > Plugins and enable "Her-Me Editor Preview".',
      'Open the Her-Me Preview panel at the bottom of the editor, paste the pairing code, then click Start preview.',
    ],
  },
  {
    id: 'unity',
    label: 'Unity',
    summary: 'Editor script. Sends the Game view camera, or the Scene view camera in edit mode.',
    fileName: ADAPTER_SOURCES.unity.fileName,
    steps: [
      'Copy HerMesEditorPreview.cs into Assets/Editor/ of your Unity project.',
      'Open Tools > Her-Me > Editor Preview.',
      'Paste the pairing code and click Start preview.',
    ],
  },
  {
    id: 'unreal',
    label: 'Unreal Engine',
    summary: 'Python script for Unreal Engine 5. Asks for a HighResShot of the level viewport.',
    fileName: ADAPTER_SOURCES.unreal.fileName,
    steps: [
      'Enable Edit > Plugins > "Python Editor Script Plugin" and restart the editor.',
      'Open hermes_editor_preview_unreal.py, set PAIRING_CODE at the top, save the file.',
      'Open your level, then run Tools > Execute Python Script... and pick the file.',
    ],
  },
  {
    id: 'roblox',
    label: 'Roblox Studio',
    summary: 'Windows capture helper. Roblox Studio plugins cannot read the viewport, so it captures the Studio window.',
    fileName: ADAPTER_SOURCES.roblox.fileName,
    steps: [
      'Windows only. Unzip the archive and double-click hermes_editor_preview_roblox.cmd.',
      'Paste the pairing code when asked. Keep the Roblox Studio window visible and not covered.',
      'Press Ctrl+C in the helper window to stop.',
    ],
  },
];

export class EditorPreviewError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Accepts "ABC-DEF", "abcdef" and similar; returns "" when it is not a code. */
export function normalizeEditorPreviewCode(value) {
  if (typeof value !== 'string') return '';
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length !== CODE_LENGTH) return '';
  for (const char of compact) {
    if (!CODE_ALPHABET.includes(char)) return '';
  }
  return `${compact.slice(0, 3)}-${compact.slice(3)}`;
}

/** Stable owner id from the session cookie header; the cookie itself is never stored. */
export function editorPreviewOwnerKey(cookieHeader) {
  return createHash('sha256').update(typeof cookieHeader === 'string' ? cookieHeader : '').digest('hex');
}

/** Reads the image type and pixel size from magic bytes. Returns null when unsupported or malformed. */
export function editorPreviewImageInfo(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    if (bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (!width || !height) return null;
    return { mime: 'image/png', width, height };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return null;
      const length = bytes.readUInt16BE(offset + 2);
      if (length < 2) return null;
      const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isStartOfFrame) {
        const height = bytes.readUInt16BE(offset + 5);
        const width = bytes.readUInt16BE(offset + 7);
        if (!width || !height) return null;
        return { mime: 'image/jpeg', width, height };
      }
      offset += 2 + length;
    }
    return null;
  }
  if (bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = bytes.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      const width = 1 + bytes.readUIntLE(24, 3);
      const height = 1 + bytes.readUIntLE(27, 3);
      return { mime: 'image/webp', width, height };
    }
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = bytes.readUInt16LE(26) & 0x3fff;
      const height = bytes.readUInt16LE(28) & 0x3fff;
      return width && height ? { mime: 'image/webp', width, height } : null;
    }
    if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = bytes.readUInt32LE(21);
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

/** In-memory pairing hub. All methods are synchronous. */
export function createEditorPreviewHub({
  ttlMs = EDITOR_PREVIEW_TTL_MS,
  maxFrameBytes = EDITOR_PREVIEW_MAX_FRAME_BYTES,
  now = Date.now,
  random = (max) => nodeRandomInt(max),
} = {}) {
  const sessions = new Map();

  function stamp() {
    return new Date(now()).toISOString();
  }

  function sweep() {
    const current = now();
    let removed = 0;
    for (const [code, session] of sessions) {
      if (session.expiresAt <= current) {
        sessions.delete(code);
        removed += 1;
      }
    }
    return removed;
  }

  function newCode() {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let compact = '';
      for (let index = 0; index < CODE_LENGTH; index += 1) compact += CODE_ALPHABET[random(CODE_ALPHABET.length) % CODE_ALPHABET.length];
      const code = `${compact.slice(0, 3)}-${compact.slice(3)}`;
      if (!sessions.has(code)) return code;
    }
    throw new EditorPreviewError(503, 'Could not make a pairing code. Try again.', 'CODE_UNAVAILABLE');
  }

  function view(session) {
    return {
      code: session.code,
      editor: session.editor,
      createdAt: new Date(session.createdAt).toISOString(),
      expiresAt: new Date(session.expiresAt).toISOString(),
      frames: session.frames,
      lastSeenAt: session.lastSeenAt,
      width: session.width,
      height: session.height,
    };
  }

  function owned(code, ownerKey, { allowExpired = false } = {}) {
    const normalized = normalizeEditorPreviewCode(code);
    const session = normalized ? sessions.get(normalized) : undefined;
    if (!session) throw new EditorPreviewError(404, 'Unknown pairing code.', 'UNKNOWN_CODE');
    if (session.ownerKey !== ownerKey) throw new EditorPreviewError(404, 'Unknown pairing code.', 'UNKNOWN_CODE');
    if (session.expiresAt <= now()) {
      sessions.delete(session.code);
      if (!allowExpired) throw new EditorPreviewError(410, 'This preview expired. Start a new preview.', 'EDITOR_PREVIEW_EXPIRED');
    }
    return session;
  }

  return {
    maxFrameBytes,
    startSweep(intervalMs = 60_000) {
      const timer = setInterval(sweep, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
      return timer;
    },
    create({ editor, ownerKey }) {
      if (!ADAPTER_SOURCES[editor]) throw new EditorPreviewError(400, 'Choose one of the listed editors.', 'UNKNOWN_EDITOR');
      sweep();
      for (const [code, session] of sessions) {
        if (session.ownerKey === ownerKey) sessions.delete(code);
      }
      const createdAt = now();
      const session = {
        code: newCode(),
        editor,
        ownerKey,
        createdAt,
        expiresAt: createdAt + ttlMs,
        frames: 0,
        lastSeenAt: null,
        width: 0,
        height: 0,
        frame: null,
      };
      sessions.set(session.code, session);
      return view(session);
    },
    stop({ code, ownerKey }) {
      const session = owned(code, ownerKey, { allowExpired: true });
      sessions.delete(session.code);
      return { ok: true };
    },
    status({ code, ownerKey }) {
      return view(owned(code, ownerKey));
    },
    frame({ code, ownerKey }) {
      const session = owned(code, ownerKey);
      if (!session.frame) return null;
      return { ...session.frame, editor: session.editor, frames: session.frames };
    },
    push({ code, contentType, bytes }) {
      const normalized = normalizeEditorPreviewCode(code);
      const session = normalized ? sessions.get(normalized) : undefined;
      if (!session) throw new EditorPreviewError(404, 'Unknown pairing code.', 'UNKNOWN_CODE');
      if (session.expiresAt <= now()) {
        sessions.delete(session.code);
        throw new EditorPreviewError(410, 'This preview expired. Start a new preview.', 'EDITOR_PREVIEW_EXPIRED');
      }
      const declared = String(contentType || '').split(';')[0].trim().toLowerCase();
      if (!FRAME_TYPES.has(declared)) {
        throw new EditorPreviewError(415, 'Frames must be PNG, JPEG or WebP images.', 'UNSUPPORTED_FRAME');
      }
      const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.alloc(0);
      if (buffer.length === 0) throw new EditorPreviewError(400, 'The frame is empty.', 'INVALID_FRAME');
      if (buffer.length > maxFrameBytes) {
        throw new EditorPreviewError(413, 'The frame is too large. Keep frames under 2.5 MB.', 'FRAME_TOO_LARGE');
      }
      const info = editorPreviewImageInfo(buffer);
      if (!info || info.mime !== declared) {
        throw new EditorPreviewError(400, 'The frame is not a valid PNG, JPEG or WebP image.', 'INVALID_FRAME');
      }
      const receivedAt = now();
      session.frame = { bytes: buffer, contentType: declared, width: info.width, height: info.height, receivedAt };
      session.frames += 1;
      session.lastSeenAt = new Date(receivedAt).toISOString();
      session.width = info.width;
      session.height = info.height;
      return view(session);
    },
    sweep,
  };
}

async function buildAdapter(editorId, adaptersDir) {
  const source = ADAPTER_SOURCES[editorId];
  if (!source) throw new EditorPreviewError(404, 'Unknown editor.', 'UNKNOWN_EDITOR');
  try {
    if (editorId === 'blender') {
      return { ...source, bytes: await readFile(path.join(adaptersDir, 'hermes_editor_preview_blender.py')) };
    }
    if (editorId === 'unity') {
      return { ...source, bytes: await readFile(path.join(adaptersDir, 'HerMesEditorPreview.cs')) };
    }
    if (editorId === 'unreal') {
      return { ...source, bytes: await readFile(path.join(adaptersDir, 'hermes_editor_preview_unreal.py')) };
    }
    const zip = new JSZip();
    if (editorId === 'godot') {
      const folder = path.join(adaptersDir, 'hermes_editor_preview_godot');
      zip.file('addons/hermes_editor_preview/plugin.cfg', await readFile(path.join(folder, 'plugin.cfg')));
      zip.file('addons/hermes_editor_preview/plugin.gd', await readFile(path.join(folder, 'plugin.gd')));
      zip.file(
        'addons/hermes_editor_preview/README.txt',
        'Her-Me Editor Preview for Godot 4.2 or newer.\r\n' +
          'Unzip so that addons/hermes_editor_preview/plugin.cfg exists in your project, enable the plugin in\r\n' +
          'Project > Project Settings > Plugins, then use the "Her-Me Preview" panel at the bottom of the editor.\r\n' +
          'Paste the pairing code from Her-Me\'s Studio and click Start preview.\r\n',
      );
    } else {
      zip.file('hermes_editor_preview_roblox.ps1', await readFile(path.join(adaptersDir, 'hermes_editor_preview_roblox.ps1')));
      zip.file('hermes_editor_preview_roblox.cmd', await readFile(path.join(adaptersDir, 'hermes_editor_preview_roblox_launcher.cmd')));
      zip.file(
        'README.txt',
        'Her-Me Editor Preview for Roblox Studio (Windows).\r\n' +
          'Double-click hermes_editor_preview_roblox.cmd, paste the pairing code from Her-Me\'s Studio, and keep the\r\n' +
          'Roblox Studio window visible. Roblox Studio does not let plugins read the viewport, so the helper captures\r\n' +
          'the Studio window on this computer. Press Ctrl+C in the helper window to stop.\r\n',
      );
    }
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    return { ...source, bytes };
  } catch (error) {
    if (error instanceof EditorPreviewError) throw error;
    throw new EditorPreviewError(500, 'The adapter file could not be read.', 'ADAPTER_UNAVAILABLE');
  }
}

export function registerEditorPreviewRoutes(app, { adultOnly, fail, adaptersDir = ADAPTERS_DIR, hub } = {}) {
  const previews = hub || createEditorPreviewHub();
  if (!hub) previews.startSweep();
  const adapterCache = new Map();
  const gate = typeof adultOnly === 'function' ? adultOnly : (req, res, next) => next();

  function noStore(res) {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
  }

  function ownerOf(req) {
    return editorPreviewOwnerKey(req.headers.cookie || '');
  }

  app.get('/api/editor-preview/editors', gate, (req, res) => {
    noStore(res);
    res.json({
      editors: EDITOR_PREVIEW_EDITORS.map(({ id, label, summary, fileName, steps }) => ({ id, label, summary, fileName, steps })),
      pollMs: EDITOR_PREVIEW_POLL_MS,
      ttlMs: EDITOR_PREVIEW_TTL_MS,
      maxFrameBytes: EDITOR_PREVIEW_MAX_FRAME_BYTES,
    });
  });

  app.post('/api/editor-preview/start', gate, (req, res, next) => {
    noStore(res);
    try {
      const editor = typeof req.body?.editor === 'string' ? req.body.editor.trim().toLowerCase() : '';
      const session = previews.create({ editor, ownerKey: ownerOf(req) });
      res.status(201).json({ session });
    } catch (error) {
      if (error instanceof EditorPreviewError) return fail(res, error.status, error.message, error.code);
      next(error);
    }
  });

  app.post('/api/editor-preview/stop', gate, (req, res, next) => {
    noStore(res);
    try {
      const result = previews.stop({ code: req.body?.code, ownerKey: ownerOf(req) });
      res.json(result);
    } catch (error) {
      if (error instanceof EditorPreviewError) return fail(res, error.status, error.message, error.code);
      next(error);
    }
  });

  app.get('/api/editor-preview/status', gate, (req, res) => {
    noStore(res);
    try {
      res.json({ session: previews.status({ code: req.query.code, ownerKey: ownerOf(req) }) });
    } catch (error) {
      if (error instanceof EditorPreviewError) return fail(res, error.status, error.message, error.code);
      next(error);
    }
  });

  app.get('/api/editor-preview/frame', gate, (req, res) => {
    noStore(res);
    try {
      const frame = previews.frame({ code: req.query.code, ownerKey: ownerOf(req) });
      if (!frame) {
        res.status(204).end();
        return;
      }
      res.set('Content-Type', frame.contentType);
      res.set('X-Editor-Preview-Frame', String(frame.frames));
      res.send(frame.bytes);
    } catch (error) {
      if (error instanceof EditorPreviewError) return fail(res, error.status, error.message, error.code);
      next(error);
    }
  });

  // Called by the editor adapter. The pairing code is the only credential.
  app.post(
    '/api/editor-preview/push',
    express.raw({ type: () => true, limit: previews.maxFrameBytes }),
    (req, res) => {
      noStore(res);
      try {
        const session = previews.push({
          code: typeof req.query.code === 'string' ? req.query.code : '',
          contentType: req.headers['content-type'],
          bytes: req.body,
        });
        res.json({ ok: true, session });
      } catch (error) {
        if (error instanceof EditorPreviewError) return fail(res, error.status, error.message, error.code);
        next(error);
      }
    },
  );

  // Body parser errors on the push route (for example an oversized frame) must
  // return JSON instead of the default HTML error page.
  app.use('/api/editor-preview/push', (error, req, res, next) => {
    if (res.headersSent) return next(error);
    noStore(res);
    if (error?.type === 'entity.too.large' || error?.status === 413) {
      return fail(res, 413, 'The frame is too large. Keep frames under 2.5 MB.', 'FRAME_TOO_LARGE');
    }
    if (error && error.status >= 400 && error.status < 500) {
      return fail(res, 400, 'The frame could not be read.', 'INVALID_FRAME');
    }
    return next(error);
  });

  app.get('/api/editor-preview/adapters/:editor', gate, async (req, res, next) => {
    const editorId = String(req.params.editor || '').toLowerCase();
    if (!ADAPTER_SOURCES[editorId]) return fail(res, 404, 'Unknown editor.', 'UNKNOWN_EDITOR');
    try {
      let adapter = adapterCache.get(editorId);
      if (!adapter) {
        adapter = await buildAdapter(editorId, adaptersDir);
        if (adapterCache.size >= 16) adapterCache.clear();
        adapterCache.set(editorId, adapter);
      }
      noStore(res);
      res.set('Content-Type', adapter.contentType);
      res.set('Content-Disposition', `attachment; filename="${adapter.fileName}"`);
      res.set('Content-Length', String(adapter.bytes.length));
      res.send(adapter.bytes);
    } catch (error) {
      if (error instanceof EditorPreviewError) return fail(res, error.status, error.message, error.code);
      next(error);
    }
  });

  return previews;
}
