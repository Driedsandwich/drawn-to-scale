import { channels, colourDistance, median, raster } from './image.ts';
import type { AxisDetection, AxisTick, BarDetection, Image, Orientation, Rect } from './types.ts';

interface Span {
  start: number;
  end: number;
  colour: number;
}

interface View {
  across: number;
  down: number;
  read: (row: number, column: number) => number;
}

interface Block extends Span {
  top: number;
  bottom: number;
  coverage: number;
}

interface Rail extends Span {
  pixel: number;
  coverage: number;
}

function view(image: Image, colours: Uint32Array, transposed: boolean): View {
  return transposed
    ? { across: image.height, down: image.width, read: (x, y) => colours[y * image.width + x] }
    : { across: image.width, down: image.height, read: (y, x) => colours[y * image.width + x] };
}

function rowSpans(scan: View, row: number, background: number, minimum: number, bridge = false): Span[] {
  const spans: Span[] = [];
  for (let column = 0; column < scan.across;) {
    const colour = scan.read(row, column);
    if (colourDistance(colour, background) < 32) {
      column++;
      continue;
    }
    const start = column++;
    let joined = false;
    while (column < scan.across) {
      const next = scan.read(row, column);
      if (colourDistance(next, colour) > 34 || colourDistance(next, background) < 32) {
        if (!bridge || column - start < minimum || colourDistance(next, background) < 32) break;
        // A thin overlaid grid can bisect a bar's fill into two otherwise matching runs.
        let resume = column;
        while (resume < Math.min(scan.across, column + 5) &&
            colourDistance(scan.read(row, resume), colour) > 34 &&
            colourDistance(scan.read(row, resume), background) >= 32) resume++;
        if (resume + minimum > scan.across || resume >= column + 5 ||
            colourDistance(scan.read(row, resume), colour) > 34 ||
            colourDistance(scan.read(row, resume + minimum - 1), colour) > 34) break;
        const middle = Math.floor((column + resume - 1) / 2);
        const continues = (otherRow: number) => otherRow >= 0 && otherRow < scan.down &&
          colourDistance(scan.read(otherRow, middle), background) >= 32 &&
          colourDistance(scan.read(otherRow, middle), colour) > 34;
        if (!continues(row - 1) && !continues(row + 1)) break;
        joined = true;
        column = resume;
      }
      column++;
    }
    if (column - start >= minimum) {
      spans.push({ start, end: column, colour: joined ? colour : scan.read(row, Math.floor((start + column - 1) / 2)) });
    }
  }
  return spans;
}

interface Track {
  rows: Span[];
  top: number;
  last: number;
}

function extend(scan: View, background: number, start: number, end: number, colour: number,
  from: number, direction: -1 | 1): number {
  const inset = Math.floor((end - start) / 4);
  const left = Math.floor(start + inset);
  const right = Math.ceil(end - inset);
  const required = Math.ceil((right - left) * 0.62);
  let edge = from;
  for (let row = from + direction; row >= 0 && row < scan.down && Math.abs(row - edge) <= 5; row += direction) {
    let matches = 0;
    for (let column = left; column < right; column++) {
      const sample = scan.read(row, column);
      if (colourDistance(sample, colour) <= 49 && colourDistance(sample, background) >= 37) matches++;
    }
    if (matches >= required) edge = row;
  }
  return edge;
}

