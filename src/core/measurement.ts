import { pixelToValue } from './calibration.ts';
import type { Calibration } from './calibration.ts';
import type { BarDetection, Rect } from './types.ts';

export interface BarInput {
  kind: 'bar';
  detection: BarDetection;
  calibration: Calibration;
  /** Override the inferred pixel baseline when a visible axis is known. */
  baseline?: number;
  /** Optional ordered pairs of zero-based indices in reading order. */
  pairs?: readonly (readonly [first: number, second: number])[];
  labels?: readonly string[];
}

export interface LinePoint {
  x: number;
  y: number;
  /** Optional display label for the point. Pixel x positions preserve its relative spacing. */
  label?: string;
}

export interface LineInput {
  kind: 'line';
  calibration: Calibration;
  /** Two or more marked points. Measurements compare the first and last in the supplied order. */
  points: readonly LinePoint[];
  /** The full original plot extent. The value axis is vertical. */
  plot: Rect;
}

export type MeasureInput = BarInput | LineInput;

export type EvidenceCode = 'scale-type-unconfirmed' | 'tick-placement' | 'ambiguous-tick-format' |
  'baseline-uncertain' | 'label-count-mismatch' | 'possible-missing-bars' | 'stacked-bars';

export type RefusalCode = EvidenceCode
  | 'inconsistent-axis' | 'log-axis'
  | 'negative-baseline' | 'negative-data' | 'crossing-zero' | 'crossing-baseline'
  | 'zero-reference' | 'zero-length' | 'no-change' | 'invalid-geometry';

export interface Refusal {
  status: 'unavailable';
  code: RefusalCode;
  reason: string;
}

export interface PairMetrics {
  status: 'measured';
  values: [first: number, second: number];
  lengths: [first: number, second: number];
  /** abs(second drawn length - first drawn length) / first drawn length. */
  drawnRatio: number;
  /** abs(second value - first value) / first value. */
  dataRatio: number;
  lieFactor: number;
  /** Exact range over independent ±1 px length perturbations at a fixed calibration and baseline. */
  uncertainty: { min: number; max: number } | null;
  uncertaintyReason?: string;
}

export type PairMeasurement = {
  comparison: 'smallest-largest' | 'first-last' | 'custom';
  indices: [first: number, second: number];
} & (PairMetrics | Refusal);

export interface BarMeasurement {
  kind: 'bar';
  baselineValue: number | null;
  /** Present when a nonzero fit estimate was snapped to zero within pixel error. */
  baselineSnap?: { originalValue: number; tolerance: number };
  values: (number | null)[];
  pairs: PairMeasurement[];
  issue?: Refusal;
}

export interface LineMetrics {
  status: 'measured';
  /** Signed screen slopes, with an upward rise considered positive. */
  drawnSlope: number;
  zeroBasedSlope: number;
  /** Absolute slope ratio at the original horizontal scale and plot height. */
  slopeExaggeration: number;
}

export type LineMeasurement = {
  kind: 'line';
  baselineValue: number | null;
  values: (number | null)[];
  note: string;
} & (LineMetrics | Refusal);

export type Measurement = BarMeasurement | LineMeasurement;

const refusals: Record<RefusalCode, string> = {
  'scale-type-unconfirmed': 'Two positive tick values could describe a linear or logarithmic scale. Mark a third tick to confirm the scale.',
  'tick-placement': 'Check the tick entries. A small placement error could account for the apparent disagreement.',
  'ambiguous-tick-format': 'The dots in the axis labels could be decimal points or thousands grouping. Confirm the tick values.',
  'baseline-uncertain': 'The 2-pixel placement error of each marked tick puts zero within reach of the drawn axis start. Check the tick positions or mark a visible zero.',
  'label-count-mismatch': 'The label count differs from the detected bar count. Bars may be missing. Check the bars and labels.',
  'possible-missing-bars': 'Bars may be missing from the detected group. Check or mark all bar tips before comparing.',
  'stacked-bars': 'Stacked bars are not supported.',
  'inconsistent-axis': 'The supplied tick values do not agree with a linear or logarithmic axis.',
  'log-axis': 'A logarithmic axis cannot be compared with a zero baseline using this calculation.',
  'negative-baseline': 'The drawn baseline represents a negative value.',
  'negative-data': 'The marked data include negative values.',
  'crossing-zero': 'The drawn chart crosses zero on the value axis.',
  'crossing-baseline': 'The bars extend to both sides of the drawn baseline.',
  'zero-reference': 'The first value is zero, so the relative change in the data is undefined.',
  'zero-length': 'A selected bar has zero drawn length.',
  'no-change': 'The two measurements show no change, so the comparison ratio is undefined.',
  'invalid-geometry': 'The marked pixels do not define a supported comparison.',
};

const LINE_NOTE = 'The slope factor depends on the axis range regardless of which marked points were chosen. A non-zero baseline is often legitimate for a line chart.';

