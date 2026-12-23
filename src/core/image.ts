import type { Colour, Image, Rect } from './types.ts';

/** Bounds scratch memory usage for image detection and decoding. */
export const MAX_IMAGE_PIXELS = 16_000_000;

export function validateImage(image: Image): void {
  const { width, height, data } = image;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || width * height > MAX_IMAGE_PIXELS ||
      !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) ||
      data.length !== width * height * 4) {
    throw new RangeError('Expected a valid RGBA image with at most 16 million pixels.');
  }
}

export function validateRect(rect: Rect, image: Image): void {
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 ||
      width < 1 || height < 1 || x + width > image.width || y + height > image.height) {
    throw new RangeError('Expected an integer pixel rectangle inside the image.');
  }
}

export function cropImage(image: Image, rect: Rect): Image {
  validateRect(rect, image);
  const { x, y, width, height } = rect;
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(start, start + width * 4), row * width * 4);
  }
  return { width, height, data };
}

export function colourDistance(first: number, second: number): number {
  return Math.max(
    Math.abs((first >>> 16) - (second >>> 16)),
    Math.abs(((first >>> 8) & 255) - ((second >>> 8) & 255)),
    Math.abs((first & 255) - (second & 255)),
  );
}

export function channels(colour: number): Colour {
  return [colour >>> 16, (colour >>> 8) & 255, colour & 255];
}

export function raster(image: Image): { colours: Uint32Array; background: number } {
  validateImage(image);
  const colours = new Uint32Array(image.width * image.height);
  const buckets = new Uint32Array(4096);
  const frame = new Uint32Array(buckets.length);
  const red = new Uint32Array(buckets.length);
  const green = new Uint32Array(buckets.length);
  const blue = new Uint32Array(buckets.length);
  const encode = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;
  for (let pixel = 0; pixel < colours.length; pixel++) {
    const offset = pixel * 4;
    const alpha = image.data[offset + 3] / 255;
    const r = Math.round(255 + alpha * (image.data[offset] - 255));
    const g = Math.round(255 + alpha * (image.data[offset + 1] - 255));
    const b = Math.round(255 + alpha * (image.data[offset + 2] - 255));
    colours[pixel] = encode(r, g, b);
    const x = pixel % image.width;
    const y = Math.floor(pixel / image.width);
    const bucket = ((r >>> 4) << 8) | ((g >>> 4) << 4) | (b >>> 4);
    if (x === 0 || y === 0 || x === image.width - 1 || y === image.height - 1) frame[bucket]++;
    buckets[bucket]++;
    red[bucket] += r;
    green[bucket] += g;
    blue[bucket] += b;
  }
  let mode = 0;
  let frameMode = 0;
  for (let index = 1; index < buckets.length; index++) {
    if (buckets[index] > buckets[mode]) mode = index;
    if (frame[index] > frame[frameMode]) frameMode = index;
  }
  // A large filled plot can outvote the page colour in the image interior.
  if (frame[frameMode] > (image.width + image.height - 2) * 1.2) mode = frameMode;
  const average = (totals: Uint32Array) => Math.round(totals[mode] / buckets[mode]);
  return { colours, background: encode(average(red), average(green), average(blue)) };
}

/** Median of a nonempty array of numbers. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
