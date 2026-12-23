import { colourDistance, median, raster } from './image.ts';
import type { AxisDetection, BarDetection, Image, Rect } from './types.ts';
import type { TickRegion } from './ocr.ts';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function components(image: Image, colours: Uint32Array, background: number, box: Box): Box[] {
  const { left, top, right, bottom } = box;
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return [];
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (colourDistance(colours[(top + y) * image.width + left + x], background) >= 78) ink[y * width + x] = 1;
    }
  }

  const glyphs: Box[] = [];
  const maxHeight = Math.max(12, Math.min(90, image.height * 0.11));
  const stack: number[] = [];
  for (let index = 0; index < ink.length; index++) {
    if (!ink[index]) continue;
    stack.push(index);
    ink[index] = 0;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    while (stack.length) {
      const pixel = stack.pop()!;
      const x = pixel % width;
      const y = (pixel - x) / width;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (let dy = Math.max(0, y - 1); dy <= Math.min(height - 1, y + 1); dy++) {
        for (let dx = Math.max(0, x - 1); dx <= Math.min(width - 1, x + 1); dx++) {
          const next = dy * width + dx;
          if (ink[next]) {
            ink[next] = 0;
            stack.push(next);
          }
        }
      }
    }
    if (y1 - y0 + 1 <= maxHeight && x1 - x0 + 1 <= maxHeight * 1.8) {
      glyphs.push({ left: left + x0, top: top + y0, right: left + x1 + 1, bottom: top + y1 + 1 });
    }
  }
  return glyphs;
}

function boxHeight(box: Box): number {
  return box.bottom - box.top;
}

function combine(first: Box, second: Box): Box {
  return {
    left: Math.min(first.left, second.left), top: Math.min(first.top, second.top),
    right: Math.max(first.right, second.right), bottom: Math.max(first.bottom, second.bottom),
  };
}

function words(glyphs: Box[]): Box[][] {
  const lines: { box: Box; glyphs: Box[] }[] = [];
  for (const glyph of glyphs.sort((a, b) => a.top - b.top || a.left - b.left)) {
    const line = lines.at(-1);
    const gap = line ? Math.max(1, Math.floor(boxHeight(line.box) * 0.12)) : 0;
    if (line && glyph.top <= line.box.bottom + gap) {
      line.box = combine(line.box, glyph);
      line.glyphs.push(glyph);
    } else {
      lines.push({ box: glyph, glyphs: [glyph] });
    }
  }
  return lines.map((line) => {
    const result: Box[] = [];
    const gap = Math.max(2, Math.round(boxHeight(line.box) * 0.34));
    for (const glyph of line.glyphs.sort((a, b) => a.left - b.left)) {
      const previous = result.at(-1);
      if (previous && glyph.left - previous.right <= gap) result[result.length - 1] = combine(previous, glyph);
      else result.push(glyph);
    }
    return result;
  });
}

function region(box: Box, image: Image): Rect {
  const x = Math.max(0, box.left - 2);
  const y = Math.max(0, box.top - 2);
  return { x, y, width: Math.min(image.width, box.right + 2) - x, height: Math.min(image.height, box.bottom + 2) - y };
}

export interface MarginLabels {
  ticks: TickRegion[];
  scaleNote?: Rect;
}

function leftEdge(image: Image, colours: Uint32Array, background: number, axis: AxisDetection, limit: number): number {
  const { plot } = axis;
  const first = Math.max(0, plot.y);
  const last = Math.min(image.height, axis.baseline);
  let edge = Math.min(limit, plot.x);
  let best = (last - first) * 0.7;
  for (let x = Math.max(0, plot.x - 4); x < limit && x < image.width; x++) {
    let support = 0;
    for (let y = first; y < last; y++) {
      // A long spine can mark the left edge even when bars touch its inside.
      const colour = colours[y * image.width + x];
      const red = colour >>> 16;
      const green = (colour >>> 8) & 255;
      const blue = colour & 255;
      if (Math.max(red, green, blue) - Math.min(red, green, blue) <= 34 &&
          colourDistance(colour, background) >= 78 &&
          (x === 0 || colourDistance(colours[y * image.width + x - 1], background) < 78)) support++;
    }
    if (support > best) {
      best = support;
      edge = x;
    }
  }
  return edge;
}

function verticalLabels(glyphs: Box[], right: number, isText: (word: Box) => boolean): Box[] {
  const candidates = words(glyphs).flatMap((line) => line.filter(isText).slice(-1))
    .filter((word) => word.right >= right - Math.max(boxHeight(word) * 2.3, 12));
  let labels: Box[] = [];
  // The numbers on a vertical axis typically share a right edge and font size.
  for (const anchor of candidates) {
    const family = candidates.filter((word) =>
      Math.abs(word.right - anchor.right) <= Math.max(2, boxHeight(anchor) * 0.22) &&
      Math.abs(boxHeight(word) - boxHeight(anchor)) <= Math.max(2, boxHeight(anchor) * 0.4));
    if (family.length > labels.length || (family.length === labels.length && anchor.right > (labels[0]?.right ?? 0))) labels = family;
  }
  return labels;
}