export function evidenceMessage(code: RefusalCode): string {
  return refusals[code];
}

function refuse(code: RefusalCode): Refusal {
  return { status: 'unavailable', code, reason: evidenceMessage(code) };
}

function unsupported(calibration: Calibration): Refusal | undefined {
  if (calibration.issue) return refuse(calibration.issue);
  if (calibration.kind === 'log') return refuse('log-axis');
  if (calibration.kind === 'inconsistent') return refuse('inconsistent-axis');
}

export function evidenceIssues(input: MeasureInput): { code: EvidenceCode; reason: string }[] {
  const issues: EvidenceCode[] = [];
  const { calibration } = input;
  if (calibration.issue) issues.push(calibration.issue);
  if (input.kind === 'bar') {
    const { detection, labels } = input;
    if (detection.issue) issues.push(detection.issue);
    if (labels && labels.length !== detection.bars.length) issues.push('label-count-mismatch');
    const zero = calibration.manual?.zero;
    const baseline = input.baseline ?? detection.baseline;
    if (zero && (calibration.kind === 'linear' || calibration.issue === 'scale-type-unconfirmed') &&
        !(zero.marked && zero.pixel === baseline) && Math.abs(zero.pixel - baseline) <= zero.tolerance) {
      issues.unshift('baseline-uncertain');
    }
  }
  return issues.map((code) => ({ code, reason: evidenceMessage(code) }));
}

function linearValue(calibration: Calibration, pixel: number): number | null {
  const value = pixelToValue(calibration, pixel);
  if (value === null || calibration.kind !== 'linear') return value;
  const rounding = Number.EPSILON * Math.max(Number.MIN_VALUE, Math.abs(calibration.originValue),
    Math.abs(calibration.slope * (pixel - calibration.originPixel))) * 16;
  return Math.abs(value) <= rounding ? 0 : value;
}

export function withinBaselineToleranceOfZero(calibration: Calibration, value: number): boolean {
  const tolerance = Math.abs(calibration.slope) * (calibration.ocr?.baselineTolerance ?? 1);
  const rounding = Number.EPSILON * Math.max(Math.abs(calibration.originValue), Math.abs(value), tolerance) * 16;
  return Math.abs(value) - tolerance <= rounding;
}

export function barBaseline(calibration: Calibration, pixel: number): Pick<BarMeasurement, 'baselineValue' | 'baselineSnap'> {
  const baselineValue = linearValue(calibration, pixel);
  if (calibration.kind !== 'linear' || baselineValue === null || baselineValue === 0 ||
      !withinBaselineToleranceOfZero(calibration, baselineValue)) return { baselineValue };
  return { baselineValue: 0, baselineSnap: {
    originalValue: baselineValue, tolerance: Math.abs(calibration.slope) * (calibration.ocr?.baselineTolerance ?? 1),
  } };
}

export function barValue(calibration: Calibration, tip: number, snappedBaseline?: number): number | null {
  if (snappedBaseline === undefined) return linearValue(calibration, tip);
  const value = calibration.slope * (tip - snappedBaseline);
  return Number.isFinite(value) ? value || 0 : null;
}

function boundary(baseline: number, values: readonly number[]): Refusal | undefined {
  const extent = [baseline, ...values];
  if (extent.some((value) => value < 0) && extent.some((value) => value > 0)) return refuse('crossing-zero');
  if (baseline < 0) return refuse('negative-baseline');
  if (values.some((value) => value < 0)) return refuse('negative-data');
}

function pairMetrics(calibration: Calibration, baseline: number, baselineValue: number,
  tips: [number, number], values: [number, number]): PairMetrics | Refusal {
  const [firstValue, secondValue] = values;
  const lengths: [number, number] = [Math.abs(tips[0] - baseline), Math.abs(tips[1] - baseline)];
  const [first, second] = lengths;
  if (firstValue === 0) return refuse('zero-reference');
  if (first === 0 || second === 0) return refuse('zero-length');
  if (first === second || firstValue === secondValue) return refuse('no-change');
  const drawnRatio = Math.abs(second - first) / first;
  const dataRatio = Math.abs(secondValue - firstValue) / firstValue;
  const lieFactor = drawnRatio / dataRatio;
  if (![drawnRatio, dataRatio, lieFactor].every(Number.isFinite)) return refuse('invalid-geometry');

  const absoluteSlope = Math.abs(calibration.slope);
  const signedSlope = Math.sign(tips[0] - baseline) * calibration.slope;
  const factorAt = (length: number) => (baselineValue + signedSlope * length) / (absoluteSlope * length);
  const endpoints = [factorAt(first - 1), factorAt(first + 1)];
  if (first <= 1 || second <= 1 || Math.min(firstValue, secondValue) <= absoluteSlope ||
      !endpoints.every(Number.isFinite)) {
    return { status: 'measured', values, lengths, drawnRatio, dataRatio, lieFactor, uncertainty: null,
      uncertaintyReason: 'A ±1 pixel perturbation can reach a zero length, an undefined value, or a nonpositive value.' };
  }
  // On one side of a shared linear origin the change cancels from the ratio.
  // Over the valid unequal perturbations its extrema occur at the bounds for the first length.
  return { status: 'measured', values, lengths, drawnRatio, dataRatio, lieFactor,
    uncertainty: { min: Math.min(...endpoints, lieFactor), max: Math.max(...endpoints, lieFactor) } };
}

