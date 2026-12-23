import { describe, expect, it } from 'vitest';
import { factorEquation, factorLabel } from '../src/app/format.ts';
import { contrastingColour, plotLayout, redrawColour } from '../src/app/plot.ts';
import type { Overlay } from '../src/app/state.ts';

describe('comparison labels', () => {
  it('adds percentage precision when three significant digits would change the quotient', () => {
    const drawn = 0.1449;
    const data = 0.1;
    expect(factorEquation(drawn, data, drawn / data)).toBe('14.49% ÷ 10% = 1.4');
  });

  it('prints a decimal for whole factors and rounds decimal ties up', () => {
    expect(factorLabel(1)).toBe('1.0');
    expect(factorEquation(0.145, 0.1, 1.45)).toBe('14.5% ÷ 10% = 1.5');
  });

  it('rounds outward when the nearest percentages lie on the wrong side of a tie', () => {
    const drawn = .18243243243243243;
    const data = .7297297297297297;
    expect(factorEquation(drawn, data, drawn / data)).toBe('18.2433% ÷ 72.9729% = 0.3');
  });
});

describe('comparison geometry', () => {
  const image = { width: 640, height: 480, source: '' };
  const overlay: Overlay = {
    orientation: 'horizontal', baseline: 83, ticks: [],
    plot: { x: 82, y: 53, width: 500, height: 339 },
    bars: [
      { rect: { x: 83, y: 65, width: 100, height: 40 }, tip: 183, colour: null },
      { rect: { x: 83, y: 128, width: 200, height: 28 }, tip: 283, colour: null },
      { rect: { x: 83, y: 300, width: 300, height: 60 }, tip: 383, colour: null },
    ],
  };

  it('aligns the redraw to the bar baseline a pixel from the detected rail', () => {
    const { source, bounds, bars } = plotLayout(overlay, image);
    expect(source).not.toBeNull();
    expect(bounds.x).toBeCloseTo(source!.inset + overlay.baseline * source!.scale);
    expect(bars[2].y - bars[1].y).toBeCloseTo((300 - 128) * source!.scale);
    expect(bars[1].height).toBeCloseTo(28 * source!.scale);
  });

  it('preserves spacing and relative widths when the plot cannot be aligned', () => {
    const { source, bars } = plotLayout({ ...overlay, plot: null }, image);
    expect(source).toBeNull();
    expect((bars[1].y - bars[0].y) / (bars[2].y - bars[1].y)).toBeCloseTo((128 - 65) / (300 - 128));
    expect(bars[0].height / bars[2].height).toBeCloseTo(40 / 60);
  });

  it('keeps the original fill only at or above 3:1 on white', () => {
    expect(contrastingColour([148, 148, 148])).toEqual([148, 148, 148]);
    expect(contrastingColour([149, 149, 149])).toBeNull();
    expect(redrawColour([221, 132, 82])).toEqual([221, 132, 82]);
    expect(redrawColour([250, 250, 250])).toBeNull();
  });
});
