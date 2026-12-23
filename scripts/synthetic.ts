import jpeg from 'jpeg-js';
import type { Colour, Image, Orientation, Rect, TickPoint } from '../src/core/index.ts';

const glyphs: Record<string, string> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111',
  '4': '101101111001001', '5': '111100111001111', '6': '111100111101111', '7': '111001010010010',
  '8': '111101111101111', '9': '111101111001111', '.': '000000000000010', '-': '000000111000000',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110',
  E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101',
  I: '111010010010111', L: '100100100100111', N: '101111111111101', O: '010101101101010',
  R: '110101110101101', S: '011100010001110', T: '111010010010010', U: '101101101101111',
  V: '101101101101010', ' ': '000000000000000',
};

export function canvas(width: number, height: number, colour: Colour): Image {
  const data = new Uint8Array(width * height * 4);
  const image = { width, height, data };
  fill(image, { x: 0, y: 0, width, height }, colour);
  return image;
}

export function fill(image: Image, rect: Rect, colour: Colour, alpha = 1): void {
  for (let row = Math.max(0, rect.y); row < Math.min(image.height, rect.y + rect.height); row++) {
    for (let col = Math.max(0, rect.x); col < Math.min(image.width, rect.x + rect.width); col++) {
      const index = (row * image.width + col) * 4;
      for (let channel = 0; channel < 3; channel++) {
        image.data[index + channel] = Math.round(colour[channel] * alpha + image.data[index + channel] * (1 - alpha));
      }
      image.data[index + 3] = 255;
    }
  }
}

function textWidth(value: string, scale: number): number {
  return (value.length * 4 - 1) * scale;
}

export function drawText(image: Image, x: number, y: number, value: string, colour: Colour, scale = 2): void {
  for (const [index, char] of [...value].entries()) {
    const glyph = glyphs[char] ?? glyphs[' '];
    for (let dot = 0; dot < glyph.length; dot++) {
      if (glyph[dot] === '1') fill(image, { x: x + (index * 4 + dot % 3) * scale,
        y: y + Math.floor(dot / 3) * scale, width: scale, height: scale }, colour);
    }
  }
}

export function line(image: Image, x1: number, y1: number, x2: number, y2: number, colour: Colour, size = 1): void {
  const steps = Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
  for (let index = 0; index <= steps; index++) {
    const fraction = index / Math.max(1, steps);
    fill(image, { x: Math.round(x1 + (x2 - x1) * fraction), y: Math.round(y1 + (y2 - y1) * fraction),
      width: size, height: size }, colour);
  }
}

export interface ChartStyle {
  orientation: Orientation;
  truncated: boolean;
  dark: boolean;
  grid: 'none' | 'behind' | 'over';
  noise: 'none' | 'additive' | 'jpeg';
  antialias: boolean;
  narrow: boolean;
  count: number;
}

export interface ChartTruth {
  orientation: Orientation;
  baseline: number;
  baselineValue: number;
  plot: Rect;
  bars: { rect: Rect; label: string; value: number; tip: number }[];
  ticks: TickPoint[];
  valuePerPixel: number;
  gridlines: number[];
}

export interface SyntheticChart {
  image: Image;
  truth: ChartTruth;
  style: ChartStyle;
}

// Separate seed namespaces. Tune and test on development seeds only.
export const DEVELOPMENT = { base: 240_001, count: 96 } as const;
export const VALIDATION = { base: 830_117, count: 48 } as const;
export const HELD_OUT = { base: 1_901_411, count: 48 } as const;

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

const lightInk: Colour = [40, 48, 65];
const darkInk: Colour = [221, 230, 240];
const lightBars: Colour[] = [[37, 106, 184], [183, 62, 53], [36, 126, 98], [110, 68, 166], [157, 94, 35]];
const darkBars: Colour[] = [[101, 181, 245], [245, 135, 114], [105, 219, 167], [174, 150, 250], [244, 189, 95]];

