import { calibrate, pixelToValue } from './calibration.ts';
import type { Calibration } from './calibration.ts';
import { barBaseline, barValue, evidenceIssues, measure, withinBaselineToleranceOfZero } from './measurement.ts';
import type { BarInput, EvidenceCode, LineInput, MeasureInput, Measurement } from './measurement.ts';

export type FindingCode = 'truncated-axis' | 'inverted-axis' | 'uneven-ticks' | 'log-axis';

export type AdvisoryCode = FindingCode | EvidenceCode;

export interface Verdict {
  findings: { code: FindingCode; message: string }[];
  /** Evidence that needs confirmation before issuing a finding or comparison. */
  advisories?: { code: AdvisoryCode; message: string }[];
  status: 'findings' | 'no-problem-found' | 'undetermined';
  summary: string;
}

function scaleFindings(input: MeasureInput, calibration: Calibration, baselineValue: number | null): Verdict['findings'] {
  const findings: Verdict['findings'] = [];
  if (calibration.kind === 'inconsistent') {
    findings.push({ code: 'uneven-ticks', message: 'The marked tick spacing and values disagree with a single linear or logarithmic scale.' });
  } else if (calibration.kind !== 'unconfirmed') {
    const horizontal = input.kind === 'bar' && input.detection.orientation === 'horizontal';
    if (horizontal ? calibration.slope < 0 : calibration.slope > 0) {
      findings.push({ code: 'inverted-axis', message: 'The values increase toward the left or bottom of the chart.' });
    }
    if (calibration.kind === 'log') {
      findings.push({ code: 'log-axis', message: 'The marked ticks fit a logarithmic scale.' });
    } else if (input.kind === 'bar' && baselineValue !== null && baselineValue > 0 &&
        !withinBaselineToleranceOfZero(calibration, baselineValue)) {
      findings.push({ code: 'truncated-axis', message: 'The bars start at a positive value, so their lengths do not encode the full values.' });
    }
  }
  return findings;
}

function corroboratedFindings(input: MeasureInput, points: NonNullable<Calibration['ocr']>['inliers']): Set<FindingCode> {
  const codes = new Set<FindingCode>();
  if (points.length < 3) return codes;
  const baseline = input.kind === 'bar' ? input.baseline ?? input.detection.baseline : null;
  const pixelTolerance = input.calibration.ocr?.pixelTolerance;
  // Every finding must survive removing any one unedited label. Repairs cannot corroborate a finding.
  for (const [index] of points.entries()) {
    const fit = calibrate(points.filter((_, other) => other !== index), { pixelTolerance });
    const calibration = { ...fit, ocr: input.calibration.ocr };
    const value = baseline === null ? null : pixelToValue(calibration, baseline);
    const confirmed = scaleFindings(input, calibration, value).map(({ code }) => code);
    if (index === 0) confirmed.forEach((code) => codes.add(code));
    else for (const code of codes) if (!confirmed.includes(code)) codes.delete(code);
    if (!codes.size) break;
  }
  return codes;
}

