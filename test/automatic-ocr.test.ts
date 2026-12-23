import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { detectGeometry, measure, readAutomaticBarScale, verdict } from '../src/core/index.ts';
import type { AxisDetection, BarDetection, Colour, Image, Orientation } from '../src/core/index.ts';
import { marginLabels } from '../src/core/margin.ts';
import { canvas, fill } from '../scripts/synthetic.ts';

function chart(orientation: Orientation, positions: number[], baseline: number, note = false) {
  const image = canvas(330, 260, [250, 250, 250]);
  const plot = { x: 66, y: 40, width: 224, height: 155 };
  fill(image, plot, [229, 230, 232]);
  const vertical = orientation === 'vertical';
  const axis: AxisDetection = { orientation, plot, plotSource: 'lines', baseline, baselineSource: 'bars',
    ticks: [], gridlines: { horizontal: [], vertical: [] } };
  const colour: Colour = [34, 86, 156];
  const bars: BarDetection = { orientation, baseline, bars: [0, 1].map((index) => {
    const length = 69 + index * 25;
    const tip = baseline + (vertical ? -length : length);
    const rect = vertical ? { x: 95 + index * 75, y: tip, width: 45, height: length } :
      { x: baseline, y: 57 + index * 66, width: length, height: 40 };
    fill(image, rect, colour);
    return { rect, colour, tip, confidence: 1 };
  }) };
  for (const [index, pixel] of positions.entries()) {
    // Fake glyphs encode the label ID in a color channel within the text.
    const rect = vertical ? { x: 35, y: pixel - 4, width: 21, height: 8 } :
      { x: pixel - 10, y: 204, width: 20, height: 8 };
    fill(image, rect, [index + 1, 7, 16]);
  }
  if (note) fill(image, vertical ? { x: 66, y: 26, width: 20, height: 8 } :
    { x: 263, y: 221, width: 27, height: 8 }, [201, 17, 16]);
  return { image, axis, bars };
}

function fake(labels: string[], note?: string) {
  return { recognize: vi.fn(async (image: Image) => {
    for (let offset = 0; offset < image.data.length; offset += 4) {
      if (image.data[offset + 1] === 17) return note ?? '';
      if (image.data[offset + 1] === 7) return labels[image.data[offset] - 1] ?? '';
    }
    return '';
  }) };
}

