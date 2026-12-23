import { parseTickLabel } from './ocr.ts';
import type { TickRead } from './ocr.ts';

/** A known value at a coordinate on the value axis. */
export interface TickPoint {
  pixel: number;
  value: number;
}

/** Residuals at the supplied ticks, expressed in the original value units. */
export interface Residual {
  rmse: number;
  maxAbsolute: number;
}

interface Model {
  /** The fit is centered here to avoid cancellation at large pixel offsets. */
  originPixel: number;
  originValue: number;
  slope: number;
  residual: Residual;
}

export interface Calibration extends Model {
  kind: 'linear' | 'log' | 'inconsistent' | 'unconfirmed';
  issue?: 'scale-type-unconfirmed' | 'tick-placement' | 'ambiguous-tick-format';
  manual?: {
    placementError: number;
    zero: { pixel: number; tolerance: number; marked: boolean } | null;
  };
  /** For a log fit, originValue and slope are in natural-log units. */
  linearResidual: Residual;
  logResidual?: Residual;
  tickCount: number;
  /** Present when the scale was estimated from OCR. */
  ocr?: { inliers: TickPoint[]; adjustments: OcrTickAdjustment[]; pixelTolerance?: number; baselineTolerance?: number; format?: 'dot-grouping' };
}

/** The original OCR read and how it was handled. */
export type OcrTickAdjustment = TickRead & (
  { status: 'rejected' } | { status: 'repaired'; repairedText: string; repairedValue: number }
);

export interface CalibrationOptions {
  /** Max tick displacement about the fit in pixels, default 1. */
  pixelTolerance?: number;
  /** Additional tolerance in the original value units, default 0. */
  valueTolerance?: number;
}

function fit(points: readonly TickPoint[], logarithmic: boolean): Model {
  const first = points[0];
  const midpoint = first.pixel + (points.at(-1)!.pixel - first.pixel) / 2;
  const values = points.map((point) => logarithmic ? Math.log(point.value) : point.value);
  const average = (items: readonly number[]) => items.reduce((sum, item) => sum + item / items.length, 0);
  const originPixel = midpoint + average(points.map((point) => point.pixel - midpoint));
  const originValue = average(values);
  let covariance = 0;
  let variance = 0;
  for (let index = 0; index < points.length; index++) {
    const x = points[index].pixel - originPixel;
    covariance += x * (values[index] - originValue);
    variance += x * x;
  }
  const slope = covariance / variance;
  const errors = points.map((point) => {
    const predicted = originValue + slope * (point.pixel - originPixel);
    return Math.abs((logarithmic ? Math.exp(predicted) : predicted) - point.value);
  });
  const maxAbsolute = errors.reduce((max, error) => Math.max(max, error), 0);
  const rmse = maxAbsolute === 0 ? 0 : maxAbsolute * Math.sqrt(average(errors.map((error) => (error / maxAbsolute) ** 2)));
  return { originPixel, originValue, slope, residual: { rmse, maxAbsolute } };
}

function fitsPoint(model: Model, { pixel, value }: TickPoint, logarithmic: boolean,
  pixelTolerance: number, valueTolerance = 0): boolean {
  const at = model.originValue + model.slope * (pixel - model.originPixel);
  const delta = Math.abs(model.slope) * pixelTolerance;
  const low = logarithmic ? Math.exp(at - delta) : at - delta;
  const high = logarithmic ? Math.exp(at + delta) : at + delta;
  const rounding = Number.EPSILON * Math.max(Number.MIN_VALUE, Math.abs(value), Math.abs(low), Math.abs(high)) * 16;
  return Number.isFinite(low) && Number.isFinite(high) &&
    value >= low - valueTolerance - rounding && value <= high + valueTolerance + rounding;
}

function plausible(model: Model, points: readonly TickPoint[], logarithmic: boolean,
  pixelTolerance: number, valueTolerance: number): boolean {
  return Number.isFinite(model.slope) && model.slope !== 0 &&
    points.every((point) => fitsPoint(model, point, logarithmic, pixelTolerance, valueTolerance));
}

