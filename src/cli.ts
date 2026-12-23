import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import {
  MAX_IMAGE_PIXELS, validateImage, calibrateManual, calibrateOcr, createTesseractProvider, detectGeometry, measure,
  readAutomaticBarScale, readTickLabels, redrawSpec, verdict,
} from './core/index.ts';
import { resolveTickFormat } from './core/calibration.ts';
import type { Calibration, Image, LinePoint, MeasureInput, Orientation, Rect, TickPoint, TickRead, TickRegion } from './core/index.ts';

class InputError extends Error {}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError(`${name} must be an object.`);
  return value as Record<string, unknown>;
}

function number(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new InputError(`${name} must be a finite number.`);
  return value;
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new InputError(`${name} must be a nonempty string.`);
  return value;
}

function array<T>(value: unknown, name: string, item: (value: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new InputError(`${name} must be an array.`);
  return value.map(item);
}

function rect(value: unknown): Rect {
  const input = object(value, 'Rectangle');
  const result = { x: number(input.x, 'x'), y: number(input.y, 'y'), width: number(input.width, 'width'),
    height: number(input.height, 'height') };
  if (result.width <= 0 || result.height <= 0) throw new InputError('Rectangle dimensions must be positive.');
  return result;
}

function orientation(value: unknown): Orientation | undefined {
  if (value === undefined || value === 'horizontal' || value === 'vertical') return value;
  throw new InputError('Orientation must be vertical or horizontal.');
}

async function file(path: string, limit: number, name: string): Promise<Buffer> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > limit) throw new Error();
    const bytes = await readFile(path);
    if (bytes.length > limit) throw new Error();
    return bytes;
  } catch {
    throw new InputError(`Could not read the ${name} file, or it exceeds the size limit.`);
  }
}

async function imageFile(path: string): Promise<Image> {
  const bytes = await file(path, 64 * 1024 ** 2, 'image');
  const pngMagic = '89504e470d0a1a0a';
  let image: Image;
  try {
    if (bytes.subarray(0, 8).toString('hex') === pngMagic) {
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      if (width < 1 || height < 1 || width * height > MAX_IMAGE_PIXELS) throw new Error();
      image = PNG.sync.read(bytes);
    } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      image = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 192,
        tolerantDecoding: false });
    } else {
      throw new Error();
    }
    validateImage(image);
  } catch {
    throw new InputError('Expected a readable PNG or JPEG of at most 16 million pixels.');
  }
  return image;
}

interface Config {
  kind: 'bar' | 'line';
  orientation?: Orientation;
  ticks?: TickPoint[];
  baseline?: number;
  plot?: Rect;
  points?: LinePoint[];
  pairs?: [number, number][];
  labels?: string[];
  ocr?: { modelDirectory: string; gzip?: boolean; language?: string; regions?: TickRegion[] };
}

