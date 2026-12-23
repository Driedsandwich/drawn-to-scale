import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { renderChart } from '../scripts/synthetic.ts';

function cli(...args: string[]) {
  const child = spawnSync(process.execPath, ['src/cli.ts', ...args, '--json'], { encoding: 'utf8' });
  expect(child.error).toBeUndefined();
  expect(child.stderr).toBe('');
  expect(child.stdout.trim().split('\n')).toHaveLength(1);
  return { status: child.status, body: JSON.parse(child.stdout) };
}

describe('CLI', () => {
  it('detects a PNG and analyzes a manual config as JSON', () => {
    const sample = 'samples/01-zero-baseline';
    expect(cli('detect', sample + '.png')).toMatchObject({ status: 0,
      body: { command: 'detect', bars: { orientation: 'vertical' } } });
    const result = cli('analyze', sample + '.png', '--config', sample + '.json');
    expect(result).toMatchObject({ status: 0, body: { measurement: { kind: 'bar', baselineValue: 0 },
      verdict: { findings: [], status: 'no-problem-found' }, redraw: { baseline: 0 } } });
  });

  it('analyzes a marked line sample', () => {
    const sample = 'samples/06-marked-line';
    const result = cli('analyze', sample + '.png', '--config', sample + '.json');
    expect(result).toMatchObject({ status: 0, body: { measurement: { status: 'measured', kind: 'line' } } });
    expect(result.body.measurement.slopeExaggeration).toBeCloseTo(5, 12);
  });

  it('decodes JPEG and emits the documented input and evidence error codes', () => {
    const directory = mkdtempSync(join(tmpdir(), 'drawn-to-scale-'));
    try {
      const image = join(directory, 'chart.jpg');
      const config = join(directory, 'config.json');
      const chart = renderChart(621_841, { count: 3, grid: 'none', noise: 'none', orientation: 'horizontal' });
      writeFileSync(image, jpeg.encode(chart.image, 70).data);
      writeFileSync(config, '{"ticks":[]}');
      expect(cli('detect', image)).toMatchObject({ status: 0, body: { bars: { orientation: 'horizontal' } } });
      expect(cli('analyze', image, '--config', config)).toMatchObject({ status: 3, body: { reason: expect.any(String) } });
      writeFileSync(config, '{"ticks":');
      expect(cli('analyze', image, '--config', config)).toMatchObject({ status: 2, body: { error: expect.any(String) } });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