function blocks(scan: View, background: number, bridge: boolean): Block[] {
  const result: Block[] = [];
  let tracks: Track[] = [];
  function finish(track: Track): void {
    const { rows, top, last } = track;
    const depth = last + 1 - top;
    if (depth < 9 || rows.length / depth < 0.78) return;
    const start = median(rows.map((span) => span.start));
    const end = median(rows.map((span) => span.end));
    if (end - start < 5 || (end - start) * depth < 90 || end - start > scan.across * 0.8) return;
    const edgeOverlap = rows.reduce((sum, span) =>
      sum + Math.max(0, Math.min(span.end, end) - Math.max(span.start, start)), 0);
    const coverage = edgeOverlap / ((end - start) * depth);
    if (coverage < 0.73) return;
    const colour = rows[Math.floor(rows.length / 2)].colour;
    const outerTop = extend(scan, background, start, end, colour, top, -1);
    const outerBottom = extend(scan, background, start, end, colour, last, 1) + 1;
    result.push({ start, end, colour, top: outerTop, bottom: outerBottom, coverage });
  }

  for (let row = 0; row < scan.down; row++) {
    const active: Track[] = [];
    const byStart = new Map<number, Track[]>();
    for (const track of tracks) {
      if (row - track.last > 6) {
        finish(track);
        continue;
      }
      active.push(track);
      const start = track.rows.at(-1)!.start;
      const list = byStart.get(start) ?? [];
      list.push(track);
      byStart.set(start, list);
    }
    for (const span of rowSpans(scan, row, background, 5, bridge)) {
      let match: Track | undefined;
      let best = Infinity;
      for (let key = span.start - 4; key <= span.start + 4; key++) {
        for (const track of byStart.get(key) ?? []) {
          const previous = track.rows.at(-1)!;
          const distance = Math.abs(key - span.start) + Math.abs(previous.end - span.end);
          if (track.last < row && Math.abs(previous.end - span.end) <= 4 &&
              distance < best && colourDistance(previous.colour, span.colour) <= 42) {
            best = distance;
            match = track;
          }
        }
      }
      if (match) {
        match.rows.push(span);
        match.last = row;
      } else {
        active.push({ rows: [span], top: row, last: row });
      }
    }
    tracks = active;
  }
  tracks.forEach(finish);
  return result;
}

function rails(scan: View, background: number): Rail[] {
  const minimum = Math.max(25, scan.across * 0.24);
  const result: Rail[] = [];
  interface Band {
    length: number;
    last: Rail;
    strongest: Rail;
  }
  let bands: Band[] = [];
  function finish(band: Band): void {
    if (band.length <= 4) result.push(band.strongest);
  }

  for (let pixel = 0; pixel < scan.down; pixel++) {
    const groups: Array<Span & { ink: number; longest: Span }> = [];
    for (const span of rowSpans(scan, pixel, background, 5)) {
      const length = span.end - span.start;
      const group = groups.find((item) => colourDistance(item.colour, span.colour) <= 24);
      if (group) {
        group.end = span.end;
        group.ink += length;
        if (length > group.longest.end - group.longest.start) group.longest = span;
      } else if (groups.length < 16) {
        groups.push({ ...span, ink: length, longest: span });
      }
    }
    const next: Band[] = [];
    for (const group of groups) {
      const longest = group.longest.end - group.longest.start;
      // Discard isolated glyphs near an otherwise continuous rail.
      const trim = longest >= minimum && group.ink - longest <= Math.min(24, longest * 0.15);
      const { start, end, colour } = trim ? group.longest : group;
      const ink = trim ? longest : group.ink;
      const coverage = ink / (end - start);
      if (end - start < minimum || ink < minimum * 0.45 || coverage < 0.19) continue;
      const rail = { start, end, colour, pixel, coverage };
      const previous = bands.find((band) => {
        const prior = band.last;
        return prior.pixel < pixel && colourDistance(prior.colour, colour) <= 25 &&
          Math.min(prior.end, end) - Math.max(prior.start, start) >= 0.7 * Math.min(prior.end - prior.start, end - start);
      });
      if (previous) {
        previous.length++;
        previous.last = rail;
        if (rail.coverage > previous.strongest.coverage) previous.strongest = rail;
        next.push(previous);
      } else {
        next.push({ length: 1, last: rail, strongest: rail });
      }
    }
    for (const band of bands) {
      if (band.last.pixel < pixel) finish(band);
    }
    bands = next;
  }
  bands.forEach(finish);
  // Cap the line-family search on images full of unrelated straight edges.
  const strength = (rail: Rail) => (rail.end - rail.start) * rail.coverage;
  return result.sort((a, b) => strength(b) - strength(a)).slice(0, 160)
    .sort((a, b) => a.pixel - b.pixel);
}

interface BarGroup {
  baseline: number;
  bars: Block[];
  score: number;
  regular: boolean;
}