function separateVerticalTitle(glyphs: Box[], right: number, isText: (word: Box) => boolean): Box[] | undefined {
  const across = [...glyphs].sort((a, b) => a.left - b.left);
  let edge = 0;
  const gutters: { index: number; width: number }[] = [];
  for (const [index, glyph] of across.entries()) {
    if (index >= 3 && index <= across.length - 3 && glyph.left - edge >= 2) {
      gutters.push({ index, width: glyph.left - edge });
    }
    edge = Math.max(edge, glyph.right);
  }
  for (const { index } of gutters.sort((a, b) => b.width - a.width).slice(0, 8)) {
    const labels = verticalLabels(across.slice(index), right, isText);
    if (labels.length < 3) continue;
    // A rotated title puts ink between the tick rows. A detached minus sign,
    // currency symbol or leading digit remains aligned with a tick row.
    const font = median(labels.map(boxHeight));
    const between = across.slice(0, index).filter((glyph) => {
      const centre = (glyph.top + glyph.bottom) / 2;
      return centre > labels[0].top && centre < labels.at(-1)!.bottom &&
        labels.every((label) => centre < label.top - font * 0.3 || centre > label.bottom + font * 0.3);
    });
    if (between.length >= 3) return labels;
  }
}

/** Find label ink in the usual left/bottom value-axis margin before reading its text. */
export function marginLabels(image: Image, axis: AxisDetection, bars: BarDetection | null): MarginLabels {
  const { colours, background } = raster(image);
  const { plot } = axis;
  const vertical = axis.orientation === 'vertical';
  const bottom = plot.y + plot.height;
  const box = vertical ? {
    left: 0, top: 0,
    right: leftEdge(image, colours, background, axis, bars ? Math.min(...bars.bars.map(({ rect }) => rect.x)) : plot.x),
    bottom: Math.min(image.height, Math.ceil(Math.max(bottom, axis.baseline) + image.height * 0.035)),
  } : {
    left: Math.max(0, Math.floor(axis.baseline - image.width * 0.12)),
    top: bars ? Math.max(...bars.bars.map(({ rect }) => rect.y + rect.height)) : bottom,
    right: image.width, bottom: image.height,
  };
  const glyphs = components(image, colours, background, box);
  const isText = (word: Box) => boxHeight(word) >= 4 && word.right - word.left >= Math.max(2, boxHeight(word) * 0.26);
  let labels: Box[] = [];
  let note: Box | undefined;
  if (vertical) {
    labels = verticalLabels(glyphs, box.right, isText);
    const separated = separateVerticalTitle(glyphs, box.right, isText);
    if (separated && separated.length >= labels.length) labels = separated;
    if (labels.length >= 2) {
      const font = median(labels.map(boxHeight));
      const right = median(labels.map((word) => word.right));
      const left = box.right >= right && box.right - right <= font * 2 ? box.right : right + Math.ceil(font * 0.5);
      const top = Math.min(plot.y, labels[0].top);
      // Matplotlib places an axis-wide scale note just above the top-left plot corner.
      const noteArea = {
        left: Math.max(0, left - Math.ceil(font * 0.75)), right: Math.min(image.width, left + Math.ceil(font * 14)),
        top: Math.max(0, top - Math.ceil(font * 3.5)), bottom: Math.max(0, Math.min(labels[0].top - 1, plot.y + Math.ceil(font * 0.35))),
      };
      note = words(components(image, colours, background, noteArea)).flat().find((word) =>
        isText(word) && Math.abs(word.left - left) <= Math.max(3, font * 0.7) && word.right - word.left >= font);
    }
  } else {
    const candidates = words(glyphs).map((line) => line.filter(isText));
    // Value labels form the first row of separated text below the plot.
    const spread = candidates.filter((line) => line.length >= 3 &&
      line.at(-1)!.right - line[0].left >= plot.width * 0.4);
    const font = Math.max(0, ...spread.map((line) => median(line.map(boxHeight))));
    const position = candidates.findIndex((line) => spread.includes(line) && median(line.map(boxHeight)) >= font * 0.7);
    if (position >= 0) {
      const line = candidates[position];
      const font = median(line.map(boxHeight));
      labels = line.filter((word) => Math.abs(boxHeight(word) - font) <= Math.max(2, font * 0.4));
      const last = labels.at(-1) ?? line.at(-1)!;
      note = candidates.slice(position + 1, position + 3).flat().find((word) => boxHeight(word) >= font * 0.6 &&
        word.left >= Math.max(plot.x + plot.width * 0.72, last.left - font * 5) &&
        word.top >= last.bottom + Math.max(1, font * 0.24) && word.bottom - last.bottom <= font * 4 &&
        (Math.abs(word.right - plot.x - plot.width) <= font * 2 || word.right >= last.right - font));
    }
  }

  const ticks = labels.length < 2 ? [] : labels.slice(0, 64).map((label) => {
    const pixel = vertical ? (label.top + label.bottom) / 2 : (label.left + label.right) / 2;
    return { pixel, region: region(label, image) };
  });
  return { ticks, ...(note ? { scaleNote: region(note, image) } : {}) };
}