export function renderChart(seed: number, overrides: Partial<ChartStyle> = {}): SyntheticChart {
  const random = rng(seed);
  const integer = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const style: ChartStyle = {
    orientation: random() < 0.5 ? 'vertical' : 'horizontal',
    truncated: random() < 0.5,
    dark: random() < 0.5,
    grid: (['none', 'behind', 'behind', 'over'] as const)[integer(0, 3)],
    noise: (['none', 'additive', 'jpeg'] as const)[integer(0, 2)],
    antialias: random() < 0.75,
    narrow: random() < 0.38,
    count: integer(2, 8),
    ...overrides,
  };
  const horizontal = style.orientation === 'horizontal';
  const width = integer(362, 546);
  const height = integer(240, 346);
  const left = integer(53, 72);
  const top = integer(35, 48);
  const tickCount = 5;
  const xStep = Math.floor((width - left - integer(22, 36)) / (tickCount - 1));
  const yStep = Math.floor((height - top - integer(30, 42)) / (tickCount - 1));
  const right = left + xStep * (tickCount - 1);
  const bottom = top + yStep * (tickCount - 1);
  const plot = { x: left, y: top, width: right - left, height: bottom - top };
  const baseline = horizontal ? left : bottom;
  const step = horizontal ? xStep : yStep;
  const range = step * (tickCount - 1);
  const interval = [5, 10, 20, 25, 50][integer(0, 4)];
  const valuePerPixel = interval / step;
  const baselineValue = style.truncated ? interval * integer(1, 7) : 0;
  const ink = style.dark ? darkInk : lightInk;
  const background: Colour = style.dark ? [23, 29, 42] : [248, 249, 252];
  const grid: Colour = style.dark ? [77, 86, 106] : [186, 195, 207];
  const palette = style.dark ? darkBars : lightBars;
  const image = canvas(width, height, background);
  const ticks: TickPoint[] = [];
  const gridlines: number[] = [];
  const categorySpan = horizontal ? plot.height : plot.width;
  const pitch = Math.floor((categorySpan - 23) / style.count);
  const gap = style.narrow ? integer(1, 4) : Math.max(8, Math.round(pitch * (0.27 + random() * 0.3)));
  const thickness = Math.min(65, pitch - gap);
  const lengths = new Set<number>();
  while (lengths.size < style.count) lengths.add(integer(Math.round(range * 0.13), Math.round(range * 0.95)));
  const bars = [...lengths].map((length, index) => {
    const category = (horizontal ? top : left) + Math.round((categorySpan - pitch * style.count) / 2) +
      index * pitch + Math.floor((pitch - thickness) / 2);
    const tip = horizontal ? baseline + length : baseline - length;
    return {
      rect: horizontal ? { x: baseline + 1, y: category, width: length - 1, height: thickness }
        : { x: category, y: tip, width: thickness, height: length },
      label: String.fromCharCode(65 + index),
      value: baselineValue + length * valuePerPixel,
      tip,
    };
  });

  function drawGrid(): void {
    for (let index = 1; index < tickCount; index++) {
      const pixel = horizontal ? baseline + index * step : baseline - index * step;
      gridlines.push(pixel);
      if (horizontal) line(image, pixel, top, pixel, bottom, grid);
      else line(image, left, pixel, right, pixel, grid);
    }
  }
  if (style.grid === 'behind') drawGrid();
  const shift = integer(0, palette.length - 1);
  const multicolour = random() < 0.56;
  for (const [index, bar] of bars.entries()) {
    const { rect } = bar;
    const colour = palette[(shift + (multicolour ? index : 0)) % palette.length];
    if (style.antialias) {
      fill(image, { x: rect.x - 1, y: rect.y - 1, width: rect.width + 2, height: rect.height + 2 }, colour, 0.16);
    }
    fill(image, rect, colour);
    if (horizontal) drawText(image, left - 23, rect.y + Math.floor(rect.height / 2) - 5, bar.label, ink);
    else drawText(image, rect.x + Math.floor(rect.width / 2) - 3, bottom + 12, bar.label, ink);
  }
  if (style.grid === 'over') drawGrid();
  line(image, left, top, left, bottom, ink);
  line(image, left, bottom, right, bottom, ink);
  for (let index = 0; index < tickCount; index++) {
    const pixel = horizontal ? baseline + index * step : baseline - index * step;
    const value = baselineValue + index * interval;
    const label = String(value);
    if (horizontal) {
      line(image, pixel, bottom, pixel, bottom + 4, ink);
      drawText(image, pixel - Math.floor(textWidth(label, 2) / 2), bottom + 11, label, ink);
    } else {
      line(image, left - 4, pixel, left, pixel, ink);
      drawText(image, left - 11 - textWidth(label, 2), pixel - 4, label, ink);
    }
    ticks.push({ pixel, value });
  }
  drawText(image, left, 13, 'SERIES', ink, 3);

  if (style.noise === 'additive') {
    const amplitude = integer(6, 15);
    for (let index = 0; index < image.data.length; index++) {
      if (index % 4 === 3) continue;
      image.data[index] = Math.min(255, Math.max(0, image.data[index] + integer(-amplitude, amplitude)));
    }
  }
  const result = style.noise === 'jpeg' ? jpeg.decode(jpeg.encode(image, integer(58, 86)).data,
    { useTArray: true }) : image;
  return { image: result, style, truth: { plot, orientation: style.orientation, baseline, baselineValue,
    bars, ticks, valuePerPixel, gridlines } };
}

export function renderLineSample() {
  const image = canvas(480, 295, [248, 249, 252]);
  const plot = { x: 62, y: 40, width: 376, height: 212 };
  const bottom = plot.y + plot.height;
  const ticks: TickPoint[] = [];
  for (let index = 0; index < 5; index++) {
    const pixel = bottom - index * 53;
    const value = 80 + index * 5;
    line(image, plot.x, pixel, plot.x + plot.width, pixel, [186, 195, 207]);
    line(image, plot.x - 4, pixel, plot.x, pixel, lightInk);
    drawText(image, plot.x - 10 - textWidth(String(value), 2), pixel - 4, String(value), lightInk);
    ticks.push({ pixel, value });
  }
  line(image, plot.x, bottom, plot.x + plot.width, bottom, lightInk);
  line(image, plot.x, plot.y, plot.x, bottom, lightInk);
  drawText(image, plot.x, 13, 'RATE', lightInk, 3);
  const points = [
    { x: 75, y: 199, label: 'A' },
    { x: 164, y: 146, label: 'B' },
    { x: 253, y: 146, label: 'C' },
    { x: 342, y: 93, label: 'D' },
    { x: 431, y: 40, label: 'E' },
  ];
  const stroke = lightBars[0];
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1];
    if (previous) line(image, previous.x, previous.y, point.x, point.y, stroke, 2);
    fill(image, { x: point.x - 2, y: point.y - 2, width: 5, height: 5 }, stroke);
    drawText(image, point.x - 3, bottom + 13, point.label, lightInk);
  }
  return { image, plot, ticks, points, values: [85, 90, 90, 95, 100] };
}