function findGroup(scan: View, background: number, transposed: boolean, axisRails: Rail[], bridge: boolean): BarGroup | undefined {
  const candidates = blocks(scan, background, bridge);
  const endpoints = new Map<number, Block[]>();
  for (const block of candidates) {
    for (const edge of [block.top, block.bottom]) {
      const list = endpoints.get(edge) ?? [];
      list.push(block);
      endpoints.set(edge, list);
    }
  }
  let best: BarGroup | undefined;
  for (const edge of endpoints.keys()) {
    const nearby: Block[] = [];
    for (let offset = -2; offset <= 2; offset++) nearby.push(...(endpoints.get(edge + offset) ?? []));
    if (nearby.length < 2) continue;
    const byWidth = [...nearby].sort((a, b) => a.end - a.start - (b.end - b.start));
    for (let first = 0; first < byWidth.length - 1; first++) {
      const width = byWidth[first].end - byWidth[first].start;
      if (first > 0 && width === byWidth[first - 1].end - byWidth[first - 1].start) continue;
      const aligned = byWidth.slice(first).filter((bar) => bar.end - bar.start <= width * 1.75 + 1)
        .sort((a, b) => a.start - b.start || (b.bottom - b.top) - (a.bottom - a.top));
      const bars: Block[] = [];
      for (const bar of aligned) {
        const previous = bars.at(-1);
        if (!previous || bar.start >= previous.end - 1) bars.push(bar);
      }
      if (bars.length < 2) continue;
      const span = bars.at(-1)!.end - bars[0].start;
      if (span < Math.max(18, scan.across * 0.13)) continue;
      const averageArea = bars.reduce((sum, bar) =>
        sum + (bar.end - bar.start) * (bar.bottom - bar.top) * bar.coverage, 0) / bars.length;
      if (averageArea < Math.max(105, scan.across * scan.down * 0.001)) continue;
      const gaps = bars.slice(1).map((bar, index) => (bar.start + bar.end - bars[index].start - bars[index].end) / 2);
      const pitch = median(gaps);
      const regularity = gaps.filter((gap) => Math.abs(gap - pitch) <= Math.max(2, pitch * 0.13)).length / gaps.length;
      const edges = bars.map((bar) => Math.abs(bar.top - edge) < Math.abs(bar.bottom - edge) ? bar.top : bar.bottom);
      const center = median(edges);
      const rail = axisRails.filter((line) => Math.abs(line.pixel - center) <= 3 &&
          line.start <= bars[0].start + 3 && line.end >= bars.at(-1)!.end - 3)
        .sort((a, b) => Math.abs(a.pixel - center) - Math.abs(b.pixel - center) || b.coverage - a.coverage)[0];
      const conventional = edges.filter((end, index) => end === (transposed ? bars[index].top : bars[index].bottom));
      const alignment = edges.reduce((sum, end) => sum + Math.abs(end - center), 0) / edges.length;
      const railMatchesFill = rail && bars.some((bar) => colourDistance(bar.colour, rail.colour) <= 32);
      const support = rail && !railMatchesFill &&
        (rail.start < bars[0].start - 5 && rail.end > bars.at(-1)!.end + 5 ? 14 : 2);
      const score = bars.length * 5 + regularity * 2 + Math.log1p(averageArea) +
        span / scan.across + (support || 0) + conventional.length / bars.length * 0.7 - alignment;
      const baseline = rail && !railMatchesFill ? rail.pixel : center;
      const regular = regularity === 1;
      if (best && Math.abs(best.baseline - baseline) <= 3) {
        // A shorter rail can support an interior subset of a regularly spaced group.
        if (best.regular && best.bars.length > bars.length && bars.every((bar) => best!.bars.includes(bar))) continue;
        if (regular && bars.length > best.bars.length && best.bars.every((bar) => bars.includes(bar))) {
          best = { baseline, bars, score: Math.max(best.score, score), regular };
          continue;
        }
      }
      if (!best || score > best.score) best = { baseline, bars, score, regular };
    }
  }
  return best;
}

const blockCentre = ({ start, end }: Block) => (start + end) / 2;
const blockWidth = ({ start, end }: Span) => end - start;
const matchingEdges = (first: Span, second: Span) =>
  Math.abs(first.start - second.start) <= 3 && Math.abs(first.end - second.end) <= 3;

function alignedFill(scan: View, row: number, bar: Block, background: number): number | undefined {
  if (row < 0 || row >= scan.down) return;
  const colour = scan.read(row, Math.floor(blockCentre(bar)));
  if (colourDistance(colour, background) < 37) return;
  const matches = (column: number) => colourDistance(scan.read(row, column), colour) <= 34;
  let start = Math.round(bar.start);
  let end = Math.round(bar.end);
  while (start > Math.max(0, bar.start - 4) && matches(start - 1)) start--;
  while (end < Math.min(scan.across, bar.end + 4) && matches(end)) end++;
  while (start < end && !matches(start)) start++;
  while (end > start && !matches(end - 1)) end--;
  if (!matchingEdges(bar, { start, end, colour })) return;
  let covered = 0;
  for (let column = start; column < end; column++) if (matches(column)) covered++;
  if (covered >= (end - start) * 0.8) return colour;
}

