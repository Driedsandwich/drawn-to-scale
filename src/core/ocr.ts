import { cropImage, validateImage } from './image.ts';
import type { Rect, Image } from './types.ts';
import type { TickPoint } from './calibration.ts';

/** Accept a cropped RGBA image of one tick label and return its raw text. */
export interface OcrProvider {
  recognize(label: Image): Promise<string>;
  /** Optional second recognition mode for small numeric labels and scale notes. */
  recognizeNumeric?(label: Image, kind: 'tick' | 'scale-note'): Promise<string>;
  close?(): Promise<void>;
}

export interface TickRegion {
  pixel: number;
  region: Rect;
}

export interface TickRead {
  pixel: number;
  text: string;
  value: number | null;
}

/** Parse a single English-style axis label. Percentages are fractions, so 95% maps to 0.95. */
export function parseTickLabel(text: string): number | null {
  const match = /^([+-]?)\s*([$€£¥]?)\s*([+-]?)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)\s*([kKMBT%]?)$/
    .exec(text.trim().replaceAll('−', '-'));
  if (!match) return null;
  const [, sign, currency, afterCurrency, digits, unit] = match;
  if ((sign && afterCurrency) || (currency && unit === '%')) return null;
  const units: Record<string, number> = { '': 1, k: 1e3, K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
  const amount = Number((sign || afterCurrency) + digits.replaceAll(',', ''));
  const value = unit === '%' ? amount / 100 : amount * units[unit];
  return Number.isFinite(value) ? value : null;
}

/** Read tick crops sequentially and preserve both raw OCR output and parsed calibration points. */
export async function readTickLabels(image: Image, ticks: readonly TickRegion[], provider: OcrProvider): Promise<{
  reads: TickRead[];
  points: TickPoint[];
}> {
  validateImage(image);
  const reads: TickRead[] = [];
  const points: TickPoint[] = [];
  for (const { pixel, region } of ticks) {
    if (!Number.isFinite(pixel)) throw new RangeError('Each tick must have a finite pixel coordinate.');
    const text = (await provider.recognize(cropImage(image, region))).trim();
    const value = parseTickLabel(text);
    reads.push({ pixel, text, value });
    if (value !== null) points.push({ pixel, value });
  }
  return { reads, points };
}
