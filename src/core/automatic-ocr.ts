import { calibrateOcr, pixelToValue, resolveTickFormat } from './calibration.ts';
import type { Calibration, TickPoint } from './calibration.ts';
import { cropImage, median } from './image.ts';
import { marginLabels } from './margin.ts';
import { evidenceMessage } from './measurement.ts';
import { parseTickLabel, readTickLabels } from './ocr.ts';
import type { OcrProvider, TickRead, TickRegion } from './ocr.ts';
import type { AxisDetection, BarDetection, Image, Rect } from './types.ts';

interface ScaleNote {
  region: Rect;
  text: string;
  multiplier?: number;
  offset?: number;
}

interface AutomaticScale {
  reads: TickRead[];
  points: TickPoint[];
  calibration?: Calibration;
  scaleNote?: ScaleNote;
  initialReads?: TickRead[];
  ambiguousFormat?: true;
  reason?: string;
}

function parseScaleNote(text: string): { multiplier: number; offset: number } | undefined {
  const normalized = text.trim().replaceAll('−', '-').replace(/\s+/g, '');
  const match = /^(?:(?:1e|[×x]10\^)([+-]?\d{1,3}))?([+-]\d+(?:\.\d+)?(?:e[+-]?\d{1,3})?)?$/i.exec(normalized);
  if (!match || (!match[1] && !match[2])) return undefined;
  const multiplier = 10 ** Number(match[1] ?? 0);
  const offset = Number(match[2] ?? 0);
  if (multiplier > 0 && Number.isFinite(multiplier) && Number.isFinite(offset)) return { multiplier, offset };
}

function matchTickPositions(labels: TickRegion[], axis: AxisDetection): TickRegion[] {
  const nearest = labels.map(({ pixel }) => {
    const best = axis.ticks.reduce<number | undefined>((closest, tick) =>
      closest === undefined || Math.abs(tick.pixel - pixel) < Math.abs(closest - pixel) ? tick.pixel : closest, undefined);
    return best !== undefined && Math.abs(best - pixel) <= 4 ? best - pixel : null;
  });
  const offsets = nearest.filter((delta) => delta !== null);
  if (offsets.length < Math.max(3, Math.ceil(labels.length * 0.6))) return labels;
  const shift = median(offsets);
  const close = (delta: number | null) => delta !== null && Math.abs(delta - shift) <= 1.5;
  if (offsets.filter(close).length < Math.max(3, Math.ceil(labels.length * 0.6))) return labels;
  const aligned = labels.map((label, index) => ({ ...label,
    pixel: label.pixel + (close(nearest[index]) ? nearest[index]! : shift),
  }));
  return aligned.some((label, index) => index > 0 && label.pixel <= aligned[index - 1].pixel) ? labels : aligned;
}