function measureBars(input: BarInput): BarMeasurement {
  const { calibration, detection } = input;
  const baseline = input.baseline ?? detection.baseline;
  const evidence = evidenceIssues(input)[0];
  const baselineResult = evidence ? { baselineValue: null } : barBaseline(calibration, baseline);
  const { baselineValue, baselineSnap } = baselineResult;
  const values = detection.bars.map((bar) => evidence ? null : barValue(calibration, bar.tip, baselineSnap ? baseline : undefined));
  let issue = evidence ? refuse(evidence.code) : unsupported(calibration);
  if (!issue) {
    if (baselineValue === null || values.some((value) => value === null)) {
      issue = refuse('invalid-geometry');
    } else {
      issue = boundary(baselineValue, values as number[]);
      if (!issue && detection.bars.some((bar) => bar.tip < baseline) &&
          detection.bars.some((bar) => bar.tip > baseline)) issue = refuse('crossing-baseline');
    }
  }

  const pairs: PairMeasurement[] = [];
  function add(comparison: PairMeasurement['comparison'], indices: [number, number]): void {
    const [first, second] = indices;
    const left = detection.bars[first];
    const right = detection.bars[second];
    const result = issue ?? (!Number.isSafeInteger(first) || !Number.isSafeInteger(second) || first === second || !left || !right
      ? refuse('invalid-geometry')
      : pairMetrics(calibration, baseline, baselineValue!, [left.tip, right.tip], [values[first]!, values[second]!]));
    pairs.push({ comparison, indices, ...result });
  }

  if (input.pairs) {
    for (const [first, second] of input.pairs) add('custom', [first, second]);
  } else if (detection.bars.length >= 2) {
    const order = values.map((value, index) => ({ value, index }));
    order.sort((a, b) => (a.value ?? 0) - (b.value ?? 0));
    add('smallest-largest', [order[0].index, order.at(-1)!.index]);
    add('first-last', [0, detection.bars.length - 1]);
  }
  return { kind: 'bar', ...baselineResult, values, pairs, ...(evidence && issue ? { issue } : {}) };
}

function measureLine(input: LineInput): LineMeasurement {
  const { calibration, plot, points } = input;
  const bottom = plot.y + plot.height;
  const baselineValue = linearValue(calibration, bottom);
  const topValue = linearValue(calibration, plot.y);
  const values = points.map((point) => linearValue(calibration, point.y));
  const meta = { kind: 'line' as const, baselineValue, values, note: LINE_NOTE };
  const scaleIssue = unsupported(calibration);
  if (scaleIssue) return { ...meta, ...scaleIssue };
  if (points.length < 2 || ![plot.x, plot.y, plot.width, plot.height].every(Number.isFinite) ||
      plot.width <= 0 || plot.height <= 0 || baselineValue === null || topValue === null ||
      values.some((value) => value === null) ||
      points.some(({ x, y }) => !Number.isFinite(x) || x < plot.x || x > plot.x + plot.width || y < plot.y || y > bottom)) {
    return { ...meta, ...refuse('invalid-geometry') };
  }
  const low = Math.min(topValue, baselineValue);
  const high = Math.max(topValue, baselineValue);
  const issue = boundary(low, [high, ...values as number[]]);
  if (issue) return { ...meta, ...issue };
  const first = points[0];
  const last = points.at(-1)!;
  const run = last.x - first.x;
  if (run === 0 || high <= 0) return { ...meta, ...refuse('invalid-geometry') };
  if (last.y === first.y) return { ...meta, ...refuse('no-change') };
  const drawnSlope = (first.y - last.y) / run;
  const zeroBasedSlope = ((values.at(-1)! - values[0]!) / high) * plot.height / run;
  const slopeExaggeration = Math.abs(drawnSlope / zeroBasedSlope);
  if (![drawnSlope, zeroBasedSlope, slopeExaggeration].every(Number.isFinite)) {
    return { ...meta, ...refuse('invalid-geometry') };
  }
  return { ...meta, status: 'measured', drawnSlope, zeroBasedSlope, slopeExaggeration };
}

export function measure(input: BarInput): BarMeasurement;
export function measure(input: LineInput): LineMeasurement;
export function measure(input: MeasureInput): Measurement;
/** Measure marked line points or detected bars against a supplied tick calibration. */
export function measure(input: MeasureInput): Measurement {
  return input.kind === 'bar' ? measureBars(input) : measureLine(input);
}
