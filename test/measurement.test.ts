import { describe, expect, it } from 'vitest';
import { calibrate, measure, redrawSpec, verdict } from '../src/core/index.ts';
import type { BarInput, LineInput } from '../src/core/index.ts';

function bars(tips: readonly number[], baselineValue = 0, unitsPerPixel = 2.5): BarInput {
  return {
    kind: 'bar',
    calibration: calibrate([{ pixel: 100, value: baselineValue }, { pixel: 0, value: baselineValue + 100 * unitsPerPixel }]),
    detection: {
      orientation: 'vertical',
      baseline: 100,
      bars: tips.map((tip, index) => ({
        tip, rect: { x: 5 + index * 22, y: Math.min(tip, 100), width: 15, height: Math.abs(100 - tip) },
        confidence: 1, colour: [20, 80, 180],
      })),
    },
  };
}

const lines = (baselineValue: number): LineInput => ({
  kind: 'line',
  calibration: calibrate([{ pixel: 100, value: baselineValue }, { pixel: 0, value: baselineValue + 20 }]),
  plot: { x: 0, y: 0, width: 200, height: 100 },
  points: [{ x: 16, y: 80, label: 'A' }, { x: 60, y: 58 }, { x: 96, y: 40, label: 'B' }],
});

describe('bar comparison', () => {
  it('finds a Lie Factor of one on an honest zero-based chart', () => {
    const input = bars([70, 46, 30]);
    const result = measure(input);
    expect(result.baselineValue).toBe(0);
    expect(result.pairs.map((pair) => pair.status === 'measured' && pair.lieFactor)).toEqual([1, 1]);
    expect(verdict(input, result)).toMatchObject({ status: 'no-problem-found', findings: [] });
  });

  it('allows one pixel of baseline offset at a fractional calibration scale', () => {
    const input = { ...bars([70, 46, 30]), baseline: 99 };
    input.calibration = calibrate([0, 6, 12, 18, 24].map((value, index) => ({ pixel: 100 - index * 25, value })));
    expect(verdict(input).findings).toEqual([]);
    expect(verdict({ ...input, baseline: 98 }).findings[0]?.code).toBe('truncated-axis');
  });

  it.each([-0.8, 0.7])('snaps a %s pixel baseline offset and uses the snapped origin for the comparison and redraw', (offset) => {
    const input = { ...bars([72, 41, 53], 0, 0.4), baseline: 100 + offset };
    const result = measure(input);
    expect(result.baselineValue).toBe(0);
    expect(result.baselineSnap?.originalValue).toBeCloseTo(-0.4 * offset, 12);
    expect(result.baselineSnap?.tolerance).toBeCloseTo(0.4, 12);
    const pair = result.pairs[0];
    expect(pair.status).toBe('measured');
    if (pair.status !== 'measured') return;
    expect(pair.lieFactor).toBeCloseTo(1, 12);
    expect(redrawSpec(input)).toMatchObject({ bars: result.values.map((value) => ({ value })) });
    expect(verdict(input, result)).toMatchObject({ status: 'no-problem-found', findings: [] });
  });

  it('preserves genuine zero crossings outside the pixel tolerance and with bars of both signs', () => {
    const crossingScale = measure({ ...bars([72, 41, 53], 0, 0.4), baseline: 102.4 });
    expect(crossingScale.baselineSnap).toBeUndefined();
    expect(crossingScale.baselineValue).toBeCloseTo(-0.96, 12);
    expect(crossingScale.pairs[0]).toMatchObject({ status: 'unavailable', code: 'crossing-zero' });
    const signedBars = measure({ ...bars([72, 114], 0, 0.4), baseline: 100.6 });
    expect(signedBars.pairs[0]).toMatchObject({ status: 'unavailable', code: 'crossing-zero' });
  });

  it('measures both default ordered comparisons and produces a redraw spec', () => {
    const input = { ...bars([70, 80, 40], 50), labels: ['East', 'North', 'South'] };
    const result = measure(input);
    expect(result.pairs[0]).toMatchObject({
      comparison: 'smallest-largest', indices: [1, 2], status: 'measured', values: [100, 200],
      lengths: [20, 60], drawnRatio: 2, dataRatio: 1, lieFactor: 2,
    });
    expect(result.pairs[1]).toMatchObject({ comparison: 'first-last', indices: [0, 2], status: 'measured' });
    expect(verdict(input, result).findings.map((finding) => finding.code)).toEqual(['truncated-axis']);
    expect(redrawSpec(input)).toMatchObject({ baseline: 0, scale: 'linear', valueDomain: [0, 200],
      bars: [{ label: 'East', value: 125 }, { label: 'North', value: 100 }, { label: 'South', value: 200 }] });
  });

  it('agrees with independent brute force over perturbations of both lengths', () => {
    const result = measure({ ...bars([80, 40], 50), pairs: [[0, 1]] }).pairs[0];
    if (result.status !== 'measured' || !result.uncertainty) throw new Error('Expected a finite interval.');
    const factors: number[] = [];
    for (let first = 19; first <= 21; first += 0.125) {
      for (let second = 59; second <= 61; second += 0.125) {
        const firstValue = 50 + first * 2.5;
        const secondValue = 50 + second * 2.5;
        const graphic = Math.abs(second / first - 1);
        const data = Math.abs(secondValue / firstValue - 1);
        factors.push(graphic / data);
      }
    }
    expect(result.uncertainty.min).toBeCloseTo(Math.min(...factors), 12);
    expect(result.uncertainty.max).toBeCloseTo(Math.max(...factors), 12);
  });

  it('returns the custom pair in the supplied order', () => {
    const result = measure({ ...bars([20, 80], 20), pairs: [[1, 0]] });
    expect(result.pairs[0]).toMatchObject({ comparison: 'custom', indices: [1, 0], values: [70, 220] });
  });

  it.each([
    { tips: [100, 18], base: 0, code: 'zero-reference' },
    { tips: [17, 80], base: -250, code: 'negative-baseline' },
    { tips: [20, 85], base: -80, code: 'crossing-zero' },
    { tips: [80, 120], base: 90, code: 'crossing-baseline' },
    { tips: [66, 66], base: 0, code: 'no-change' },
    { tips: [100, 30], base: 75, code: 'zero-length' },
  ])('refuses a comparison with $code', ({ tips, base, code }) => {
    const pair = measure(bars(tips, base)).pairs[0];
    expect(pair).toMatchObject({ status: 'unavailable', code, reason: expect.any(String) });
    expect(pair).not.toHaveProperty('lieFactor');
  });

  it('omits the interval if a perturbation can reach a zero denominator', () => {
    const result = measure(bars([99, 42])).pairs[0];
    expect(result).toMatchObject({ status: 'measured', lieFactor: 1, uncertainty: null, uncertaintyReason: expect.any(String) });
  });

  it('flags an inverted horizontal axis', () => {
    const input = bars([40, 70]);
    input.detection.orientation = 'horizontal';
    expect(verdict(input).findings.map((finding) => finding.code)).toEqual(['inverted-axis']);
  });

  it('flags uneven and logarithmic tick scales without assigning a Lie Factor', () => {
    const input = bars([35, 70]);
    for (const [values, code, finding] of [
      [[0, 30, 100], 'inconsistent-axis', 'uneven-ticks'],
      [[1, 10, 100], 'log-axis', 'log-axis'],
    ] as const) {
      input.calibration = calibrate(values.map((value, index) => ({ pixel: 100 - 50 * index, value })));
      expect(measure(input).pairs[0]).toMatchObject({ status: 'unavailable', code });
      expect(verdict(input).findings[0]?.code).toBe(finding);
    }
  });

  it('can redraw signed inferred values about a zero baseline', () => {
    expect(redrawSpec(bars([80, 50], -80))).toMatchObject({
      baseline: 0, valueDomain: [-30, 45], bars: [{ value: -30 }, { value: 45 }],
    });
  });
});