function fitReads(reads: TickRead[]): Calibration | undefined {
  try {
    return calibrateOcr(reads, { pixelTolerance: 2 });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
}

async function reread(image: Image, regions: TickRegion[], reads: TickRead[], provider: OcrProvider): Promise<TickRead[]> {
  if (!provider.recognizeNumeric) return reads;
  const parsed = reads.filter(({ value }) => value !== null);
  const fit = parsed.length >= 3 ? fitReads(parsed) : undefined;
  if (fit?.issue === 'ambiguous-tick-format') return reads;
  if (parsed.length === reads.length && fit?.kind === 'linear' && !fit.ocr?.adjustments.length) return reads;
  const supported = new Set(fit?.kind === 'linear' ? fit.ocr?.inliers.map(({ pixel }) => pixel) : []);
  const updated: TickRead[] = [];
  for (const [index, read] of reads.entries()) {
    if (supported.has(read.pixel)) {
      updated.push(read);
      continue;
    }
    const text = (await provider.recognizeNumeric(cropImage(image, regions[index].region), 'tick')).trim();
    const value = parseTickLabel(text);
    updated.push(value === null ? read : { pixel: read.pixel, text, value });
  }
  return updated;
}

/** Read visible automatic bar-axis labels and require a supported scale before measuring. */
export async function readAutomaticBarScale(
  image: Image, axis: AxisDetection, bars: BarDetection, provider: OcrProvider, baseline = bars.baseline,
): Promise<AutomaticScale> {
  if (bars.issue) return { reads: [], points: [], reason: evidenceMessage(bars.issue) };
  const labels = marginLabels(image, axis, bars);
  const regions = matchTickPositions(labels.ticks, axis);
  if (regions.length < 3) return { reads: [], points: [], reason: 'At least three aligned value-axis labels are required.' };
  const initial = await readTickLabels(image, regions, provider);
  const recognized = await reread(image, regions, initial.reads, provider);
  const interpretation = resolveTickFormat(recognized, 2);
  let reads = [...interpretation.reads];
  let points = reads.flatMap(({ pixel, value }) => value === null ? [] : [{ pixel, value }]);
  const review = reads.some((read, index) => read.text !== initial.reads[index].text) ? { initialReads: initial.reads } : {};
  if (interpretation.ambiguous) {
    return { reads, points: [], ...review, ambiguousFormat: true, reason: evidenceMessage('ambiguous-tick-format') };
  }
  let scaleNote: ScaleNote | undefined;
  if (labels.scaleNote) {
    const crop = cropImage(image, labels.scaleNote);
    let text = (await provider.recognize(crop)).trim();
    let scale = parseScaleNote(text);
    if (!scale && provider.recognizeNumeric) {
      const alternative = (await provider.recognizeNumeric(crop, 'scale-note')).trim();
      scale = parseScaleNote(alternative);
      if (scale) text = alternative;
    }
    scaleNote = { region: labels.scaleNote, text, ...scale };
    if (!scale) return { reads, points, scaleNote, ...review, reason: 'The value-axis scale note could not be read.' };
    const { multiplier, offset } = scale;
    reads = reads.map((read) => {
      const value = read.value === null ? NaN : read.value * multiplier + offset;
      return { ...read, value: Number.isFinite(value) ? value : null };
    });
    points = reads.flatMap(({ pixel, value }) => value === null ? [] : [{ pixel, value }]);
  }
  const result = { reads, points, ...review, ...(scaleNote ? { scaleNote } : {}) };
  if (reads.some(({ value }) => value === null)) {
    return { ...result, reason: 'One or more value-axis labels could not be read. Check the recorded OCR reads.' };
  }

  // Ink centres vary slightly between glyphs and with antialiasing.
  const calibration = fitReads(reads);
  if (calibration?.ocr && interpretation.format) calibration.ocr.format = interpretation.format;
  if (calibration?.kind !== 'linear' || (axis.orientation === 'vertical' ? calibration.slope > 0 : calibration.slope < 0) ||
      calibration.ocr?.adjustments.some((read) => read.status === 'rejected' || scaleNote)) {
    return { ...result, calibration, reason: 'Check the OCR labels and positions. They do not support one conventional linear value axis.' };
  }

  const zero = calibration.ocr?.inliers.find(({ value }) => value === 0);
  const atBaseline = pixelToValue(calibration, baseline)!;
  const distanceToZero = Math.abs(atBaseline / calibration.slope);
  const baselineTolerance = 4;
  // A printed zero on a conventional value axis is evidence against a positive bar origin.
  if (zero && (Math.abs(zero.pixel - baseline) > baselineTolerance || distanceToZero > baselineTolerance)) {
    return { ...result, calibration, reason: 'The printed zero and the detected bar baseline disagree.' };
  }
  if (!zero && distanceToZero > 1 && distanceToZero <= baselineTolerance) {
    return { ...result, calibration, reason: 'The zero position is too close to the detected baseline to distinguish a small truncation.' };
  }
  if (zero && calibration.ocr) {
    calibration.ocr.baselineTolerance = baselineTolerance;
  }
  const shortest = Math.min(...bars.bars.map(({ tip }) => Math.abs(tip - baseline)));
  if (atBaseline > 0 && !zero && shortest <= baselineTolerance * 10) {
    return { ...result, calibration, reason: 'The shortest bar is too short to estimate its factor reliably from the detected baseline.' };
  }
  return { ...result, calibration };
}