function inspectTip(scan: View, bar: Block, baseline: number, background: number): boolean {
  const upwards = Math.abs(bar.top - baseline) > Math.abs(bar.bottom - baseline);
  const direction = upwards ? -1 : 1;
  const textHeight = Math.max(12, Math.min(24, Math.round(blockWidth(bar) * 0.3)));
  let edge = Math.round(upwards ? bar.top : bar.bottom - 1);
  for (let gap = 0; gap <= textHeight; gap++) {
    const row = edge + direction * (gap + 1);
    const colour = alignedFill(scan, row, bar, background);
    if (colour === undefined) continue;
    const sameFill = colourDistance(colour, bar.colour) <= 42;
    if (!sameFill && gap > 3) continue;
    // Require a solid band. A thin outline, text strokes or a gridline do not
    // establish another fill. Stack colours must also differ from the side border.
    const rows = sameFill ? 3 : 4;
    const continues = Array.from({ length: rows - 1 }, (_, index) => {
      const next = alignedFill(scan, row + direction * (index + 1), bar, background);
      return next !== undefined && colourDistance(next, colour) <= 37;
    }).every(Boolean);
    if (!continues) continue;
    if (!sameFill) {
      const middle = Math.floor((bar.top + bar.bottom) / 2);
      const isBorder = [Math.round(bar.start) - 1, Math.round(bar.end)].every((column) => column >= 0 && column < scan.across &&
        colourDistance(colour, scan.read(middle, column)) <= 34);
      if (!isBorder) return true;
      continue;
    }
    edge = extend(scan, background, bar.start, bar.end, bar.colour, row + direction * (rows - 1), direction);
    if (upwards) bar.top = edge;
    else bar.bottom = edge + 1;
    gap = -1;
  }
  return false;
}

function recoverShortBars(scan: View, group: BarGroup, background: number): boolean {
  const { bars, baseline } = group;
  const pointsUp = (bar: Block) => Math.abs(bar.top - baseline) > Math.abs(bar.bottom - baseline);
  const upwards = pointsUp(bars[0]);
  if (bars.some((bar) => pointsUp(bar) !== upwards)) return false;
  const direction = upwards ? -1 : 1;
  const firstRow = Math.round(baseline) - (upwards ? 1 : 0);
  const width = median(bars.map(blockWidth));
  const nearBaseline: Block[] = [];
  for (let offset = 0; offset <= 4; offset++) {
    const row = firstRow + direction * offset;
    if (row < 0 || row >= scan.down) continue;
    for (const span of rowSpans(scan, row, background, Math.max(5, Math.floor(width * 0.65)))) {
      if (Math.abs(blockWidth(span) - width) > width * 0.25 + 1 ||
          !bars.some((bar) => colourDistance(bar.colour, span.colour) <= 34) ||
          bars.some((bar) => span.start < bar.end - 1 && span.end > bar.start + 1) ||
          nearBaseline.some((bar) => matchingEdges(bar, span))) continue;

      const bar = { ...span, top: row, bottom: row + 1, coverage: 1 };
      const maximum = Math.max(12, Math.ceil(90 / blockWidth(bar)));
      let end = row;
      while (Math.abs(end - row) < maximum) {
        const next = alignedFill(scan, end + direction, bar, background);
        if (next === undefined || colourDistance(next, bar.colour) > 37) break;
        end += direction;
      }
      bar.top = Math.min(row, end);
      bar.bottom = Math.max(row, end) + 1;
      nearBaseline.push(bar);
    }
  }

  const positions = bars.map(blockCentre);
  const gaps = positions.slice(1).map((centre, index) => centre - positions[index]);
  const ordinaryPitch = median(gaps);
  const fit = (distance: number, pitch: number) =>
    Math.abs(distance - Math.round(distance / pitch) * pitch) <= Math.max(2, pitch * 0.06);
  let missing = false;
  for (const candidate of nearBaseline) {
    const centre = blockCentre(candidate);
    const distances = positions.map((position) => Math.abs(position - centre)).sort((a, b) => a - b);
    const pitch = [ordinaryPitch, distances[0]].find((step) => step >= width - 1 &&
      distances[0] <= step * 1.1 && distances.every((distance) => fit(distance, step)));
    if (pitch === undefined) continue;
    const length = candidate.bottom - candidate.top;
    const offset = Math.abs((upwards ? candidate.bottom : candidate.top) - baseline);
    if (length < 3 || length > Math.max(12, Math.ceil(90 / blockWidth(candidate))) || offset > 2) {
      missing = true;
    } else if (!bars.some((bar) => candidate.start < bar.end - 1 && candidate.end > bar.start + 1)) {
      bars.push(candidate);
    }
  }
  bars.sort((a, b) => a.start - b.start);
  const foundGaps = bars.slice(1).map((bar, index) => blockCentre(bar) - blockCentre(bars[index]));
  // A repeated pitch can expose a vacant interior slot even when its fill is invisible.
  const pitch = Math.min(...foundGaps);
  return missing || (foundGaps.filter((gap) => Math.abs(gap - pitch) <= Math.max(2, pitch * 0.06)).length >= 2 &&
    foundGaps.some((gap) => gap >= pitch * 1.9) && foundGaps.every((gap) => fit(gap, pitch)));
}

