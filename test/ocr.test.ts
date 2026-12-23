import { describe, expect, it, vi } from 'vitest';
import { calibrate, calibrateOcr, createTesseractProvider, detectGeometry, measure, readTickLabels, verdict } from '../src/core/index.ts';
import type { BarInput, Colour } from '../src/core/index.ts';
import { canvas, fill } from '../scripts/synthetic.ts';

const fake = vi.hoisted(() => ({
  imported: vi.fn(),
  worker: { recognize: vi.fn(async () => ({ data: { text: '42' } })), terminate: vi.fn(), setParameters: vi.fn() },
}));
vi.mock('tesseract.js', () => {
  fake.imported();
  return { default: { createWorker: vi.fn(async () => fake.worker), PSM: { SINGLE_LINE: '7' }, OEM: { LSTM_ONLY: 1 } } };
});

describe('optional OCR', () => {
  it('passes each crop and preserves the provider response for review', async () => {
    const image = canvas(26, 28, [250, 250, 250]);
    fill(image, { x: 15, y: 11, width: 2, height: 2 }, [10, 20, 30]);
    const recognize = vi.fn()
      .mockResolvedValueOnce(' 95% \n')
      .mockResolvedValueOnce('x1');
    const result = await readTickLabels(image, [
      { pixel: 12, region: { x: 15, y: 11, width: 2, height: 2 } },
      { pixel: 23, region: { x: 17, y: 20, width: 5, height: 6 } },
    ], { recognize });
    expect(recognize.mock.calls[0][0]).toMatchObject({ width: 2, height: 2 });
    expect([...recognize.mock.calls[0][0].data.slice(0, 4)]).toEqual([10, 20, 30, 255]);
    expect(result).toEqual({
      reads: [{ pixel: 12, text: '95%', value: 0.95 }, { pixel: 23, text: 'x1', value: null }],
      points: [{ pixel: 12, value: 0.95 }],
    });
  });

  it('loads the optional package on recognition and closes its worker', async () => {
    const provider = createTesseractProvider({ modelDirectory: './model' });
    expect(fake.imported).not.toHaveBeenCalled();
    expect(await provider.recognize(canvas(20, 20, [255, 255, 255]))).toBe('42');
    expect(fake.imported).toHaveBeenCalledTimes(1);
    expect(fake.worker.recognize).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/bmp;base64,/));
    await provider.close?.();
    expect(fake.worker.terminate).toHaveBeenCalledTimes(1);
    await expect(provider.recognize(canvas(20, 20, [255, 255, 255]))).rejects.toThrow('closed');
  });
});

async function readLabels(labels: string[], pixels = labels.map((_, index) => 20 + index * 25)) {
  const recognize = vi.fn();
  for (const label of labels) recognize.mockResolvedValueOnce(label);
  return readTickLabels(canvas(30, 24, [255, 255, 255]), pixels.map((pixel) => ({
    pixel, region: { x: 3, y: 4, width: 15, height: 9 },
  })), { recognize });
}

function horizontal(calibration: BarInput['calibration']): BarInput {
  return { kind: 'bar', calibration, detection: {
    orientation: 'horizontal', baseline: 20, bars: [68, 102, 76].map((tip, index) => ({
      rect: { x: 20, y: 20 + index * 25, width: tip - 20, height: 14 }, tip, confidence: 1, colour: [20, 40, 130],
    })),
  } };
}

