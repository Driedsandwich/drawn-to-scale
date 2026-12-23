import { pixelToValue } from '../core/index.ts';
import type { Colour, Rect } from '../core/index.ts';
import { compact } from './format.ts';
import type { Analysis, Comparison, ImageInfo, Overlay } from './state.ts';

const svgNamespace = 'http://www.w3.org/2000/svg';

export function calibratedLabel(value: number, unitsPerPixel: number): string {
  for (let decimals = 0; decimals <= 6; decimals++) {
    const rounded = Number(value.toFixed(decimals));
    if ((rounded !== 0 || value === 0) && Math.abs(rounded - value) <= Math.abs(unitsPerPixel)) {
      return compact(rounded);
    }
  }
  return compact(value);
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K, attributes: Record<string, number | string>, content?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

export function plotExtent(analysis: Analysis): [min: number, max: number] {
  const { calibration, overlay, redraw } = analysis;
  const minimumBar = redraw.bars.reduce((min, bar) => Math.min(min, bar.value), Infinity);
  return overlay.ticks.reduce<[number, number]>(([min, max], pixel) => {
    const value = pixelToValue(calibration, pixel);
    return value === null ? [min, max] : [Math.min(min, value), Math.max(max, value)];
  }, [minimumBar, redraw.valueDomain[1]]);
}

export const frameWidth = 416;

interface PlotLayout {
  bounds: Rect;
  height: number;
  bars: Rect[];
  source: { scale: number; inset: number } | null;
  direction: number;
}

function acceptsPlot({ plot, bars, baseline, orientation }: Overlay, image: ImageInfo, direction: number): boolean {
  if (!plot || plot.width <= 0 || plot.height <= 0 || plot.x < 0 || plot.y < 0 ||
      plot.x + plot.width > image.width || plot.y + plot.height > image.height) return false;
  const horizontal = orientation === 'horizontal';
  const near = horizontal ? plot.x : plot.y;
  const far = near + (horizontal ? plot.width : plot.height);
  // The detected bar edge and the axis rail can differ by a pixel or two.
  const tolerance = 2;
  return Math.abs(baseline - (direction > 0 ? near : far)) <= tolerance && bars.every(({ rect }) =>
    rect.x >= plot.x - tolerance && rect.y >= plot.y - tolerance &&
    rect.x + rect.width <= plot.x + plot.width + tolerance &&
    rect.y + rect.height <= plot.y + plot.height + tolerance);
}

export function plotLayout(overlay: Overlay, image: ImageInfo): PlotLayout {
  const { bars, orientation, baseline, plot } = overlay;
  const horizontal = orientation === 'horizontal';
  const direction = Math.sign(bars.find(({ tip }) => tip !== baseline)!.tip - baseline);
  if (plot && acceptsPlot(overlay, image, direction)) {
    const leftGutter = horizontal ? 18 : 44;
    const rightGutter = 14;
    const plotRight = plot.x + plot.width;
    const scale = Math.min(frameWidth / image.width, 360 / image.height,
      (frameWidth - leftGutter) / (image.width - plot.x),
      (frameWidth - rightGutter) / plotRight,
      (frameWidth - leftGutter - rightGutter) / plot.width);
    const spare = frameWidth - image.width * scale;
    const inset = Math.max(0, leftGutter - plot.x * scale,
      Math.min(spare / 2, frameWidth - rightGutter - plotRight * scale));
    const project = ({ x, y, width, height }: Rect) =>
      ({ x: inset + x * scale, y: y * scale, width: width * scale, height: height * scale });
    const bounds = project(plot);
    // Use the measured bar baseline even where it sits just beside the visible rail.
    const baselinePosition = (horizontal ? inset : 0) + baseline * scale;
    if (horizontal) {
      if (direction < 0) bounds.width = baselinePosition - bounds.x;
      else { bounds.width += bounds.x - baselinePosition; bounds.x = baselinePosition; }
    } else {
      if (direction < 0) bounds.height = baselinePosition - bounds.y;
      else { bounds.height += bounds.y - baselinePosition; bounds.y = baselinePosition; }
    }
    const height = Math.max(image.height * scale, bounds.y + bounds.height + (horizontal ? 28 : 8));
    return { bounds, height, bars: bars.map(({ rect }) => project(rect)), source: { scale, inset }, direction };
  }

  const bounds = horizontal ? { x: 24, y: 16, width: 374, height: 212 } : { x: 53, y: 26, width: 347, height: 204 };
  const crossStart = (rect: Rect) => horizontal ? rect.y : rect.x;
  const breadth = (rect: Rect) => horizontal ? rect.height : rect.width;
  const first = Math.min(...bars.map(({ rect }) => crossStart(rect)));
  const last = Math.max(...bars.map(({ rect }) => crossStart(rect) + breadth(rect)));
  const scale = breadth(bounds) * .88 / (last - first);
  const inset = crossStart(bounds) + breadth(bounds) * .06;
  return {
    bounds, height: 256, source: null, direction,
    bars: bars.map(({ rect }) => horizontal
      ? { ...rect, y: inset + (rect.y - first) * scale, height: rect.height * scale }
      : { ...rect, x: inset + (rect.x - first) * scale, width: rect.width * scale }),
  };
}

export function redrawColours(bars: Overlay['bars'], image: HTMLImageElement): (Colour | null)[] {
  const context = bars.some(({ colour }) => !colour) && image.complete && image.naturalWidth > 0
    ? document.createElement('canvas').getContext('2d', { willReadFrequently: true }) : null;
  return bars.map(({ colour, rect }) => {
    if (colour || !context) return redrawColour(colour);
    const { x, y, width, height } = rect;
    // Sample the interior of hand-marked bars, since the detector has no colour for them.
    context.clearRect(0, 0, 1, 1);
    context.drawImage(image, x + width / 4, y + height / 4, width / 2, height / 2, 0, 0, 1, 1);
    const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
    const mix = (channel: number) => Math.round(255 - (255 - channel) * alpha / 255);
    return redrawColour([mix(r), mix(g), mix(b)]);
  });
}

function contrastWithWhite(colour: Colour): number {
  const [r, g, b] = colour.map((channel) => {
    const srgb = channel / 255;
    return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
  });
  return 1.05 / (.2126 * r + .7152 * g + .0722 * b + .05);
}

export function contrastingColour(colour: Colour | null): Colour | null {
  return colour && contrastWithWhite(colour) >= 3 ? colour : null;
}

// Almost white says nothing about the original bar, so the key colour is used instead.
export function redrawColour(colour: Colour | null): Colour | null {
  return colour && contrastWithWhite(colour) >= 1.25 ? colour : null;
}

function valueMark(
  rect: Rect, value: string, horizontal: boolean, direction: number, frameHeight: number, original: boolean,
): SVGGElement {
  const { x, y, width, height } = rect;
  const labelWidth = Math.max(16, Math.min(value.length * 10, horizontal ? 84 : width));
  const boxWidth = labelWidth + 8;
  const tip = horizontal ? x + (direction > 0 ? width : 0) : y + (direction > 0 ? height : 0);
  const onBar = original && (horizontal ? width >= boxWidth + 6 : height >= 26);
  const offset = (onBar ? -1 : 1) * direction * (horizontal ? boxWidth / 2 + 4 : 14);
  const centerX = horizontal ? tip + offset : x + width / 2;
  const centerY = horizontal ? y + height / 2 : tip + offset;
  const labelX = Math.max(boxWidth / 2 + 2, Math.min(frameWidth - boxWidth / 2 - 2, centerX));
  const labelY = Math.max(11, Math.min(frameHeight - 11, centerY));
  const mark = svg('g', { class: 'bar-reading' });
  if (original) mark.append(svg('rect', {
    x: labelX - boxWidth / 2, y: labelY - 10, width: boxWidth, height: 20, rx: 2, class: 'value-ground',
  }));
  mark.append(svg('text', {
    x: labelX, y: labelY + 5.5, class: 'plot-value', 'text-anchor': 'middle',
    ...(value.length * 10 > labelWidth ? { textLength: labelWidth, lengthAdjust: 'spacingAndGlyphs' } : {}),
  }, value));
  return mark;
}

export function drawOriginal(
  target: SVGSVGElement, image: ImageInfo, bars: Overlay['bars'], horizontal: boolean,
  analysis?: Analysis,
): void {
  const scale = frameWidth / image.width;
  const height = image.height * scale;
  target.setAttribute('viewBox', `0 0 ${frameWidth} ${height}`);
  const values: SVGElement[] = [];
  const outlines = bars.map(({ rect, tip }, index) => {
    const { x, y, width, height: barHeight } = rect;
    const box = { x: x * scale, y: y * scale, width: width * scale, height: barHeight * scale };
    const bar = analysis?.redraw.bars[index];
    if (bar && analysis) {
      const direction = Math.sign(tip - analysis.overlay.baseline);
      const value = calibratedLabel(bar.value, analysis.calibration.slope);
      values.push(valueMark(box, value, horizontal, direction, height, true));
    }
    return svg('rect', box);
  });
  const halo = svg('g', { class: 'measured-halo' });
  halo.append(...outlines.map((outline) => outline.cloneNode()));
  const marks = svg('g', { class: 'measured-outline' });
  marks.append(...outlines);
  target.replaceChildren(halo, marks, ...values);
}

export function drawPlot(
  target: SVGSVGElement, analysis: Analysis, comparison: Comparison, extent: [number, number],
  layout: PlotLayout, colours: readonly (Colour | null)[],
): void {
  const { axisStart, lengths } = comparison;
  const horizontal = analysis.redraw.orientation === 'horizontal';
  const { bounds: { x: left, y: top, width, height }, direction } = layout;
  const right = left + width;
  const bottom = top + height;
  const [min, max] = extent;
  const slope = Math.abs(analysis.calibration.slope);
  const reversed = axisStart === comparison.originalStart && analysis.redraw.valueDomain[1] <= axisStart;
  const low = !reversed && lengths.some((length) => length !== null && length < 0) ? min - axisStart : 0;
  const detectedSpan = (horizontal ? width : height) / (layout.source?.scale ?? 1) * slope;
  const spanAtOriginal = layout.source ? detectedSpan : 0;
  const high = reversed ? Math.max(axisStart - min, spanAtOriginal)
    : Math.max(0, max - axisStart, comparison.originalStart + spanAtOriginal - axisStart);
  const span = high - low;
  const position = (units: number) => {
    const fraction = Math.max(0, Math.min(1, (units - low) / span));
    const progress = direction > 0 ? fraction : 1 - fraction;
    return horizontal ? left + progress * width : top + progress * height;
  };
  const axisLabel = (value: number) => calibratedLabel(value, analysis.calibration.slope);
  const valueText = analysis.redraw.bars.map(({ value }) => axisLabel(value));

  target.setAttribute('viewBox', `0 0 ${frameWidth} ${layout.height}`);
  target.setAttribute('aria-label', `Redrawn chart. Starts at ${axisLabel(axisStart)}. Bar values: ${valueText.join(', ')}.`);
  const marks: SVGElement[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number, kind: string) =>
    svg('line', { x1, y1, x2, y2, class: kind });
  const tickLabel = (x: number, y: number, value: string, anchor: string, maxWidth: number) =>
    svg('text', { x, y, class: 'plot-tick', 'text-anchor': anchor,
      ...(value.length * 8 > maxWidth ? { textLength: maxWidth, lengthAdjust: 'spacingAndGlyphs' } : {}),
    }, value);

  const magnitude = 10 ** Math.floor(Math.log10(span / 3));
  const step = [1, 2, 5, 10].map((multiple) => multiple * magnitude).find((step) => span / step <= 4);
  const ticks = [0];
  if (step && Number.isFinite(step)) {
    const next = Math.ceil((reversed ? axisStart - high : axisStart + low) / step);
    for (let offset = 0; offset < 6; offset++) {
      const tick = (next + offset) * step;
      const units = reversed ? axisStart - tick : tick - axisStart;
      if (units >= low - step * 1e-9 && units <= high + step * 1e-9 && Math.abs(units) >= step * 0.4) {
        ticks.push(units);
      }
    }
  }
  for (const [index, units] of ticks.entries()) {
    const tick = axisLabel(axisStart + (reversed ? -units : units));
    const kind = index === 0 ? 'plot-axis plot-baseline' : 'plot-grid';
    if (horizontal) {
      const x = position(units);
      marks.push(line(x, top, x, bottom, kind));
      marks.push(line(x, bottom, x, bottom + 4, 'plot-axis'));
      marks.push(tickLabel(x, bottom + 21, tick, 'middle', 36));
    } else {
      const y = position(units);
      marks.push(line(left, y, right, y, kind));
      marks.push(line(left - 4, y, left, y, 'plot-axis'));
      marks.push(tickLabel(left - 9, y + 5, tick, 'end', left - 12));
    }
  }

  const baseline = position(0);
  const values: SVGElement[] = [];
  for (const [index, length] of lengths.entries()) {
    if (length === null) continue;
    const tip = position(length * slope);
    const measured = layout.bars[index];
    const rect = horizontal
      ? { x: Math.min(baseline, tip), y: measured.y, width: Math.abs(tip - baseline), height: measured.height }
      : { x: measured.x, y: Math.min(baseline, tip), width: measured.width, height: Math.abs(tip - baseline) };
    const colour = colours[index];
    marks.push(svg('rect', {
      // A pale bar keeps its own colour and gains an outline, so both charts still match.
      ...rect, class: colour && !contrastingColour(colour) ? 'plot-bar pale-bar' : 'plot-bar', ...(colour ? { style: `--bar-fill: rgb(${colour.join(' ')})` } : {}),
    }));
    values.push(valueMark(rect, valueText[index], horizontal, Math.sign(tip - baseline) || direction, layout.height, false));
  }
  target.replaceChildren(...marks, ...values);
}