function toDetection(group: BarGroup, orientation: Orientation, scan: View, background: number): BarDetection {
  const { baseline } = group;
  const missing = recoverShortBars(scan, group, background);
  const stacked = group.bars.map((bar) => inspectTip(scan, bar, baseline, background)).some(Boolean);
  const issue = stacked ? 'stacked-bars' : missing ? 'possible-missing-bars' : undefined;
  return {
    orientation,
    baseline,
    ...(issue ? { issue } : {}),
    bars: group.bars.map((bar) => {
      const tip = Math.abs(bar.top - baseline) > Math.abs(bar.bottom - baseline) ? bar.top : bar.bottom;
      const aligned = tip === bar.top ? bar.bottom : bar.top;
      const confidence = Math.max(0, Math.min(1, bar.coverage - Math.abs(aligned - baseline) * 0.06));
      const rect = orientation === 'vertical'
        ? { x: bar.start, y: bar.top, width: bar.end - bar.start, height: bar.bottom - bar.top }
        : { x: bar.top, y: bar.start, width: bar.bottom - bar.top, height: bar.end - bar.start };
      return { rect, colour: channels(bar.colour), confidence, tip };
    }),
  };
}

function barGeometry(vertical: View, horizontal: View, background: number,
  horizontalLines: Rail[], verticalLines: Rail[], orientation?: Orientation): BarDetection | null {
  const search = (bridge: boolean) => {
    const v = orientation !== 'horizontal' ? findGroup(vertical, background, false, horizontalLines, bridge) : undefined;
    const h = orientation !== 'vertical' ? findGroup(horizontal, background, true, verticalLines, bridge) : undefined;
    if (h && (!v || h.score > v.score)) return { group: h, orientation: 'horizontal' as const };
    return v ? { group: v, orientation: 'vertical' as const } : undefined;
  };
  const detect = (group: BarGroup, direction: Orientation) =>
    toDetection(group, direction, direction === 'horizontal' ? horizontal : vertical, background);
  const initial = search(false);
  if (!initial) {
    const bridged = search(true);
    return bridged ? detect(bridged.group, bridged.orientation) : null;
  }
  const { group, orientation: direction } = initial;
  const split = group.bars.slice(1).filter((bar, index) => {
    const previous = group.bars[index];
    return bar.start - previous.end <= 4 && Math.abs(bar.top - previous.top) <= 1 &&
      Math.abs(bar.bottom - previous.bottom) <= 1 && colourDistance(bar.colour, previous.colour) <= 32;
  }).length;
  if (split >= 2) {
    const scan = direction === 'horizontal' ? horizontal : vertical;
    const rails = direction === 'horizontal' ? verticalLines : horizontalLines;
    const bridged = findGroup(scan, background, direction === 'horizontal', rails, true);
    if (bridged && bridged.bars.length === group.bars.length - split &&
        Math.abs(bridged.baseline - group.baseline) <= 3) return detect(bridged, direction);
  }
  return detect(group, direction);
}

function sameExtent(a: Rail, b: Rail): boolean {
  const tolerance = Math.max(5, (b.end - b.start) * 0.08);
  return Math.abs(a.start - b.start) <= tolerance && Math.abs(a.end - b.end) <= tolerance;
}

