import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import { createTesseractProvider, detectGeometry, measure, readAutomaticBarScale, verdict } from '../src/core/index.ts';
import type { Calibration, FindingCode, Image, OcrProvider, Orientation, TickRead, Verdict } from '../src/core/index.ts';

interface Chart {
  file: string;
  style: string;
  orientation: Orientation;
  truncated: boolean;
  values: number[];
  factor: number;
  numberFormat: string;
}

interface Truth {
  seed: number;
  matplotlib: string;
  charts: Chart[];
}

async function analyze(image: Image, provider: OcrProvider) {
  const start = performance.now();
  const { bars, axis } = detectGeometry(image);
  const geometryMs = performance.now() - start;
  let ocrMs = 0;
  const timedProvider: OcrProvider = {
    async recognize(crop) {
      const started = performance.now();
      try {
        return await provider.recognize(crop);
      } finally {
        ocrMs += performance.now() - started;
      }
    },
  };
  if (provider.recognizeNumeric) {
    const recognizeNumeric = provider.recognizeNumeric.bind(provider);
    timedProvider.recognizeNumeric = async (crop, kind) => {
      const started = performance.now();
      try {
        return await recognizeNumeric(crop, kind);
      } finally {
        ocrMs += performance.now() - started;
      }
    };
  }
  let reads: TickRead[] = [];
  let calibration: Calibration | undefined;
  let decision: Verdict | undefined;
  let factor: number | undefined;
  let estimatedValues: (number | null)[] | undefined;
  let reason: string | undefined;
  let scaleNote: Awaited<ReturnType<typeof readAutomaticBarScale>>['scaleNote'];
  let initialReads: TickRead[] | undefined;
  if (!bars || !axis) reason = 'No supported bar group and value axis';
  else {
    ({ reads, initialReads, scaleNote, calibration, reason } = await readAutomaticBarScale(image, axis, bars, timedProvider));
    if (!reason && calibration) {
      const input = { kind: 'bar' as const, detection: bars, calibration };
      const measurement = measure(input);
      estimatedValues = measurement.values;
      decision = verdict(input, measurement);
      const pair = measurement.pairs[0];
      if (pair?.status === 'measured') factor = pair.lieFactor;
      reason = decision.status === 'undetermined' ? decision.summary : pair?.status === 'unavailable' ? pair.reason : undefined;
    }
  }
  return { bars, axis, geometryMs, analysisWithoutOcrMs: performance.now() - start - ocrMs,
    reads, initialReads, scaleNote, calibration, decision, factor, estimatedValues, reason };
}

function expectedFindings(chart: Chart, findings: FindingCode[]): boolean {
  return chart.truncated ? findings.length === 1 && findings[0] === 'truncated-axis' : findings.length === 0;
}

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'model-directory': { type: 'string' }, 'uncompressed': { type: 'boolean' },
} });
const [manifest] = positionals;
if (positionals.length !== 1 || !values['model-directory']) {
  throw new Error('Use node scripts/realworld-eval.ts TRUTH.json --model-directory DIR [--uncompressed]');
}

const truth: Truth = JSON.parse(await readFile(manifest, 'utf8'));
const provider = createTesseractProvider({ modelDirectory: values['model-directory'], gzip: !values.uncompressed });
async function evaluate(chart: Chart, image: Image, provider: OcrProvider) {
  const result = await analyze(image, provider);
  const findings = result.decision?.findings.map(({ code }) => code) ?? [];
  const wrongAccusation = findings.some((code) => !chart.truncated || code !== 'truncated-axis');
  const final = result.decision?.status === 'findings' || result.decision?.status === 'no-problem-found';
  const noAnswer = !wrongAccusation && (!final || result.factor === undefined);
  const missedTruncation = chart.truncated && !noAnswer && !wrongAccusation && !expectedFindings(chart, findings);
  const factorError = result.factor === undefined ? null : Math.abs(result.factor / chart.factor - 1);
  const factorOff = final && factorError !== null && factorError > 0.10;
  const wrongBarCount = result.bars != null && result.bars.bars.length !== chart.values.length;
  const geometryMatches = result.bars?.orientation === chart.orientation && result.bars.bars.length === chart.values.length;
  const maxValueError = geometryMatches && result.estimatedValues ? Math.max(...result.estimatedValues.map((value, index) =>
    value === null ? Infinity : Math.abs(value / chart.values[index] - 1))) : null;
  const valuesOff = final && maxValueError !== null && maxValueError > 0.10;
  const correct = !wrongAccusation && !noAnswer && !missedTruncation && !factorOff && !valuesOff && geometryMatches;
  return {
    file: chart.file, style: chart.style, orientation: chart.orientation, truncated: chart.truncated,
    numberFormat: chart.numberFormat, width: image.width, height: image.height,
    expectedBars: chart.values.length, expectedValues: chart.values, expectedFactor: chart.factor,
    correct, noAnswer, wrongAccusation, missedTruncation, factorOff, valuesOff, geometryMatches, wrongBarCount, factorError, maxValueError,
    ...result,
  };
}

const details: Awaited<ReturnType<typeof evaluate>>[] = [];
try {
  for (const chart of truth.charts) {
    const image = PNG.sync.read(await readFile(join(dirname(manifest), chart.file)));
    details.push(await evaluate(chart, image, provider));
  }
} finally {
  await provider.close?.();
}

function summarize(charts: typeof details) {
  return {
    charts: charts.length,
    honest: charts.filter((chart) => !chart.truncated).length,
    correct: charts.filter((chart) => chart.correct).length,
    noAnswer: charts.filter((chart) => chart.noAnswer).length,
    wrongAccusation: charts.filter((chart) => chart.wrongAccusation).length,
    honestWrongAccusation: charts.filter((chart) => !chart.truncated && chart.wrongAccusation).length,
    missedTruncation: charts.filter((chart) => chart.missedTruncation).length,
    factorOff: charts.filter((chart) => chart.factorOff).length,
    valuesOff: charts.filter((chart) => chart.valuesOff).length,
    wrongBarCount: charts.filter((chart) => chart.wrongBarCount).length,
    wrongGeometry: charts.filter((chart) => !chart.noAnswer && !chart.wrongAccusation && !chart.geometryMatches).length,
  };
}

const styles = [...new Set(details.map(({ style }) => style))].sort();
const perStyle = Object.fromEntries(styles.map((style) => [style, summarize(details.filter((chart) => chart.style === style))]));
const timing1600x1200 = details.filter(({ width, height }) => width === 1600 && height === 1200)
  .map(({ file, geometryMs, analysisWithoutOcrMs }) => ({ file, geometryMs, analysisWithoutOcrMs }));
process.stdout.write(JSON.stringify({
  seed: truth.seed, matplotlib: truth.matplotlib, ...summarize(details), perStyle, timing1600x1200, details,
}, null, 2) + '\n');