/** Fit a linear scale first. With three or more ticks, test a positive logarithmic scale if needed. */
export function calibrate(ticks: readonly TickPoint[], options: CalibrationOptions = {}): Calibration {
  const { pixelTolerance = 1, valueTolerance = 0 } = options;
  if (!Number.isFinite(pixelTolerance) || pixelTolerance < 0 ||
      !Number.isFinite(valueTolerance) || valueTolerance < 0) {
    throw new RangeError('Calibration tolerances must be finite and nonnegative.');
  }
  if (ticks.length < 2 || ticks.some((point) => !Number.isFinite(point.pixel) || !Number.isFinite(point.value))) {
    throw new RangeError('Calibration requires at least two finite pixel/value pairs.');
  }
  const points = [...ticks].sort((a, b) => a.pixel - b.pixel);
  if (points.some((point, index) => index > 0 && point.pixel === points[index - 1].pixel)) {
    throw new RangeError('Each calibration tick must have a distinct pixel coordinate.');
  }
  const linear = fit(points, false);
  if (!Number.isFinite(linear.slope) || !Number.isFinite(linear.residual.rmse)) {
    throw new RangeError('The supplied pixel or value range is too large or small to calibrate.');
  }
  const meta = { linearResidual: linear.residual, tickCount: points.length };
  const differences = points.slice(1).map((point, index) => point.value - points[index].value);
  const monotonic = differences.every((difference) => difference > 0) || differences.every((difference) => difference < 0);
  if (monotonic && plausible(linear, points, false, pixelTolerance, valueTolerance)) {
    return { kind: 'linear', ...linear, ...meta };
  }
  if (points.length >= 3 && monotonic && points.every((point) => point.value > 0)) {
    const log = fit(points, true);
    if (Number.isFinite(log.residual.rmse)) {
      if (plausible(log, points, true, pixelTolerance, valueTolerance)) {
        return { kind: 'log', ...log, ...meta, logResidual: log.residual };
      }
      return { kind: 'inconsistent', ...linear, ...meta, logResidual: log.residual };
    }
  }
  return { kind: 'inconsistent', ...linear, ...meta };
}

const MANUAL_PLACEMENT_ERROR = 2;

// In pixel space each pair bounds the slope of pixel as a function of tick value.
// The intervals intersect exactly when a line can pass through all placement ranges.
function fitsPlacement(points: readonly TickPoint[], logarithmic: boolean): boolean {
  let low = 0;
  let high = Infinity;
  const direction = Math.sign(points.at(-1)!.value - points[0].value);
  const values = points.map(({ value }) => direction * (logarithmic ? Math.log(value) : value));
  for (const [index, first] of points.entries()) {
    for (let next = index + 1; next < points.length; next++) {
      const difference = values[next] - values[index];
      if (!(difference > 0)) return false;
      const distance = points[next].pixel - first.pixel;
      low = Math.max(low, (distance - 2 * MANUAL_PLACEMENT_ERROR) / difference);
      high = Math.min(high, (distance + 2 * MANUAL_PLACEMENT_ERROR) / difference);
      if (low - high > Number.EPSILON * Math.max(low, high) * 16) return false;
    }
  }
  return high > 0;
}

/** Calibrate human-marked image coordinates, allowing each tick a two-pixel placement error. */
export function calibrateManual(ticks: readonly TickPoint[]): Calibration {
  const fit = calibrate(ticks);
  const points = [...ticks].sort((a, b) => a.pixel - b.pixel);
  const first = points[0];
  const last = points.at(-1)!;
  const positive = points.every(({ value }) => value > 0);
  const span = last.pixel - first.pixel;
  const markedZero = points.find(({ value }) => value === 0);
  const weight = -first.value / (last.value - first.value);
  // Linear interpolation/extrapolation of zero gives a weighted sum of the two
  // endpoint positions. Their independent errors add with those same weights.
  const zero = markedZero
    ? { pixel: markedZero.pixel, tolerance: MANUAL_PLACEMENT_ERROR, marked: true }
    : Number.isFinite(weight) ? { pixel: first.pixel + span * weight,
      tolerance: MANUAL_PLACEMENT_ERROR * (Math.abs(1 - weight) + Math.abs(weight)), marked: false } : null;
  const manual = { placementError: MANUAL_PLACEMENT_ERROR, zero };
  if (fit.kind === 'inconsistent' && (fitsPlacement(points, false) || (positive && fitsPlacement(points, true))) ||
      fit.kind === 'log' && fitsPlacement(points, false) ||
      fit.kind !== 'inconsistent' && span <= 2 * MANUAL_PLACEMENT_ERROR) {
    return { ...fit, kind: 'unconfirmed', issue: 'tick-placement', manual };
  }
  if (fit.kind === 'linear' && points.length === 2 && positive) {
    return { ...fit, kind: 'unconfirmed', issue: 'scale-type-unconfirmed', manual };
  }
  return { ...fit, manual };
}

