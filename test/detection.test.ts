import { describe, expect, it } from 'vitest';
import { calibrate, detectAxis, detectBars, detectGeometry, measure, verdict } from '../src/core/index.ts';
import { assessChart } from '../scripts/benchmark.ts';
import { canvas, DEVELOPMENT, drawText, fill, line, renderChart, renderLineSample } from '../scripts/synthetic.ts';

describe('image geometry', () => {
  it('estimates two exact rectangles, their tips, baseline and interior colours', () => {
    const image = canvas(215, 160, [248, 249, 251]);
    fill(image, { x: 51, y: 55, width: 25, height: 70 }, [36, 95, 157]);
    fill(image, { x: 118, y: 24, width: 25, height: 101 }, [38, 125, 58]);
    line(image, 23, 125, 178, 125, [42, 42, 42]);
    const bars = detectBars(image);
    expect(bars).toMatchObject({ orientation: 'vertical', baseline: 125, bars: [
      { rect: { x: 51, y: 55, width: 25, height: 70 }, colour: [36, 95, 157], tip: 55, confidence: 1 },
      { rect: { x: 118, y: 24, width: 25, height: 101 }, colour: [38, 125, 58], tip: 24, confidence: 1 },
    ] });
  });

  it.each(['vertical', 'horizontal'] as const)('detects a %s axis, grid and tick marks', (orientation) => {
    const chart = renderChart(254_053, { orientation, dark: true, count: 4, grid: 'behind', noise: 'none' });
    const axis = detectAxis(chart.image);
    expect(axis).toMatchObject({ orientation, baseline: chart.truth.baseline, baselineSource: 'line', plotSource: 'lines',
      plot: chart.truth.plot });
    expect(axis?.ticks.map((tick) => tick.pixel)).toEqual(chart.truth.ticks.map((tick) => tick.pixel).sort((a, b) => a - b));
    expect(axis?.ticks.some((tick) => tick.source === 'both' && tick.labelRegion)).toBe(true);
    const grid = orientation === 'vertical' ? axis?.gridlines.horizontal : axis?.gridlines.vertical;
    expect(grid).toEqual([...chart.truth.gridlines].sort((a, b) => a - b));
  });

  it('returns neither bars nor an axis for an empty transparent image', () => {
    expect(detectGeometry({ width: 131, height: 92, data: new Uint8ClampedArray(131 * 92 * 4) }))
      .toEqual({ bars: null, axis: null });
  });

  it('returns no bars for a grid and text alone', () => {
    const image = canvas(300, 205, [248, 249, 250]);
    for (let row = 35; row <= 155; row += 30) line(image, 45, row, 260, row, [176, 178, 181]);
    line(image, 45, 35, 45, 155, [42, 45, 48]);
    line(image, 45, 155, 260, 155, [42, 45, 48]);
    drawText(image, 80, 14, 'SERIES', [25, 27, 30]);
    expect(detectBars(image)).toBeNull();
    expect(detectAxis(image)?.plotSource).toBe('lines');
  });

  it('returns no bars for a marked line sample', () => {
    const { image, plot } = renderLineSample();
    expect(detectBars(image)).toBeNull();
    expect(detectAxis(image)).toMatchObject({ plot, plotSource: 'lines' });
  });

  it('returns no bars for isolated filled blocks without a common baseline', () => {
    const image = canvas(260, 170, [25, 30, 35]);
    fill(image, { x: 38, y: 40, width: 36, height: 60 }, [108, 159, 197]);
    fill(image, { x: 114, y: 55, width: 36, height: 80 }, [108, 159, 197]);
    fill(image, { x: 165, y: 26, width: 36, height: 50 }, [108, 159, 197]);
    expect(detectGeometry(image)).toEqual({ bars: null, axis: null });
  });

  it('rejects incorrect RGBA dimensions', () => {
    expect(() => detectBars({ width: 20, height: 20, data: new Uint8Array(400) })).toThrow('RGBA');
  });
});

describe('development synthetic charts', () => {
  it('meets the detection floor and leaves the honest controls unflagged', () => {
    let detected = 0;
    let honestCompared = 0;
    for (let index = 0; index < DEVELOPMENT.count; index++) {
      const chart = renderChart(DEVELOPMENT.base + index * 104_729, { count: 2 + index % 7 });
      const score = assessChart(chart);
      if (score.correct) detected++;
      if (score.honest) {
        expect(score.findings).toEqual([]);
        if (score.correct) {
          const bars = detectBars(chart.image)!;
          const input = { kind: 'bar' as const, detection: bars, calibration: calibrate(chart.truth.ticks) };
          const result = measure(input);
          for (const pair of result.pairs) {
            expect(pair.status).toBe('measured');
            if (pair.status === 'measured') expect(pair.lieFactor).toBeCloseTo(1, 1);
          }
          expect(verdict(input, result).status).toBe('no-problem-found');
          honestCompared++;
        }
      }
    }
    expect(detected / DEVELOPMENT.count).toBeGreaterThanOrEqual(0.9);
    expect(honestCompared).toBeGreaterThan(30);
  }, 20_000);
});
