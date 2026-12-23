import { describe, expect, it } from 'vitest';
import { calibrate, parseTickLabel, pixelToValue } from '../src/core/index.ts';

describe('tick labels', () => {
  it.each([
    ['95%', 0.95], ['$1.2M', 1_200_000], ['1,000', 1000], ['−3', -3], ['1.5k', 1500],
    ['−£2.5B', -2_500_000_000], ['€-4.7', -4.7], ['+0.25', 0.25], ['.3 T', 300_000_000_000],
  ])('parses %s', (label, expected) => {
    expect(parseTickLabel(label)).toBeCloseTo(expected);
  });

  it.each(['', '1,00', '1 000', '50/100', 'about 95%', '$25%', '−$−3', '0.9\n1.2', '7m'])(
    'rejects %j', (label) => expect(parseTickLabel(label)).toBeNull(),
  );
});

describe('calibration', () => {
  it('fits two manual ticks in either order without OCR', () => {
    const calibration = calibrate([{ pixel: 100, value: 0 }, { pixel: 20, value: 100 }]);
    expect(calibration.kind).toBe('linear');
    expect(calibration.slope).toBe(-1.25);
    expect(calibration.residual.rmse).toBe(0);
    expect(pixelToValue(calibration, 60)).toBe(50);
    expect(pixelToValue(calibration, 108)).toBe(-10);
  });

  it('accepts subpixel jitter in a multi-tick linear fit', () => {
    const calibration = calibrate([{ pixel: 10, value: 0 }, { pixel: 61, value: 10 }, { pixel: 110, value: 20 }]);
    expect(calibration.kind).toBe('linear');
    expect(calibration.residual.maxAbsolute).toBeLessThan(0.2);
  });

  it('reports a logarithmic scale and residual on the original value scale', () => {
    const calibration = calibrate([100, 10, 1].map((value, index) => ({ pixel: 25 + index * 50, value })));
    expect(calibration.kind).toBe('log');
    expect(calibration.residual.maxAbsolute).toBeLessThan(1e-10);
    expect(calibration.linearResidual.maxAbsolute).toBeGreaterThan(10);
    expect(pixelToValue(calibration, 50)).toBeCloseTo(Math.sqrt(1000));
  });

  it.each([[0, 10, 18, 49], [10, 13, 10, 15], [5, 5, 5, 5]])('reports inconsistent ticks %j', (...values) => {
    const calibration = calibrate(values.map((value, index) => ({ pixel: 50 * index, value })));
    expect(calibration.kind).toBe('inconsistent');
    expect(pixelToValue(calibration, 10)).toBeNull();
  });

  it('rejects duplicate positions and invalid tolerances', () => {
    expect(() => calibrate([{ pixel: 2, value: 4 }, { pixel: 2, value: 5 }])).toThrow('distinct');
    expect(() => calibrate([{ pixel: 1, value: 4 }, { pixel: 2, value: 5 }], { pixelTolerance: -1 }))
      .toThrow('tolerances');
  });
});