describe('automatic value-axis OCR', () => {
  it('finds the four value labels alongside a drawn rotated axis title', () => {
    const image = PNG.sync.read(readFileSync(new URL('./fixtures/matplotlib/rotated-value-axis-title.png', import.meta.url)));
    const { axis, bars } = detectGeometry(image);
    expect(axis).not.toBeNull();
    const { ticks } = marginLabels(image, axis!, bars);
    expect(ticks).toHaveLength(4);
    expect(ticks.every(({ region }) => region.x >= 28)).toBe(true);
  });

  it('interprets dot grouping only when it makes the complete tick sequence consistent', async () => {
    const { image, axis, bars } = chart('horizontal', [85, 125, 165, 205, 245], 85);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['0', '500', '1.000', '1.500', '2.000']));
    expect(result.reason).toBeUndefined();
    expect(result.points.map(({ value }) => value)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(result.calibration?.ocr?.adjustments).toEqual([]);
  });

  it.each(['3.000', '3,000'])('withholds an ambiguous dot sequence ending in an OCR read of %s', async (last) => {
    const { image, axis, bars } = chart('horizontal', [85, 125, 165, 205], 85);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['0', '1.000', '2.000', last]));
    expect(result.calibration).toBeUndefined();
    expect(result.reason).toMatch(/decimal.*group/i);
  });

  it('keeps leading-zero labels such as 0.125 and 0.250 as decimals', async () => {
    const { image, axis, bars } = chart('horizontal', [85, 125, 165, 205], 85);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['0', '0.125', '0.250', '0.375']));
    expect(result.reason).toBeUndefined();
    expect(result.points.map(({ value }) => value)).toEqual([0, 0.125, 0.25, 0.375]);
  });

  it('does not insert a decimal when all visible fractional labels have three digits', async () => {
    const { image, axis, bars } = chart('horizontal', [85, 125, 165, 205], 85);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['0', '125', '0.250', '0.375']));
    expect(result.reason).toBeDefined();
    expect(result.calibration?.ocr?.adjustments.some(({ status }) => status === 'repaired')).toBe(false);
  });

  it.each(['vertical', 'horizontal'] as const)('reads %s labels from their centres without any tick lines', async (orientation) => {
    const vertical = orientation === 'vertical';
    const pixels = vertical ? [60, 100, 140, 180] : [85, 130, 175, 220];
    const { image, axis, bars } = chart(orientation, pixels, vertical ? 194 : 66);
    const values = vertical ? ['5,000', '4,000', '3,000', '2,000'] : ['2,000', '3,000', '4,000', '5,000'];
    const provider = fake(values);
    const result = await readAutomaticBarScale(image, axis, bars, provider);
    expect(result.points.map(({ pixel }) => pixel)).toEqual(pixels);
    expect(result.points.map(({ value }) => value)).toEqual(values.map((value) => Number(value.replace(',', ''))));
    expect(result.reason).toBeUndefined();
    expect(verdict({ kind: 'bar', detection: bars, calibration: result.calibration! }).findings)
      .toMatchObject([{ code: 'truncated-axis' }]);
    expect(provider.recognize).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['1e6', 4_000_000],
    ['×10^6', 4_000_000],
    ['+1e6', 1_000_004],
  ])('applies the visible scale note %s to the tick readings', async (note, value) => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 194, true);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['4', '3', '2', '1'], note));
    expect(result.reason).toBeUndefined();
    expect(result.points[0]).toEqual({ pixel: 60, value });
    expect(result.scaleNote).toMatchObject({ text: note });
  });

  it('refuses to use a scale with an unreadable note', async () => {
    const { image, axis, bars } = chart('horizontal', [85, 130, 175, 220], 66, true);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['10', '20', '30', '40'], '1e?'));
    expect(result.calibration).toBeUndefined();
    expect(result.scaleNote?.text).toBe('1e?');
    expect(result.reason).toMatch(/scale note could not be read/);
  });

  it('preserves unreadable numeric labels and withholds an answer', async () => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 194);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['60', '5?', '40', '30']));
    expect(result.calibration).toBeUndefined();
    expect(result.reads[1]).toEqual({ pixel: 100, text: '5?', value: null });
    expect(result.reason).toMatch(/labels could not be read/);
  });

  it('tries another numeric read for a suspect crop and retains the original text', async () => {
    const { image, axis, bars } = chart('horizontal', [85, 130, 175, 220], 66);
    const provider = {
      ...fake(['20', '30', '8?', '50']),
      recognizeNumeric: vi.fn(async () => '40'),
    };
    const result = await readAutomaticBarScale(image, axis, bars, provider);
    expect(result.reason).toBeUndefined();
    expect(result.initialReads?.[2]).toEqual({ pixel: 175, text: '8?', value: null });
    expect(result.reads[2]).toEqual({ pixel: 175, text: '40', value: 40 });
    expect(provider.recognizeNumeric).toHaveBeenCalledTimes(1);
  });

  it('uses aligned grid positions when they corroborate the margin labels', async () => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 194);
    axis.ticks = [58, 98, 138, 178].map((pixel) => ({ pixel, source: 'gridline' }));
    const result = await readAutomaticBarScale(image, axis, bars, fake(['60', '50', '40', '30']));
    expect(result.points.map(({ pixel }) => pixel)).toEqual([58, 98, 138, 178]);
    expect(result.reason).toBeUndefined();
  });

  it('withholds a verdict when the readable labels support competing fits', async () => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 194);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['60', '51', '40', '25']));
    expect(result.calibration?.kind).toBe('inconsistent');
    expect(result.reason).toMatch(/Check the OCR labels and positions/);
  });

  it('uses the printed zero to absorb a thick baseline edge on an honest chart', async () => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 177);
    const { calibration, reason } = await readAutomaticBarScale(image, axis, bars, fake(['60', '40', '20', '0']));
    expect(reason).toBeUndefined();
    const input = { kind: 'bar' as const, detection: bars, calibration: calibration! };
    const measurement = measure(input);
    expect(measurement.baselineSnap?.originalValue).toBe(1.5);
    expect(verdict(input, measurement)).toMatchObject({ status: 'no-problem-found', findings: [] });
  });

  it('withholds a truncation verdict when the printed zero falls just outside the snap tolerance', async () => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 175);
    const result = await readAutomaticBarScale(image, axis, bars, fake(['60', '40', '20', '0']));
    expect(result.reads.at(-1)?.value).toBe(0);
    expect(result.reason).toMatch(/printed zero and the detected bar baseline disagree/);
  });

  it('withholds a factor when a few pixels at the baseline would substantially change it', async () => {
    const { image, axis, bars } = chart('vertical', [60, 100, 140, 180], 194);
    bars.bars[0].tip = 168;
    const result = await readAutomaticBarScale(image, axis, bars, fake(['60', '50', '40', '30']));
    expect(result.reason).toMatch(/shortest bar/);
  });
});

it('keeps filled bars intact across an overlaid dashed grid even when their fill is the dominant color', () => {
  const image = canvas(300, 220, [255, 255, 255]);
  fill(image, { x: 10, y: 10, width: 280, height: 205 }, [238, 238, 238]);
  const colour: Colour = [30, 105, 155];
  for (const [x, top] of [[17, 20], [112, 34], [207, 48]]) {
    fill(image, { x, y: top, width: 78, height: 210 - top }, colour);
    for (let y = top + 3; y < 210; y += 6) {
      fill(image, { x: x + 38, y, width: 2, height: Math.min(5, 210 - y) }, [150, 150, 150]);
    }
  }
  expect(detectGeometry(image).bars).toMatchObject({ orientation: 'vertical', baseline: 210, bars: [
    { colour, tip: 20 }, { colour, tip: 34 }, { colour, tip: 48 },
  ] });
});
