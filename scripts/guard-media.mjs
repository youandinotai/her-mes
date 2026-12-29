#!/usr/bin/env node
/**
 * Pre-commit guard: no image may enter git, whatever its name or extension.
 *
 * Two independent checks run on every staged file:
 *   1. its extension against the full image-format list below
 *   2. its content against image magic signatures (so a PNG renamed .dat is
 *      still blocked)
 *
 * It also blocks video/audio-free generated media only where gitignore already
 * catches it; this hook's job is the "all images" rule that extensions alone
 * cannot guarantee.
 *
 * The only exception is the two checked-in Her-Me brand icons under
 * app/public/brand; they are application chrome, not generated gallery media.
 */
import { spawnSync } from 'node:child_process';

const BRAND_ICON = /^app\/public\/brand\/her-mes-heart(?:-192)?\.png$/;

const IMAGE_EXTS = new Set([
  // raster / web
  'png', 'apng', 'jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'webp', 'gif', 'bmp', 'dib',
  'tif', 'tiff', 'avif', 'heic', 'heif', 'ico', 'cur', 'icns', 'jxl', 'jp2', 'j2k',
  'jpf', 'jpx', 'jxr', 'wdp', 'hdp', 'psd', 'psb', 'xcf', 'exr', 'hdr', 'tga', 'dds',
  'pcx', 'ppm', 'pgm', 'pbm', 'pnm', 'qoi', 'wbmp', 'xbm', 'xpm',
  // vector / layered
  'svg', 'svgz', 'ai', 'eps',
  // camera raw
  'raw', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'orf', 'rw2', 'raf',
  'pef', 'srw', '3fr', 'erf', 'kdc', 'mef', 'mos', 'mrw', 'x3f',
]);

function sniffImage(buf) {
  if (!buf || buf.length < 2) return null;
  const has = (sig, off = 0) => {
    if (buf.length < off + sig.length) return false;
    for (let i = 0; i < sig.length; i += 1) if (buf[off + i] !== sig[i]) return false;
    return true;
  };
  const ascii = (text, off = 0) => {
    if (buf.length < off + text.length) return false;
    for (let i = 0; i < text.length; i += 1) if (buf[off + i] !== text.charCodeAt(i)) return false;
    return true;
  };
  if (has([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'PNG';
  if (has([0xff, 0xd8, 0xff])) return 'JPEG';
  if (ascii('GIF87a') || ascii('GIF89a')) return 'GIF';
  if (ascii('RIFF') && ascii('WEBP', 8)) return 'WebP';
  if (ascii('BM') && buf.length > 14) return 'BMP';
  if (has([0x49, 0x49, 0x2a, 0x00]) || has([0x4d, 0x4d, 0x00, 0x2a])) return 'TIFF';
  if (has([0x00, 0x00, 0x01, 0x00]) && buf.length > 6) return 'ICO';
  if (ascii('8BPS')) return 'PSD';
  if (has([0x76, 0x2f, 0x31, 0x01])) return 'OpenEXR';
  if (ascii('DDS ')) return 'DDS';
  if (ascii('qoif')) return 'QOI';
  if (ascii('ftyp', 4)) {
    const brand = buf.subarray(8, 12).toString('latin1').toLowerCase();
    if (['avif', 'avis', 'heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'jp2 ', 'jpx ', 'jpm ', 'mj2s', 'mj2 '].includes(brand)) {
      return `AVIF/HEIF/JP2 (${brand.trim()})`;
    }
  }
  if (buf.length > 2 && ascii('P') && '123456'.includes(String.fromCharCode(buf[1])) && [0x09, 0x0a, 0x0d, 0x20].includes(buf[2])) {
    return 'Netpbm';
  }
  if (buf.length >= 18 && ascii('TRUEVISION-XFILE', buf.length - 18)) return 'TGA';
  const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('utf8').trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'SVG';
  if (head.startsWith('/* xpm */')) return 'XPM';
  if (head.startsWith('#define ') && head.includes('_width')) return 'XBM';
  return null;
}

function stagedFiles() {
  const listed = spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (listed.status !== 0) {
    console.error('guard-media: could not list staged files.');
    process.exit(1);
  }
  return listed.stdout.toString('utf8').split('\0').filter(Boolean);
}

const blocked = [];
for (const file of stagedFiles()) {
  const name = file.replace(/\\/g, '/');
  if (BRAND_ICON.test(name)) continue;
  const base = name.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
  const reasons = [];
  if (IMAGE_EXTS.has(ext)) reasons.push(`extension .${ext}`);
  const blob = spawnSync('git', ['show', `:${name}`], { maxBuffer: 256 * 1024 * 1024 });
  if (blob.status === 0 && blob.stdout) {
    const kind = sniffImage(blob.stdout);
    if (kind) reasons.push(`content signature ${kind}`);
  }
  if (reasons.length > 0) blocked.push(`  ${name} (${reasons.join('; ')})`);
}

if (blocked.length > 0) {
  console.error('guard-media: commit blocked - image files must never be committed:');
  for (const line of blocked) console.error(line);
  console.error('Unstage them with: git rm --cached -- <file>');
  process.exit(1);
}
