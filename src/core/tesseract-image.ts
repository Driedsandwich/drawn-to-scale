import { raster } from './image.ts';
import type { Image } from './types.ts';

function luminance(colour: number): number {
  return Math.round((colour >>> 16) * 0.2126 + ((colour >>> 8) & 255) * 0.7152 + (colour & 255) * 0.0722);
}

export function bitmap(image: Image, highContrast = false): string {
  const { colours, background } = raster(image);
  const invert = luminance(background) < 128;
  const scale = highContrast ? Math.min(4, Math.max(1, Math.ceil(34 / image.height))) : image.height < 28 ? 2 : 1;
  const padding = highContrast ? 10 : 6;
  const width = image.width * scale + padding * 2;
  const height = image.height * scale + padding * 2;
  const stride = Math.ceil(width * 3 / 4) * 4;
  const bytes = new Uint8Array(54 + stride * height).fill(255);
  bytes.fill(0, 0, 54);
  const header = new DataView(bytes.buffer);
  header.setUint16(0, 0x4d42, true);
  header.setUint32(2, bytes.length, true);
  header.setUint32(10, 54, true);
  header.setUint32(14, 40, true);
  header.setInt32(18, width, true);
  header.setInt32(22, height, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 24, true);
  for (let y = 0; y < height - padding * 2; y++) {
    const row = 54 + (height - y - padding - 1) * stride + padding * 3;
    for (let x = 0; x < width - padding * 2; x++) {
      const brightness = luminance(colours[Math.floor(y / scale) * image.width + Math.floor(x / scale)]);
      const sample = highContrast ? (Math.abs(luminance(background) - brightness) >= 76 ? 0 : 255) :
        (invert ? 255 - brightness : brightness);
      bytes.fill(sample, row + x * 3, row + x * 3 + 3);
    }
  }
  // Encode in three-byte-aligned chunks so no padding appears between chunks.
  let encoded = 'data:image/bmp;base64,';
  for (let start = 0; start < bytes.length; start += 12_288) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(start, start + 12_288)));
  }
  return encoded;
}

// The worker accepts per-job Tesseract variables alongside its typed image options.
export function numericOptions(kind: 'tick' | 'scale-note') {
  return {
    rotateAuto: false,
    tessedit_pageseg_mode: '13',
    tessedit_char_whitelist: kind === 'tick' ? '0123456789.,+−-$€£¥%kKMBT' : '0123456789.eE+-−x×^',
  };
}
