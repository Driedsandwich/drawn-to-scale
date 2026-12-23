import { calibrate, calibrateManual, measure, redrawSpec, verdict } from '../core/index.ts';
import type { BarDetection, BarInput, Calibration, Rect, TickPoint } from '../core/index.ts';
import { evidenceMessage } from '../core/measurement.ts';
import { errorMessages, unsupportedMessages } from './state.ts';
import type { Analysis, ChartDocument, Comparison, ErrorCode, Outcome, UnsupportedCode } from './state.ts';

export function unsupported(code: UnsupportedCode, reason?: string): Outcome {
  return { phase: 'unsupported', code, message: [reason, unsupportedMessages[code]].filter(Boolean).join(' ') };
}

export function failure(code: ErrorCode): Outcome {
  return { phase: 'error', code, message: errorMessages[code] };
}

export function compare(analysis: Analysis, requestedStart: number): Comparison {
  const { calibration, measurement, redraw } = analysis;
  const originalStart = measurement.baselineValue!;
  const axisStart = Math.max(0, Math.min(originalStart, requestedStart));
  const lengths = analysis.overlay.bars.map(({ tip }, index) => {
    const length = axisStart === originalStart ? Math.abs(tip - analysis.overlay.baseline)
      : (redraw.bars[index].value - axisStart) / Math.abs(calibration.slope);
    return Number.isFinite(length) ? length : null;
  });
  const pairs: Comparison['pairs'] = [];
  for (const pair of measurement.pairs) {
    if (pair.status !== 'measured') continue;
    const [first, second] = pair.indices;
    const a = lengths[first];
    const b = lengths[second];
    if (a === null || b === null) continue;
    const selected: [number, number] = [a, b];
    const lengthChange = Math.abs(selected[1] - selected[0]);
    const valueChange = Math.abs(pair.values[1] - pair.values[0]);
    const drawnRatio = axisStart === originalStart ? pair.drawnRatio : lengthChange / selected[0];
    const factor = drawnRatio / pair.dataRatio;
    if (Number.isFinite(factor)) pairs.push({
      comparison: pair.comparison, indices: pair.indices, lengths: selected, values: pair.values, lengthChange, valueChange,
      drawnRatio, dataRatio: pair.dataRatio, factor,
    });
  }
  return { axisStart, originalStart, lengths, pairs };
}

export function analyze(geometry: ChartDocument['geometry'], calibration: Calibration, ticks?: number[]): Outcome {
  if (!geometry.bars) return unsupported('bars');
  const input: BarInput = { kind: 'bar', detection: geometry.bars, calibration };
  const measurement = measure(input);
  const decision = verdict(input, measurement);
  const redraw = redrawSpec(input);
  const measured = measurement.pairs.some((pair) => pair.status === 'measured');
  if (!measured || redraw?.kind !== 'bar' || decision.status === 'undetermined') {
    const pair = measurement.pairs[0];
    if (decision.advisories?.length) return unsupported('comparison', decision.summary);
    if (calibration.kind !== 'linear') return unsupported('scale', decision.summary);
    return unsupported('comparison', pair?.status === 'unavailable' && !measured ? pair.reason : decision.summary);
  }
  const { orientation, baseline, bars } = geometry.bars;
  const overlay = {
    orientation, baseline, bars: bars.map(({ rect, tip, colour, confidence }) =>
      ({ rect, tip, colour: confidence === 0 ? null : colour })),
    ticks: ticks ?? geometry.axis?.ticks.map(({ pixel }) => pixel) ?? [],
    plot: geometry.axis?.plot ?? null,
  };
  const analysis = { overlay, calibration, measurement, verdict: decision, redraw };
  return {
    phase: decision.status === 'findings' ? 'result' : 'no-finding',
    message: decision.summary, analysis, comparison: compare(analysis, measurement.baselineValue!),
  };
}