function railFamily(lines: Rail[], acrossMin?: number, acrossMax?: number): Rail[] {
  const eligible = lines.filter((line) => acrossMin === undefined || acrossMax === undefined ||
    (line.start <= acrossMin + 4 && line.end >= acrossMax - 4));
  let best: Rail[] = [];
  let bestScore = 0;
  for (const anchor of eligible) {
    const family = eligible.filter((line) => sameExtent(line, anchor));
    const score = family.length + anchor.coverage + (anchor.end - anchor.start) * 0.001;
    if (score > bestScore) {
      best = family;
      bestScore = score;
    }
  }
  return best;
}

function bounds(bars: BarDetection): Rect {
  const rectangles = bars.bars.map((bar) => bar.rect);
  const x = Math.min(...rectangles.map((rect) => rect.x));
  const y = Math.min(...rectangles.map((rect) => rect.y));
  const right = Math.max(...rectangles.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rectangles.map((rect) => rect.y + rect.height));
  return { x, y, width: right - x, height: bottom - y };
}

function outerTicks(scan: View, background: number, rail: number, first: number, last: number,
  outside: -1 | 1, gap = 0): number[] {
  const result: number[] = [];
  let previous = -10;
  for (let position = Math.max(0, first); position <= last && position < scan.down; position++) {
    let length = 0;
    for (let offset = 1; offset <= 9 + gap; offset++) {
      const across = rail + outside * offset;
      if (across < 0 || across >= scan.across) break;
      if (colourDistance(scan.read(position, across), background) < 32) {
        if (length === 0 && offset <= gap) continue;
        break;
      }
      length++;
    }
    if (length >= 2 && length <= 8) {
      if (position - previous > 2) result.push(position);
      previous = position;
    }
  }
  return result;
}

function panelBounds(scan: View, background: number, acrossStart: number, acrossEnd: number,
  valueStart: number, valueEnd: number) {
  if (acrossStart < 2 || acrossEnd + 1 >= scan.across) return undefined;
  const colours = new Map<number, number>();
  for (let row = valueStart; row < valueEnd; row++) {
    const left = scan.read(row, acrossStart - 2);
    const right = scan.read(row, acrossEnd + 1);
    if (colourDistance(left, background) >= 8 && colourDistance(left, right) <= 3) {
      colours.set(left, (colours.get(left) ?? 0) + 1);
    }
  }
  const best = [...colours].sort((a, b) => b[1] - a[1])[0];
  if (!best || best[1] < (valueEnd - valueStart) / 3) return undefined;

  const [colour] = best;
  const columns = new Uint32Array(scan.across);
  const rows = new Uint32Array(scan.down);
  for (let row = 0; row < scan.down; row++) {
    for (let column = 0; column < scan.across; column++) {
      if (colourDistance(scan.read(row, column), colour) <= 3) {
        rows[row]++;
        columns[column]++;
      }
    }
  }
  const enoughAcross = (count: number) => count >= Math.max(3, (acrossEnd - acrossStart) * 0.08);
  const enoughDown = (count: number) => count >= Math.max(3, (valueEnd - valueStart) * 0.15);
  const start = columns.findIndex(enoughDown);
  const end = columns.findLastIndex(enoughDown) + 1;
  const top = rows.findIndex(enoughAcross);
  const bottom = rows.findLastIndex(enoughAcross) + 1;
  if (start < 0 || top < 0 || start > acrossStart || end < acrossEnd ||
      top > valueStart || bottom < valueEnd - 2) return undefined;
  return { start, end, top, bottom, colour };
}

function panelGridlines(scan: View, panel: NonNullable<ReturnType<typeof panelBounds>>): number[] {
  const { start, end, top, bottom, colour } = panel;
  const lines: number[] = [];
  const minimum = Math.max(12, (end - start) * 0.14);
  let last = -10;
  let strongest = 0;
  for (let row = top + 3; row < bottom - 3; row++) {
    let support = 0;
    for (let column = start; column < end; column++) {
      // A gridline interrupts the panel colour on both sides. A bar edge changes only one side.
      if (colourDistance(scan.read(row, column), colour) >= 8 &&
          colourDistance(scan.read(row - 3, column), colour) <= 3 &&
          colourDistance(scan.read(row + 3, column), colour) <= 3) support++;
    }
    if (support < minimum) continue;
    if (row - last > 2) {
      lines.push(row);
      strongest = support;
    } else if (support > strongest) {
      lines[lines.length - 1] = row;
      strongest = support;
    }
    last = row;
  }
  return lines;
}