describe('marked line comparison', () => {
  it('reports slope exaggeration against a zero-based plot of equal size', () => {
    const input = lines(80);
    expect(measure(input)).toMatchObject({ status: 'measured', drawnSlope: 0.5, zeroBasedSlope: 0.1,
      slopeExaggeration: 5, note: expect.stringContaining('legitimate') });
    expect(verdict(input).findings).toEqual([]);
    expect(redrawSpec(input)).toMatchObject({ points: [{ x: 16, value: 84 }, { x: 60, value: 88.4 },
      { x: 96, value: 92 }], valueDomain: [0, 100], baseline: 0 });
  });

  it('returns a unit slope exaggeration when zero is already visible at the baseline', () => {
    expect(measure(lines(0))).toMatchObject({ status: 'measured', slopeExaggeration: 1 });
  });

  it('refuses an unchanging line, vertical comparison or axis crossing zero', () => {
    const input = lines(80);
    expect(measure({ ...input, points: [{ x: 1, y: 2 }, { x: 100, y: 2 }] })).toMatchObject({ code: 'no-change' });
    expect(measure({ ...input, points: [{ x: 1, y: 2 }, { x: 1, y: 80 }] })).toMatchObject({ code: 'invalid-geometry' });
    expect(measure(lines(-10))).toMatchObject({ code: 'crossing-zero' });
  });
});