function manualGeometry(chart: ChartDocument): BarDetection | null {
  const { orientation, baseline, bars } = chart.manual;
  const detected = chart.geometry.bars;
  const image = chart.image!;
  const vertical = orientation === 'vertical';
  const limit = vertical ? image.height : image.width;
  const crossLimit = vertical ? image.width : image.height;
  const origin = baseline ?? (detected?.orientation === orientation ? detected.baseline : null);
  if (origin === null || !inRange(origin, limit)) return null;

  if (!bars.length && detected?.orientation === orientation) {
    if (origin === detected.baseline) return detected;
    return {
      ...detected, baseline: origin,
      bars: detected.bars.map(({ rect, ...bar }) => {
        const low = Math.min(origin, bar.tip);
        const length = Math.abs(origin - bar.tip);
        return { ...bar, rect: vertical ? { ...rect, y: low, height: length } : { ...rect, x: low, width: length } };
      }),
    };
  }
  if (bars.length < 2) return null;

  const marked: BarDetection['bars'] = [];
  for (const { tip, start, end } of bars) {
    if (tip === null || start === null || end === null || !inRange(tip, limit) ||
        !inRange(start, crossLimit) || !inRange(end, crossLimit) || end <= start || tip === origin) return null;

    const low = Math.min(origin, tip);
    const length = Math.abs(origin - tip);
    const rect: Rect = vertical
      ? { x: start, y: low, width: end - start, height: length }
      : { x: low, y: start, width: length, height: end - start };
    // Marked bars use the measurement API's geometry shape. Colour and detector confidence are unknown.
    marked.push({ rect, tip, colour: [0, 0, 0], confidence: 0 });
  }
  const cross = (bar: BarDetection['bars'][number]) => vertical ? bar.rect.x : bar.rect.y;
  marked.sort((a, b) => cross(a) - cross(b));
  if (marked.some((bar, index) => index > 0 &&
      (cross(bar) < cross(marked[index - 1]) + (vertical ? marked[index - 1].rect.width : marked[index - 1].rect.height) ||
       Math.sign(bar.tip - origin) !== Math.sign(marked[0].tip - origin)))) return null;
  const issue = detected?.orientation === orientation && detected.issue === 'stacked-bars' ? detected.issue : undefined;
  return { orientation, baseline: origin, bars: marked, ...(issue ? { issue } : {}) };
}

function inRange(pixel: number, limit: number): boolean {
  return Number.isFinite(pixel) && pixel >= 0 && pixel <= limit;
}

export function recalculate(chart: ChartDocument): Outcome {
  if (!chart.image) return failure('decode');
  const { geometry, mode, manual, labels, scaleNote } = chart;
  const bars = mode === 'manual' ? manualGeometry(chart) : geometry.bars;
  const points: TickPoint[] = [];
  if (mode === 'manual') {
    for (const [index, tick] of manual.ticks.entries()) {
      if (index === 2 && (!tick || (tick.pixel === null && tick.value === null))) continue;
      if (!tick) return failure('calibration');
      const { pixel, value } = tick;
      const limit = manual.orientation === 'vertical' ? chart.image.height : chart.image.width;
      if (pixel === null || value === null || !inRange(pixel, limit) || !Number.isFinite(value)) return failure('calibration');
      points.push({ pixel, value });
    }
  } else {
    if (labels.some((label) => label.status === 'typed' && label.value === null)) return failure('calibration');
    if (scaleNote && scaleNote.multiplier === undefined && labels.some(({ status }) => status !== 'typed')) {
      return unsupported('labels', 'The axis multiplier or offset still needs to be verified.');
    }
    for (const { pixel, value, status } of labels) {
      if (value !== null && status !== 'rejected') points.push({ pixel, value });
    }
    if (points.length === 2 && points.every(({ value }) => value > 0)) {
      return unsupported('labels', evidenceMessage('scale-type-unconfirmed'));
    }
  }

  if (!bars) return mode === 'manual' ? failure('geometry') : unsupported('bars');
  if (points.length < 2 || points.every(({ value }) => value === points[0].value)) return failure('calibration');
  let calibration: Calibration;
  try {
    calibration = mode === 'manual' ? calibrateManual(points) : calibrate(points, { pixelTolerance: 2 });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return failure('calibration');
  }
  const axis = geometry.axis?.orientation === bars.orientation ? geometry.axis : null;
  return analyze({ bars, axis }, calibration, points.map(({ pixel }) => pixel));
}