function panelAxis(image: Image, scan: View, background: number, barBounds: Rect,
  bars: BarDetection): AxisDetection | undefined {
  const vertical = bars.orientation === 'vertical';
  const panel = vertical
    ? panelBounds(scan, background, barBounds.x, barBounds.x + barBounds.width, barBounds.y, barBounds.y + barBounds.height)
    : panelBounds(scan, background, barBounds.y, barBounds.y + barBounds.height, barBounds.x, barBounds.x + barBounds.width);
  if (!panel) return undefined;
  const { start, end, top, bottom } = panel;
  const plot = vertical
    ? { x: start, y: top, width: end - start, height: bottom - top }
    : { x: top, y: start, width: bottom - top, height: end - start };
  const grid = panelGridlines(scan, panel);
  const marks = outerTicks(scan, background, vertical ? start : end - 1, top - 2, bottom + 2, vertical ? -1 : 1, 3);
  return {
    orientation: bars.orientation, plot, plotSource: 'lines',
    baseline: bars.baseline, baselineSource: 'bars',
    ticks: ticksFor(grid, marks, plot, image, bars.orientation),
    gridlines: vertical ? { horizontal: grid, vertical: [] } : { horizontal: [], vertical: grid },
  };
}

function ticksFor(grid: number[], marks: number[], plot: Rect, image: Image, orientation: Orientation): AxisTick[] {
  const both = new Set<number>();
  const items: AxisTick[] = [...grid].map((pixel) => {
    const hasMark = marks.some((mark) => Math.abs(mark - pixel) <= 2);
    if (hasMark) both.add(pixel);
    return { pixel, source: hasMark ? 'both' : 'gridline' };
  });
  for (const pixel of marks) {
    if (![...both].some((line) => Math.abs(line - pixel) <= 2)) items.push({ pixel, source: 'tick' });
  }
  items.sort((a, b) => a.pixel - b.pixel);
  return items.map((tick, index) => {
    const prior = items[index - 1]?.pixel;
    const next = items[index + 1]?.pixel;
    const extent = orientation === 'vertical' ? image.height : image.width;
    const start = Math.max(0, Math.floor(prior === undefined ? tick.pixel - 16 : (prior + tick.pixel) / 2));
    const end = Math.min(extent, Math.ceil(next === undefined ? tick.pixel + 17 : (next + tick.pixel) / 2));
    const bottom = plot.y + plot.height;
    const region = orientation === 'vertical'
      ? { x: 0, y: start, width: plot.x - 8, height: end - start }
      : { x: start, y: bottom + 8, width: end - start, height: image.height - bottom - 8 };
    return region.width > 0 && region.height > 0 ? { ...tick, labelRegion: region } : tick;
  });
}

