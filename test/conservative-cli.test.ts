import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { detectGeometry } from '../src/core/index.ts';
import { canvas, drawText, fill, line } from '../scripts/synthetic.ts';

const blue = [36, 95, 157] as const;
const ink = [32, 32, 32] as const;
const ticks = (...pairs: [number, number][]) => pairs.map(([pixel, value]) => ({ pixel, value }));

function chart(tips: number[], baseline = 300) {
  const image = canvas(400, 350, [255, 255, 255]);
  for (const [index, tip] of tips.entries()) {
    fill(image, { x: 80 + index * 96, y: tip, width: 60, height: baseline - tip }, blue);
  }
  line(image, 50, baseline, 385, baseline, ink);
  return image;
}

function analyze(image: ReturnType<typeof chart>, config: object) {
  const directory = mkdtempSync(join(tmpdir(), 'chart-evidence-'));
  try {
    const png = join(directory, 'chart.png');
    const json = join(directory, 'config.json');
    writeFileSync(png, PNG.sync.write({ ...image, data: Buffer.from(image.data) } as PNG));
    writeFileSync(json, JSON.stringify({ orientation: 'vertical', ...config }));
    const result = spawnSync(process.execPath, ['src/cli.ts', 'analyze', png, '--config', json, '--json'], { encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe('');
    return { status: result.status, body: JSON.parse(result.stdout) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('conservative chart analysis', () => {
  it.each([98, 102])('withholds the baseline verdict when a manual tick is at pixel %s', (pixel) => {
    const image = chart([240, 180, 100]);
    const report = analyze(image, { ticks: ticks([pixel, 100], [200, 50]) });
    expect(report).toMatchObject({ status: 3, body: {
      verdict: { status: 'undetermined', findings: [], advisories: expect.arrayContaining([
        expect.objectContaining({ code: 'baseline-uncertain' }),
      ]) },
      measurement: { pairs: expect.arrayContaining([expect.objectContaining({ code: 'baseline-uncertain' })]) },
      redraw: null,
    } });
    const confirmed = analyze(image, { ticks: ticks([pixel, 100], [150, 75], [200, 50]) });
    expect(confirmed.body.verdict).toMatchObject({ status: 'undetermined', findings: [], advisories: [
      expect.objectContaining({ code: 'baseline-uncertain' }),
    ] });
  });

  it('retains a finding for a clearly truncated axis with three manual ticks', () => {
    const report = analyze(chart([240, 180, 100]), { ticks: ticks([100, 150], [200, 100], [300, 50]) });
    expect(report).toMatchObject({ status: 0, body: { verdict: { status: 'findings', findings: [
      expect.objectContaining({ code: 'truncated-axis' }),
    ] } } });
  });

  it('recovers a six-pixel bar before assigning labels and measuring the factor', () => {
    const report = analyze(chart([294, 180, 100]), {
      ticks: ticks([100, 340], [200, 290], [300, 240]), labels: ['A', 'B', 'C'],
    });
    expect(report.body.bars.bars.map(({ tip }: { tip: number }) => tip)).toEqual([294, 180, 100]);
    expect(report.body.redraw.bars.map(({ label }: { label: string }) => label)).toEqual(['A', 'B', 'C']);
    expect(report.body.measurement.pairs[0].lieFactor).toBeCloseTo(81);
  });

  it('withholds comparisons and redraw if the supplied labels outnumber the visible bars', () => {
    const report = analyze(chart([300, 180, 100]), { ticks: ticks([100, 150], [200, 100], [300, 50]),
      labels: ['A', 'B', 'C'] });
    expect(report).toMatchObject({ status: 3, body: {
      measurement: { pairs: expect.arrayContaining([expect.objectContaining({ code: 'label-count-mismatch' })]) },
      verdict: { summary: expect.stringMatching(/bars may be missing/i) }, redraw: null,
    } });
  });

  it('recovers a short middle bar in a horizontal chart', () => {
    const vertical = chart([180, 294, 100]);
    const image = canvas(vertical.height, vertical.width, [255, 255, 255]);
    for (let y = 0; y < vertical.height; y++) {
      for (let x = 0; x < vertical.width; x++) {
        const from = (y * vertical.width + x) * 4;
        const to = (x * image.width + (image.width - 1 - y)) * 4;
        image.data.set(vertical.data.subarray(from, from + 4), to);
      }
    }
    const { bars } = detectGeometry(image, { orientation: 'horizontal' });
    expect(bars?.bars.map(({ tip }) => tip)).toEqual([170, 56, 250]);
    expect(bars?.issue).toBeUndefined();
  });

  it('withholds a factor for an ambiguous one-row fill at an expected position without supplied labels', () => {
    const report = analyze(chart([299, 180, 100]), { ticks: ticks([100, 150], [200, 100], [300, 50]) });
    expect(report).toMatchObject({ status: 3, body: {
      bars: { issue: 'possible-missing-bars' },
      verdict: { status: 'undetermined', findings: [], summary: expect.stringMatching(/bars may be missing/i) },
      redraw: null,
    } });
  });

  it('withholds the factor for two positive ticks, even with a visible baseline tick', () => {
    const report = analyze(chart([240, 200, 100]), { ticks: ticks([300, 1], [100, 100]) });
    expect(report).toMatchObject({ status: 3, body: { calibration: { kind: 'unconfirmed' },
      measurement: { values: [null, null, null] },
      verdict: { status: 'undetermined', findings: [], summary: expect.stringMatching(/third tick/i) },
      redraw: null,
    } });
  });

  it.each([0, -25])('allows a linear scale from two manual ticks when one value is %s', (value) => {
    const first = value === 0 ? 300 : 350;
    const report = analyze(chart([240, 180, 100]), { ticks: ticks([first, value], [100, value === 0 ? 100 : 125]) });
    expect(report).toMatchObject({ status: 0, body: { calibration: { kind: 'linear' },
      verdict: { status: value === 0 ? 'no-problem-found' : 'findings' },
    } });
  });

  it.each([40, 60])('joins a bar across a %s-pixel-wide inside label box', (width) => {
    const image = chart([80, 180, 130]);
    fill(image, { x: 80 + (60 - width) / 2, y: 90, width, height: 12 }, [255, 255, 255]);
    drawText(image, 100, 93, '110', ink);
    const report = analyze(image, { ticks: ticks([300, 0], [100, 100]) });
    expect(report.body.bars.bars[0].tip).toBe(80);
    expect(report.body.measurement.values[0]).toBeCloseTo(110);
  });

  it('keeps the tip of a bar with thin lettering drawn within its fill', () => {
    const image = chart([80, 180, 130]);
    drawText(image, 100, 93, '110', [255, 255, 255]);
    expect(detectGeometry(image).bars?.bars[0].tip).toBe(80);
  });

  it.each([0, 1])('refuses stacked fills when the separator is %s pixel wide', (gap) => {
    const image = chart([240, 210, 230]);
    for (const [index, tip] of [240, 210, 230].entries()) {
      const height = 28 + index * 7;
      if (gap) line(image, 80 + index * 96, tip - 1, 139 + index * 96, tip - 1, ink);
      fill(image, { x: 80 + index * 96, y: tip - gap - height, width: 60, height }, [205, 80, 50]);
    }
    const report = analyze(image, { ticks: ticks([300, 0], [100, 100]) });
    expect(report).toMatchObject({ status: 3, body: {
      verdict: { status: 'undetermined', findings: [], summary: expect.stringMatching(/stacked bars are not supported/i) },
      measurement: { values: [null, null, null] }, redraw: null,
    } });
  });

  it('accepts a filled bar with an outline, a value label and a gridline near the tip', () => {
    const image = chart([240, 210, 230]);
    for (const [index, tip] of [240, 210, 230].entries()) {
      const x = 80 + index * 96;
      line(image, x, tip - 1, x + 59, tip - 1, ink);
      line(image, x - 1, tip, x - 1, 299, ink);
      line(image, x + 60, tip, x + 60, 299, ink);
      drawText(image, x + 20, tip - 9, '30', ink);
    }
    line(image, 51, 207, 385, 207, [152, 152, 152]);
    const report = analyze(image, { ticks: ticks([300, 0], [100, 100]) });
    expect(report).toMatchObject({ status: 0, body: { verdict: { status: 'no-problem-found' } } });
  });

  it.each([304, 330])('distinguishes a manual mark at %s from a clearly uneven axis', (pixel) => {
    const report = analyze(chart([240, 180, 100], 304), { ticks: ticks([100, 30], [200, 20], [pixel, 10]) });
    const decision = report.body.verdict;
    if (pixel === 304) {
      expect(decision).toMatchObject({ status: 'undetermined', findings: [], summary: expect.stringMatching(/check.*tick/i) });
    } else {
      expect(decision).toMatchObject({ status: 'findings', findings: [expect.objectContaining({ code: 'uneven-ticks' })] });
    }
  });

  it('states a slope factor of 20 and explains that it comes from the plot range', () => {
    const report = analyze(canvas(400, 350, [255, 255, 255]), {
      kind: 'line', ticks: ticks([100, 100], [200, 97.5], [300, 95]),
      points: [{ x: 60, y: 280 }, { x: 320, y: 160 }], plot: { x: 50, y: 100, width: 300, height: 200 },
    });
    expect(report.body.measurement.slopeExaggeration).toBeCloseTo(20);
    expect(report.body.verdict).toMatchObject({ status: 'no-problem-found', findings: [],
      summary: expect.stringMatching(/20.*axis range.*marked points/i),
    });
  });

  it('documents a CLI invocation that emits one JSON object on stdout', () => {
    const help = spawnSync(process.execPath, ['src/cli.ts', '--help'], { encoding: 'utf8' }).stdout;
    const [runner, ...prefix] = help.trim().split('\n')[0].split(' detect ')[0].split(' ');
    const result = spawnSync(runner, [...prefix, 'detect', 'samples/01-zero-baseline.png', '--json'], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ command: 'detect' });
  });
});
