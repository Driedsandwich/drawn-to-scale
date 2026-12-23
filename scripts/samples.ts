import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { renderChart, renderLineSample } from './synthetic.ts';
import type { ChartStyle } from './synthetic.ts';
import type { Image } from '../src/core/index.ts';

const directory = new URL('../samples/', import.meta.url);
mkdirSync(directory, { recursive: true });

function save(name: string, image: Image, data: object): void {
  writeFileSync(new URL(name + '.png', directory), PNG.sync.write({ ...image, data: Buffer.from(image.data) } as PNG));
  writeFileSync(new URL(name + '.json', directory), JSON.stringify(data, null, 2) + '\n');
}

const base: ChartStyle = {
  orientation: 'vertical', truncated: false, dark: false, grid: 'behind', noise: 'none',
  antialias: true, narrow: false, count: 4,
};
const samples: { name: string; seed: number; style: Partial<ChartStyle> }[] = [
  { name: '01-zero-baseline', seed: 83_921, style: {} },
  { name: '02-truncated', seed: 91_273, style: { truncated: true, count: 3 } },
  { name: '03-horizontal-dark', seed: 153_901, style: { orientation: 'horizontal', dark: true, count: 6 } },
  { name: '04-narrow-lossy', seed: 61_091, style: { grid: 'over', noise: 'jpeg', narrow: true, count: 8 } },
  { name: '05-horizontal-truncated', seed: 178_329, style: { orientation: 'horizontal', truncated: true, dark: true,
    noise: 'additive', count: 5 } },
];

for (const { name, seed, style } of samples) {
  const result = renderChart(seed, { ...base, ...style });
  const { truth } = result;
  save(name, result.image, {
    kind: 'bar', orientation: truth.orientation, ticks: truth.ticks,
    labels: truth.bars.map((bar) => bar.label),
    truth: { ...truth, style: result.style },
  });
}
const { image, plot, ticks, points, values } = renderLineSample();
save('06-marked-line', image, { kind: 'line', ticks, plot, points,
  truth: { values, baselineValue: 80, slopeExaggeration: 5 } });