describe('calibration from OCR', () => {
  it('repairs a dropped decimal supported by unedited ticks and rejects unrelated readings', async () => {
    const { reads } = await readLabels(['0.00', '0.25', '.50', '75', '1.00', '1.25', '82', '1.75', 'too faint']);
    const calibration = calibrateOcr(reads);
    expect(calibration).toMatchObject({ kind: 'linear', tickCount: 7, ocr: { adjustments: [
      { pixel: 95, text: '75', value: 75, status: 'repaired', repairedText: '.75', repairedValue: 0.75 },
      { pixel: 170, text: '82', value: 82, status: 'rejected' },
      { pixel: 220, text: 'too faint', value: null, status: 'rejected' },
    ] } });
    expect(calibration.ocr?.inliers).toHaveLength(6);
    const input = horizontal(calibration);
    expect(measure(input).pairs[0]).toMatchObject({ status: 'measured', lieFactor: expect.closeTo(1, 12) });
    expect(verdict(input)).toMatchObject({ status: 'no-problem-found', findings: [] });
  });

  it('keeps a truncation finding when a bad OCR label is discarded', async () => {
    const { reads } = await readLabels(['45', '50', '85', '60', '65', '70']);
    const input = horizontal(calibrateOcr(reads));
    expect(input.calibration.ocr?.adjustments).toEqual([{ pixel: 70, text: '85', value: 85, status: 'rejected' }]);
    expect(measure(input).pairs[0]).toMatchObject({ status: 'measured', lieFactor: expect.closeTo(5.6875, 12) });
    expect(verdict(input).findings.map(({ code }) => code)).toEqual(['truncated-axis']);
  });

  it('asks the reader to check uneven OCR ticks while the same manual entries remain a finding', async () => {
    const { reads, points } = await readLabels(['0', '11', '30', '71', '100']);
    expect(verdict(horizontal(calibrateOcr(reads)))).toMatchObject({
      status: 'undetermined', findings: [], advisories: [{ code: 'uneven-ticks' }],
    });
    expect(verdict(horizontal(calibrate(points)))).toMatchObject({
      status: 'findings', findings: [{ code: 'uneven-ticks' }],
    });
  });

  it('does not promote a plausible two-label fit with one wrong label to a finding', async () => {
    const { reads } = await readLabels(['20', '25']);
    expect(verdict(horizontal(calibrateOcr(reads)))).toMatchObject({
      status: 'undetermined', findings: [], advisories: [{ code: 'truncated-axis' }],
    });
  });

  it('uses an unedited majority to recover a logarithmic scale', async () => {
    const { reads } = await readLabels(['1', '2', '80', '8', '16', '32']);
    const calibration = calibrateOcr(reads);
    expect(calibration).toMatchObject({ kind: 'log', tickCount: 5, ocr: {
      adjustments: [{ pixel: 70, text: '80', value: 80, status: 'rejected' }],
    } });
    expect(verdict(horizontal(calibration)).findings.map(({ code }) => code)).toEqual(['log-axis']);
  });
});

describe('rail-less panels with automatic OCR crops', () => {
  it.each(['vertical', 'horizontal'] as const)('uses the faint grid of a %s plot and keeps its truncation finding', async (orientation) => {
    const vertical = orientation === 'vertical';
    const image = canvas(vertical ? 310 : 240, vertical ? 240 : 310, [252, 252, 252]);
    const paint = (x: number, y: number, width: number, height: number, colour: Colour) => {
      const rect = vertical ? { x, y, width, height } : { x: 240 - y - height, y: 310 - x - width, width: height, height: width };
      fill(image, rect, colour);
    };
    paint(64, 20, 206, 182, [225, 227, 230]);
    const labels = [66, 60, 54, 48, 42, 36, 30];
    for (const [index, value] of labels.entries()) {
      const pixel = 28 + 28 * index;
      paint(64, pixel, 206, 1, [238, 239, 241]);
      // Encode a fake glyph in the margin so the provider can tell which label the crop contains.
      paint(46, pixel - 2, 5, 5, [value, 37, 126]);
    }
    for (const [index, height] of [42, 98, 70, 126].entries()) {
      paint(80 + 47 * index, 196 - height, 26, height, [50, 96, 156]);
    }
    const { axis, bars } = detectGeometry(image);
    expect(bars).toMatchObject({ orientation, bars: { length: 4 } });
    expect(axis?.ticks.map(({ pixel }) => pixel)).toEqual(labels.map((_, index) => vertical ? 28 + 28 * index : 43 + 28 * index));
    expect(axis?.ticks.every(({ source }) => source === 'gridline')).toBe(true);
    const recognize = vi.fn(async (crop: typeof image) => {
      for (let offset = 0; offset < crop.data.length; offset += 4) {
        if (crop.data[offset + 1] === 37 && crop.data[offset + 2] === 126) return String(crop.data[offset]);
      }
      return '';
    });
    const regions = axis!.ticks.map(({ pixel, labelRegion }) => ({ pixel, region: labelRegion! }));
    const { reads, points } = await readTickLabels(image, regions, { recognize });
    expect(points.map(({ value }) => value)).toEqual(vertical ? labels : [...labels].reverse());
    const input = { kind: 'bar' as const, detection: bars!, calibration: calibrateOcr(reads) };
    expect(measure(input).pairs[0]).toMatchObject({ status: 'measured', lieFactor: expect.closeTo(13 / 3, 1) });
    expect(verdict(input).findings.map(({ code }) => code)).toEqual(['truncated-axis']);
  });
});