function axisGeometry(image: Image, vertical: View, horizontal: View, background: number,
  hLines: Rail[], vLines: Rail[], bars: BarDetection | null, orientation: Orientation): AxisDetection | null {
  const barBounds = bars ? bounds(bars) : undefined;
  let hFamily = railFamily(hLines, barBounds?.x, barBounds && barBounds.x + barBounds.width);
  let vFamily = railFamily(vLines, barBounds?.y, barBounds && barBounds.y + barBounds.height);
  let hAnchor = hFamily.at(-1);
  let vAnchor = vFamily[0];
  let cornerScore = 0;
  for (const h of hLines) {
    if (bars?.orientation === 'vertical' && Math.abs(h.pixel - bars.baseline) > 3) continue;
    for (const v of vLines) {
      if (bars?.orientation === 'horizontal' && Math.abs(v.pixel - bars.baseline) > 3) continue;
      if (Math.abs(h.start - v.pixel) > 7 || Math.abs(h.pixel - v.end) > 7 ||
          h.end - v.pixel < vertical.across * 0.24 || h.pixel - v.start < horizontal.across * 0.24) continue;
      if (barBounds && (v.pixel > barBounds.x + 3 || v.start > barBounds.y + 3 ||
          h.pixel < barBounds.y + barBounds.height - 3 || h.end < barBounds.x + barBounds.width - 3)) continue;
      const score = (h.end - v.pixel) / vertical.across + (h.pixel - v.start) / horizontal.across +
        (h.coverage + v.coverage) * 0.2;
      if (score > cornerScore) {
        cornerScore = score;
        hAnchor = h;
        vAnchor = v;
      }
    }
  }
  const connected = cornerScore > 0;
  if (connected && hAnchor && vAnchor) {
    hFamily = hLines.filter((rail) => sameExtent(rail, hAnchor!));
    vFamily = vLines.filter((rail) => sameExtent(rail, vAnchor!));
  }
  if (!barBounds && !connected && hFamily.length < 3 && vFamily.length < 3) return null;

  const x = hAnchor ? (connected ? vAnchor!.pixel : hAnchor.start) : barBounds?.x ?? vFamily[0].pixel;
  const y = vAnchor ? vAnchor.start : Math.min(hFamily[0]?.pixel ?? Infinity, barBounds?.y ?? Infinity);
  const right = hAnchor ? hAnchor.end - 1 : Math.max(vFamily.at(-1)?.pixel ?? 0, barBounds ? barBounds.x + barBounds.width : 0);
  const bottom = connected ? hAnchor!.pixel : Math.max(
    hAnchor?.pixel ?? 0, vAnchor ? vAnchor.end : 0, barBounds ? barBounds.y + barBounds.height : 0);
  if (right <= x || bottom <= y) return null;
  const plot = { x, y, width: right - x, height: bottom - y };
  const acrossRails = orientation === 'vertical' ? hFamily : vFamily;
  const rail = bars
    ? acrossRails.find((line) => Math.abs(line.pixel - bars.baseline) <= 2)
    : orientation === 'vertical' ? hAnchor : vAnchor;
  const baseline = bars?.baseline ?? rail?.pixel ?? (orientation === 'vertical' ? bottom : x);
  const hGrid = hFamily.filter((line) => {
    if (orientation === 'vertical' && rail?.pixel === line.pixel) return false;
    return !(line.pixel === hAnchor?.pixel && connected);
  }).map((line) => line.pixel);
  const vGrid = vFamily.filter((line) => {
    if (orientation === 'horizontal' && rail?.pixel === line.pixel) return false;
    return !(line.pixel === vAnchor?.pixel && connected);
  }).map((line) => line.pixel);
  const marks = orientation === 'vertical'
    ? outerTicks(vertical, background, x, y, bottom, -1)
    : outerTicks(horizontal, background, bottom, x, right, 1);
  const ticks = ticksFor(orientation === 'vertical' ? hGrid : vGrid, marks, plot, image, orientation);
  if (ticks.length < 3 && bars && barBounds) {
    const panel = panelAxis(image, orientation === 'vertical' ? vertical : horizontal, background, barBounds, bars);
    if (panel && panel.ticks.length > ticks.length) return panel;
  }
  return {
    orientation, plot, plotSource: hAnchor || vAnchor ? 'lines' : 'bars',
    baseline, baselineSource: rail ? 'line' : 'bars',
    ticks,
    gridlines: { horizontal: hGrid, vertical: vGrid },
  };
}

export interface DetectionOptions {
  /** Restrict the search to an orientation when it is already known. */
  orientation?: Orientation;
}

function geometry(image: Image) {
  const { colours, background } = raster(image);
  const vertical = view(image, colours, false);
  const horizontal = view(image, colours, true);
  return { vertical, horizontal, background, hLines: rails(vertical, background), vLines: rails(horizontal, background) };
}

/** Detect the strongest group of axis-aligned, filled bars, or return null. */
export function detectBars(image: Image, options: DetectionOptions = {}): BarDetection | null {
  const { vertical, horizontal, background, hLines, vLines } = geometry(image);
  return barGeometry(vertical, horizontal, background, hLines, vLines, options.orientation);
}

/** Detect a conventional axis and grid. Set orientation for a non-bar chart when known. */
export function detectAxis(image: Image, options: DetectionOptions = {}): AxisDetection | null {
  return detectGeometry(image, options).axis;
}

/** Run both detectors while sharing the pixel scan. */
export function detectGeometry(image: Image, options: DetectionOptions = {}): {
  bars: BarDetection | null;
  axis: AxisDetection | null;
} {
  const { vertical, horizontal, background, hLines, vLines } = geometry(image);
  const bars = barGeometry(vertical, horizontal, background, hLines, vLines, options.orientation);
  const orientation = options.orientation ?? bars?.orientation ?? 'vertical';
  return { bars, axis: axisGeometry(image, vertical, horizontal, background, hLines, vLines, bars, orientation) };
}