function ocrConsensus(points: TickPoint[], pixelTolerance: number): { calibration: Calibration; inliers: TickPoint[] } | undefined {
  const majority = Math.max(3, Math.ceil(points.length * 2 / 3));
  if (points.length <= majority) return undefined;
  // Limit the number of trial pairs. Score and refit with the full set of labels.
  const count = Math.min(points.length, 40);
  const anchors = Array.from({ length: count }, (_, index) => points[Math.round(index * (points.length - 1) / (count - 1))]);
  const candidates = new Map<string, { calibration: Calibration; inliers: TickPoint[] }>();
  let strongest = majority;
  for (const kind of ['linear', 'log'] as const) {
    const logarithmic = kind === 'log';
    const tested = new Set<string>();
    for (const [index, first] of anchors.entries()) {
      for (const second of anchors.slice(index + 1)) {
        if (first.value === second.value || (logarithmic && Math.min(first.value, second.value) <= 0)) continue;
        const seed = fit([first, second], logarithmic);
        if (!Number.isFinite(seed.slope) || seed.slope === 0) continue;
        // Both seed coordinates can be displaced. Final fits use the requested tolerance.
        for (const tolerance of [pixelTolerance, pixelTolerance * 2]) {
          const inliers = points.filter((point) => fitsPoint(seed, point, logarithmic, tolerance));
          if (inliers.length < Math.max(strongest, logarithmic ? 4 : 3)) continue;
          const key = inliers.map((tick) => tick.pixel).join(',');
          if (tested.has(key)) continue;
          tested.add(key);
          const calibration = calibrate(inliers, { pixelTolerance });
          if (calibration.kind !== kind) continue;
          if (inliers.length > strongest) {
            strongest = inliers.length;
            candidates.clear();
          }
          candidates.set(key, { calibration, inliers });
        }
      }
    }
  }
  return candidates.size === 1 ? candidates.values().next().value : undefined;
}

function droppedDecimal(read: TickRead, calibration: Calibration, pixelTolerance: number) {
  const match = /^([^\d.]*)(\d+)([^\d.]*)$/.exec(read.text);
  if (!match || read.value === null) return undefined;
  const [, prefix, digits, suffix] = match;
  const candidates = new Map<number, string>();
  for (let index = 0; index < digits.length; index++) {
    const text = prefix + digits.slice(0, index) + '.' + digits.slice(index) + suffix;
    const value = parseTickLabel(text);
    if (value !== null && value !== read.value &&
        fitsPoint(calibration, { pixel: read.pixel, value }, calibration.kind === 'log', pixelTolerance)) {
      candidates.set(value, text);
    }
  }
  if (candidates.size !== 1) return undefined;
  const [repairedValue, repairedText] = [...candidates][0];
  return { ...read, status: 'repaired' as const, repairedText, repairedValue };
}

const threeFractionDigits = /\.\d{3}(?!\d)/;

