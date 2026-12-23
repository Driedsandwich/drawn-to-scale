import { MAX_IMAGE_PIXELS } from '../core/image.ts';
import type { Image } from '../core/index.ts';
import type { ImageSource } from './protocol.ts';
import type { ImageInfo } from './state.ts';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

export function dataBytes(uri: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (character) => character.charCodeAt(0));
}

function imageFormat(header: Uint8Array): string | null {
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg';
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  return png.every((byte, index) => byte === header[index]) ? 'image/png' : null;
}

async function dataUrl(blob: Blob): Promise<string> {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No image data'));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function decode(source: ImageSource): Promise<
  { issue: 'format' | 'size' } | { image: Image; info: ImageInfo }
> {
  const file = 'file' in source ? source.file : new Blob([dataBytes(source.image)]);
  if (file.size > MAX_FILE_BYTES) return { issue: 'size' };
  const header = await file.slice(0, 24).arrayBuffer();
  const type = imageFormat(new Uint8Array(header));
  if (!type) return { issue: 'format' };
  if (type === 'image/png' && header.byteLength >= 24) {
    const dimensions = new DataView(header);
    if (dimensions.getUint32(16) * dimensions.getUint32(20) > MAX_IMAGE_PIXELS) return { issue: 'size' };
  }
  const blob = file.slice(0, file.size, type);
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    if (width * height > MAX_IMAGE_PIXELS) return { issue: 'size' };
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas could not be opened');
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { image: { width, height, data },
      info: { width, height, source: 'image' in source ? source.image : await dataUrl(blob) } };
  } finally {
    bitmap.close();
  }
}
