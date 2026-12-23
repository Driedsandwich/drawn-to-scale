import { calibrate, detectGeometry, measure, verdict } from '../src/core/index.ts';
import { DEVELOPMENT, HELD_OUT, VALIDATION, renderChart } from './synthetic.ts';
import type { SyntheticChart } from './synthetic.ts';

export function assessChart(chart: SyntheticChart) {
  const { image, truth } = chart;
  const { bars, axis } = detectGeometry(image);
  const calibration = calibrate(truth.ticks);
  const input = bars ? { kind: 'bar' as const, detection: bars, calibration } : undefined;
  const result = input && measure(input);
  const decision = input && result ? verdict(input, result) : undefined;
  const findings = decision?.findings ?? [];
  const honest = !chart.style.truncated;
  const wrongAccusation = findings.some(({ code }) => honest || code !== 'truncated-axis');
  const pair = result?.pairs[0];
  const final = decision?.status === 'findings' || decision?.status === 'no-problem-found';
  const noAnswer = !wrongAccusation && (!final || pair?.status !== 'measured');
  const reference = Math.min(...truth.bars.map(({ value }) => value));
  const expectedFactor = reference / (reference - truth.baselineValue);
  const factorOff = final && pair?.status === 'measured' && Math.abs(pair.lieFactor / expectedFactor - 1) > 0.1;
  const wrongBarCount = bars !== null && bars.bars.length !== truth.bars.length;
  const correct = Boolean(bars && bars.orientation === truth.orientation && bars.bars.length === truth.bars.length &&
    Math.abs(bars.baseline - truth.baseline) <= 3 && bars.bars.every((bar, index) => {
      const actual = bar.rect;
      const expected = truth.bars[index].rect;
      const horizontal = truth.orientation === 'horizontal';
      const center = (rect: typeof expected) => horizontal ? rect.y + rect.height / 2 : rect.x + rect.width / 2;
      const expectedSize = horizontal ? expected.height : expected.width;
      return Math.abs(center(actual) - center(expected)) <= Math.max(3, expectedSize * 0.15) &&
        Math.abs(bar.tip - truth.bars[index].tip) <= 3;
    }));
  const errors = correct && result ? result.values.flatMap((value, index) =>
    value === null ? [] : [Math.abs(value - truth.bars[index].value)]) : [];
  const correctAnswer = correct && !noAnswer && !wrongAccusation && !factorOff &&
    (honest || findings.some(({ code }) => code === 'truncated-axis')) &&
    result?.values.every((value, index) => value !== null && Math.abs(value / truth.bars[index].value - 1) <= 0.1);
  return { correct, errors, findings, honest, axis: Boolean(axis),
    correctAnswer: Boolean(correctAnswer), noAnswer, wrongAccusation, wrongBarCount, factorOff,
    valuesCompared: result?.pairs.some((pair) => pair.status === 'measured') ?? false,
    expectedBars: truth.bars.length, actualBars: bars?.bars.length ?? 0, expectedOrientation: truth.orientation,
    actualOrientation: bars?.orientation ?? null, baselineError: bars ? bars.baseline - truth.baseline : null,
    tipErrors: bars?.bars.map((bar, index) => bar.tip - (truth.bars[index]?.tip ?? bar.tip)) ?? [],
  };
}

function main(): void {
  const set = process.argv[2];
  if (set !== '--development' && set !== '--held-out' && set !== '--validation') {
    process.stderr.write('Use --development, --validation or --held-out.\n');
    process.exitCode = 2;
    return;
  }
  const { base, count } = set === '--development' ? DEVELOPMENT : set === '--validation' ? VALIDATION : HELD_OUT;
  const details = Array.from({ length: count }, (_, index) => {
    const seed = base + index * 104_729;
    const chart = renderChart(seed, { count: 2 + index % 7 });
    return { seed, style: chart.style, ...assessChart(chart) };
  });
  const errors = details.flatMap((chart) => chart.errors);
  const honest = details.filter((chart) => chart.honest);
  const honestEvaluated = honest.filter((chart) => chart.valuesCompared);
  const falseAlarms = honest.filter((chart) => chart.findings.length > 0);
  const detected = details.filter((chart) => chart.correct).length;
  const summary = {
    charts: count,
    detected,
    detectionRate: detected / count,
    valuesCompared: errors.length,
    meanValueError: errors.length ? errors.reduce((sum, error) => sum + error, 0) / errors.length : null,
    worstValueError: errors.length ? Math.max(...errors) : null,
    honestCharts: honest.length,
    honestEvaluated: honestEvaluated.length,
    falseAlarms: falseAlarms.length,
    correct: details.filter((chart) => chart.correctAnswer).length,
    noAnswer: details.filter((chart) => chart.noAnswer).length,
    wrongAccusation: details.filter((chart) => chart.wrongAccusation).length,
    wrongBarCount: details.filter((chart) => chart.wrongBarCount).length,
    factorOff: details.filter((chart) => chart.factorOff).length,
  };
  const failures = details.filter((chart) => !chart.correct).map(({ errors: _, findings, ...chart }) => chart);
  process.stdout.write(JSON.stringify(process.argv.includes('--details') ? { ...summary, failures } : summary, null, 2) + '\n');
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) main();
