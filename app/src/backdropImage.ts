// Reads a local image file for the custom studio backdrop. The file is decoded
// before it is accepted, so corrupt images never reach storage, and large
// images are scaled down and re-encoded as JPEG. Nothing is uploaded.

import { isBackdropImageDataUrl, isBackdropImageFile } from './backdrop.ts';

export interface BackdropImageIo {
  readAsDataUrl: (file: Blob) => Promise<string>;
  decode: (dataUrl: string) => Promise<unknown>;
  shrink: (dataUrl: string) => Promise<string>;
}

const SHRINK_MAX_WIDTH = 1920;
const SHRINK_QUALITY = 0.82;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode that image.'));
    image.src = src;
  });
}

export function browserBackdropImageIo(): BackdropImageIo {
  return {
    readAsDataUrl: (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.readAsDataURL(file);
    }),
    decode: (dataUrl) => loadImageElement(dataUrl),
    shrink: async (dataUrl) => {
      const image = await loadImageElement(dataUrl);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Could not decode that image.');
      const scale = Math.min(1, SHRINK_MAX_WIDTH / image.naturalWidth);
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not resize that image.');
      context.drawImage(image, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', SHRINK_QUALITY);
    },
  };
}

export async function prepareBackdropImage(
  file: Blob,
  io: BackdropImageIo = browserBackdropImageIo(),
): Promise<string> {
  if (!isBackdropImageFile(file.type)) throw new Error('Use a PNG, JPEG, WebP or GIF image.');
  const raw = await io.readAsDataUrl(file);
  try {
    await io.decode(raw);
  } catch {
    throw new Error('That file is not a readable image.');
  }
  if (isBackdropImageDataUrl(raw)) return raw;
  let shrunk = '';
  try {
    shrunk = await io.shrink(raw);
  } catch {
    shrunk = '';
  }
  if (isBackdropImageDataUrl(shrunk)) return shrunk;
  throw new Error('That image is too large for browser storage. Use an image under about 1.5 MB.');
}