/** Test a dot as a grouping separator only in a complete, consistently formatted sequence. */
export function resolveTickFormat(reads: readonly TickRead[], pixelTolerance: number) {
  const dotted = reads.filter(({ text }) => text.includes('.'));
  if (!dotted.length || reads.some(({ text, value }) => value !== parseTickLabel(text))) return { reads };
  const grouped = /^([+−\-]?\s*[$€£¥]?\s*[+−\-]?\s*)([1-9]\d{0,2}(?:\.\d{3})+)(\s*[kKMBT%]?)$/;
  if (!dotted.every(({ text }) => grouped.test(text.trim()))) return { reads };
  const alternatives = reads.map((read) => ({
    ...read, value: parseTickLabel(read.text.trim().replace(grouped, (_, prefix, digits, suffix) =>
      prefix + digits.replaceAll('.', ',') + suffix)),
  }));
  const supportsScale = (candidate: readonly TickRead[]) => {
    const points = candidate.flatMap(({ pixel, value }) => value === null ? [] : [{ pixel, value }]);
    return points.length === candidate.length && points.length >= 2 &&
      calibrate(points, { pixelTolerance }).kind !== 'inconsistent';
  };
  if (!supportsScale(alternatives)) return { reads };
  // OCR can confuse the two marks in one sequence. Count that decimal reading
  // as a competing interpretation, without using it to repair a tick.
  const decimals = reads.map((read) => {
    const comma = /^[^,.]+,(\d{3})\s*[kKMBT%]?$/.test(read.text.trim());
    return comma ? { ...read, value: parseTickLabel(read.text.replace(',', '.')) } : read;
  });
  if (supportsScale(reads) || supportsScale(decimals)) return { reads, ambiguous: true as const };
  return { reads: alternatives, format: 'dot-grouping' as const };
}

/** Calibrate OCR reads and retain the unedited inliers and any changes for review. */
export function calibrateOcr(reads: readonly TickRead[], options: Pick<CalibrationOptions, 'pixelTolerance'> = {}): Calibration {
  const { pixelTolerance = 1 } = options;
  const interpretation = resolveTickFormat(reads, pixelTolerance);
  reads = interpretation.reads;
  const points = reads.flatMap(({ pixel, value }) => value === null ? [] : [{ pixel, value }]).sort((a, b) => a.pixel - b.pixel);
  const initial = calibrate(points, { pixelTolerance });
  const tolerance = { ...(pixelTolerance === 1 ? {} : { pixelTolerance }),
    ...(interpretation.format ? { format: interpretation.format } : {}) };
  if (interpretation.ambiguous) {
    return { ...initial, kind: 'unconfirmed', issue: 'ambiguous-tick-format', ocr: { inliers: [], adjustments: [], ...tolerance } };
  }
  const unreadable = reads.filter((read) => read.value === null);
  const rejected = (read: TickRead): OcrTickAdjustment => ({ ...read, status: 'rejected' });
  if (initial.kind !== 'inconsistent') {
    return { ...initial, ocr: { inliers: points, adjustments: unreadable.map(rejected), ...tolerance } };
  }
  const consensus = ocrConsensus(points, pixelTolerance);
  if (!consensus) return { ...initial, ocr: { inliers: [], adjustments: unreadable.map(rejected), ...tolerance } };

  let { calibration } = consensus;
  const { inliers } = consensus;
  const pixels = new Set(inliers.map((point) => point.pixel));
  const outliers = reads.filter((read) => read.value === null || !pixels.has(read.pixel));
  const couldBeGrouping = reads.some(({ text }) => threeFractionDigits.test(text));
  let adjustments = outliers.map((read) =>
    (couldBeGrouping ? undefined : droppedDecimal(read, calibration, pixelTolerance)) ?? rejected(read));
  const repairs = adjustments.flatMap((read) => read.status === 'repaired'
    ? [{ pixel: read.pixel, value: read.repairedValue }] : []);
  if (repairs.length) {
    const refit = calibrate([...inliers, ...repairs], { pixelTolerance });
    if (refit.kind === calibration.kind) calibration = refit;
    else adjustments = outliers.map(rejected);
  }
  return { ...calibration, ocr: { inliers, adjustments, ...tolerance } };
}

/** Convert a value-axis pixel to a value, or return null when no supported mapping exists. */
export function pixelToValue(calibration: Calibration, pixel: number): number | null {
  if ((calibration.kind === 'inconsistent' || calibration.kind === 'unconfirmed') || !Number.isFinite(pixel)) return null;
  const fitted = calibration.originValue + calibration.slope * (pixel - calibration.originPixel);
  const value = calibration.kind === 'log' ? Math.exp(fitted) : fitted;
  return Number.isFinite(value) ? value : null;
}