/** Interpret calibrated geometry. Image geometry alone never produces a claim about the data scale. */
export function verdict(input: MeasureInput, measurement: Measurement = measure(input)): Verdict {
  const issues = evidenceIssues(input);
  if (issues.length) {
    const advisories = issues.map(({ code, reason }) => ({ code, message: reason }));
    return { status: 'undetermined', findings: [], advisories, summary: advisories.map(({ message }) => message).join(' ') };
  }
  const { calibration } = input;
  const candidates = scaleFindings(input, calibration, measurement.baselineValue);
  const findings: Verdict['findings'] = [];
  const advisories: NonNullable<Verdict['advisories']> = [];
  const confirmed = calibration.ocr && candidates.length ? corroboratedFindings(input, calibration.ocr.inliers) : undefined;
  for (const candidate of candidates) {
    if (!confirmed || (candidate.code !== 'uneven-ticks' && confirmed.has(candidate.code))) findings.push(candidate);
    else advisories.push({
      code: candidate.code,
      message: candidate.code === 'uneven-ticks'
        ? 'Check the OCR labels and tick positions. They disagree with a single linear or logarithmic scale.'
        : `Check the OCR labels before relying on this possible finding. ${candidate.message}`,
    });
  }
  const messages = { findings, ...(advisories.length ? { advisories } : {}) };
  const slopeSummary = measurement.kind === 'line' && measurement.status === 'measured'
    ? `The slope factor is ${Number(measurement.slopeExaggeration.toPrecision(4))}× against a zero-based plot. ${measurement.note}`
    : undefined;
  if (findings.length) return { status: 'findings', ...messages,
    summary: [...findings.map((finding) => finding.message), ...(slopeSummary ? [slopeSummary] : [])].join(' ') };
  if (advisories.length) return { status: 'undetermined', ...messages, summary: advisories.map(({ message }) => message).join(' ') };
  const supported = measurement.kind === 'line' ? measurement.status === 'measured'
    : measurement.pairs.some((pair) => pair.status === 'measured');
  if (!supported) return { status: 'undetermined', findings, summary: 'There is not enough supported evidence to assess the comparison.' };
  const summary = slopeSummary ?? 'No problem found in the marked bar comparison and axis scale.';
  return { status: 'no-problem-found', findings, summary };
}

export interface BarRedrawSpec {
  kind: 'bar';
  orientation: BarInput['detection']['orientation'];
  scale: 'linear';
  baseline: 0;
  valueDomain: [min: number, max: number];
  bars: { label: string; value: number }[];
}

export interface LineRedrawSpec {
  kind: 'line';
  scale: 'linear';
  baseline: 0;
  valueDomain: [min: number, max: number];
  /** Retains original x pixel spacing. Only the marked points are represented. */
  points: { x: number; value: number; label?: string }[];
}

export type RedrawSpec = BarRedrawSpec | LineRedrawSpec;

function domain(values: readonly number[]): [number, number] {
  const min = values.reduce((limit, value) => Math.min(limit, value), 0);
  const max = values.reduce((limit, value) => Math.max(limit, value), 0);
  return [min, min === max ? 1 : max];
}

function redrawBars(input: BarInput): BarRedrawSpec | null {
  const bars: BarRedrawSpec['bars'] = [];
  const baseline = input.baseline ?? input.detection.baseline;
  const { baselineSnap } = barBaseline(input.calibration, baseline);
  for (const [index, bar] of input.detection.bars.entries()) {
    const value = barValue(input.calibration, bar.tip, baselineSnap ? baseline : undefined);
    if (value === null) return null;
    bars.push({ label: input.labels?.[index] ?? String(index + 1), value });
  }
  if (!bars.length) return null;
  return { kind: 'bar', scale: 'linear', baseline: 0, orientation: input.detection.orientation,
    valueDomain: domain(bars.map((bar) => bar.value)), bars };
}

function redrawLine(input: LineInput): LineRedrawSpec | null {
  const points: LineRedrawSpec['points'] = [];
  for (const point of input.points) {
    const value = pixelToValue(input.calibration, point.y);
    if (value === null || !Number.isFinite(point.x)) return null;
    points.push({ x: point.x, value, ...(point.label === undefined ? {} : { label: point.label }) });
  }
  if (points.length < 2) return null;
  const edgeValues = [pixelToValue(input.calibration, input.plot.y),
    pixelToValue(input.calibration, input.plot.y + input.plot.height)];
  return { kind: 'line', scale: 'linear', baseline: 0,
    valueDomain: domain([...points.map((point) => point.value), ...edgeValues.filter((value) => value !== null)]),
    points };
}

/** Recover estimated data on a linear scale that includes zero. Returns null if the data are not recoverable. */
export function redrawSpec(input: MeasureInput): RedrawSpec | null {
  if (evidenceIssues(input).length) return null;
  return input.kind === 'bar' ? redrawBars(input) : redrawLine(input);
}