function configFrom(value: unknown): Config {
  const item = object(value, 'Config');
  const kind = item.kind ?? 'bar';
  if (kind !== 'bar' && kind !== 'line') throw new InputError('Chart kind must be bar or line.');
  const config: Config = { kind, orientation: orientation(item.orientation) };
  if (kind === 'line' && config.orientation === 'horizontal') throw new InputError('Line charts require a vertical value axis.');
  if (item.ticks !== undefined && item.ocr !== undefined) throw new InputError('Choose either manual ticks or OCR.');
  if (item.ticks !== undefined) config.ticks = array(item.ticks, 'Ticks', (value) => {
    const tick = object(value, 'Tick');
    return { pixel: number(tick.pixel, 'Tick pixel'), value: number(tick.value, 'Tick value') };
  });
  if (item.ocr !== undefined) {
    const ocr = object(item.ocr, 'OCR');
    if (ocr.gzip !== undefined && typeof ocr.gzip !== 'boolean') throw new InputError('OCR gzip must be a boolean.');
    config.ocr = {
      modelDirectory: string(ocr.modelDirectory, 'OCR model directory'),
      gzip: ocr.gzip,
      language: ocr.language === undefined ? undefined : string(ocr.language, 'OCR language'),
      regions: ocr.regions === undefined ? undefined : array(ocr.regions, 'Regions', (value) => {
        const tick = object(value, 'Tick region');
        return { pixel: number(tick.pixel, 'Tick pixel'), region: rect(tick.region) };
      }),
    };
  }
  if (item.baseline !== undefined) config.baseline = number(item.baseline, 'Baseline');
  if (item.plot !== undefined) config.plot = rect(item.plot);
  if (item.points !== undefined) config.points = array(item.points, 'Line points', (value) => {
    const point = object(value, 'Line point');
    return { x: number(point.x, 'Point x'), y: number(point.y, 'Point y'),
      label: point.label === undefined ? undefined : string(point.label, 'Label') };
  });
  if (item.labels !== undefined) config.labels = array(item.labels, 'Labels', (label) => string(label, 'Label'));
  if (item.pairs !== undefined) config.pairs = array(item.pairs, 'Pairs', (pair) => {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isSafeInteger) ||
        pair[0] < 0 || pair[1] < 0 || pair[0] === pair[1]) throw new InputError('Use two distinct nonnegative indices per pair.');
    return [pair[0], pair[1]];
  });
  return config;
}

async function configFile(path: string): Promise<Config> {
  const bytes = await file(path, 1024 ** 2, 'config');
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new InputError('The config file must contain valid JSON.');
  }
  return configFrom(value);
}

const usage = [
  'npm run --silent cli -- detect IMAGE [--orientation vertical|horizontal] [--json]',
  'npm run --silent cli -- analyze IMAGE --config CONFIG [--json]',
].join('\n');

interface Result {
  code: number;
  payload: Record<string, unknown>;
}

async function run(args: string[]): Promise<Result> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: {
      json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      config: { type: 'string' }, orientation: { type: 'string' },
    } });
  } catch {
    throw new InputError('Invalid CLI arguments. Use --help for usage.');
  }
  if (parsed.values.help) return { code: 0, payload: { usage } };
  const [command, path] = parsed.positionals;
  if (parsed.positionals.length !== 2 || (command !== 'detect' && command !== 'analyze')) {
    throw new InputError('Expected detect or analyze and an image file. Use --help for usage.');
  }
  if (command === 'detect' && parsed.values.config) throw new InputError('Use --config with analyze.');
  if (command === 'analyze' && (!parsed.values.config || parsed.values.orientation)) {
    throw new InputError('Analyze requires --config. Set orientation in the config.');
  }
  const image = await imageFile(path);
  const config = parsed.values.config ? await configFile(parsed.values.config) : undefined;
  const geometry = detectGeometry(image, { orientation: config?.orientation ?? orientation(parsed.values.orientation) });
  const base = { command, image: { width: image.width, height: image.height }, ...geometry };
  if (!config) return { code: 0, payload: base };

  let ticks = config.ticks ?? [];
  let reads: TickRead[] | undefined;
  let automatic: Awaited<ReturnType<typeof readAutomaticBarScale>> | undefined;
  if (config.ocr) {
    const regions = config.ocr.regions ?? geometry.axis?.ticks.flatMap((tick) =>
      tick.labelRegion ? [{ pixel: tick.pixel, region: tick.labelRegion }] : []) ?? [];
    const automaticBar = config.kind === 'bar' && config.ocr.regions === undefined;
    if (automaticBar && (!geometry.axis || !geometry.bars)) {
      return { code: 3, payload: { ...base, ticks, reason: 'No supported bar group and value axis were detected.' } };
    }
    if (automaticBar || regions.length >= 2) {
      const provider = createTesseractProvider(config.ocr);
      try {
        if (automaticBar) {
          automatic = await readAutomaticBarScale(image, geometry.axis!, geometry.bars!, provider, config.baseline);
          ({ points: ticks, reads } = automatic);
        } else {
          ({ points: ticks, reads } = await readTickLabels(image, regions, provider));
        }
      } catch {
        throw new InputError('OCR failed. Check the installed optional package, local model and tick regions.');
      } finally {
        await provider.close?.();
      }
    }
  }
  const format = !automatic && reads ? resolveTickFormat(reads, 1) : undefined;
  if (format?.format) ticks = format.reads.flatMap(({ pixel, value }) => value === null ? [] : [{ pixel, value }]);
  const result = { ...base, ticks, ...(reads ? { reads } : {}),
    ...(automatic?.scaleNote ? { scaleNote: automatic.scaleNote } : {}),
    ...(automatic?.initialReads ? { initialReads: automatic.initialReads } : {}),
  };
  if (automatic?.reason) {
    return { code: 3, payload: { ...result, calibration: automatic.calibration, reason: automatic.reason } };
  }
  if (format?.reads.some(({ value }) => value === null)) {
    return { code: 3, payload: { ...result, reason: 'One or more value-axis labels could not be read. Check the recorded OCR reads.' } };
  }
  if (ticks.length < 2) return { code: 3, payload: { ...result, reason: 'At least two readable ticks are required.' } };
  const valueExtent = (config.orientation ?? geometry.bars?.orientation) === 'horizontal' ? image.width : image.height;
  if (ticks.some((tick) => tick.pixel < 0 || tick.pixel > (config.kind === 'line' ? image.height : valueExtent))) {
    throw new InputError('Tick pixels must be inside the image on the value axis.');
  }
  const calibration: Calibration = automatic?.calibration ?? (reads ? calibrateOcr(reads) : calibrateManual(ticks));

  let input: MeasureInput;
  if (config.kind === 'bar') {
    if (!geometry.bars) return { code: 3, payload: { ...result, calibration, reason: 'No supported bar group was detected.' } };
    if (config.baseline !== undefined && (config.baseline < 0 || config.baseline > valueExtent)) {
      throw new InputError('Baseline pixel must be inside the image on the value axis.');
    }
    if (!geometry.bars.issue && (!config.labels || config.labels.length === geometry.bars.bars.length) && config.pairs?.some((pair) => pair.some((index) => index >= geometry.bars!.bars.length))) {
      throw new InputError('Pair indices must refer to detected bars.');
    }
    input = { kind: 'bar', detection: geometry.bars, calibration, baseline: config.baseline,
      pairs: config.pairs, labels: config.labels };
  } else {
    const plot = config.plot ?? (geometry.axis?.plotSource === 'lines' ? geometry.axis.plot : undefined);
    if (!plot || !config.points || config.points.length < 2) {
      return { code: 3, payload: { ...result, calibration, reason: 'Mark at least two line points and supply or detect the plot bounds.' } };
    }
    if (plot.x < 0 || plot.y < 0 || plot.x + plot.width > image.width || plot.y + plot.height > image.height) {
      throw new InputError('The plot must be inside the image.');
    }
    input = { kind: 'line', calibration, plot, points: config.points };
  }
  const measurement = measure(input);
  const measured = measurement.kind === 'bar'
    ? measurement.pairs.some((pair) => pair.status === 'measured') : measurement.status === 'measured';
  return { code: measured ? 0 : 3,
    payload: { ...result, calibration, measurement, verdict: verdict(input, measurement), redraw: redrawSpec(input) } };
}

let result: Result;
try {
  result = await run(process.argv.slice(2));
} catch (error) {
  if (error instanceof InputError || error instanceof RangeError) {
    result = { code: 2, payload: { error: error.message } };
  } else {
    result = { code: 1, payload: { error: 'Unexpected failure while processing the chart.' } };
  }
}
const json = process.argv.includes('--json');
const output = json ? JSON.stringify(result.payload) :
  typeof result.payload.usage === 'string' ? result.payload.usage : JSON.stringify(result.payload, null, 2);
await new Promise<void>((resolve, reject) => process.stdout.write(output + '\n', (error) => error ? reject(error) : resolve()));
// A failed optional OCR worker can outlive initialization. The command owns the process.
process.exit(result.code);
