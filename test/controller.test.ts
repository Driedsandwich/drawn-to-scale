import { describe, expect, it } from 'vitest';
import { analyze, failure, unsupported } from '../src/app/analysis.ts';
import { createController } from '../src/app/controller.ts';
import type { AnalysisRequest, AnalysisWorker, WorkerUpdate } from '../src/app/protocol.ts';
import { errorMessages, unsupportedMessages } from '../src/app/state.ts';
import type { ChartDocument, Geometry, ManualInput, Outcome } from '../src/app/state.ts';
import { calibrate } from '../src/core/index.ts';

const examples = [
  { id: 'first', name: 'First chart', image: 'data:image/png;base64,AA==' },
  { id: 'second', name: 'Second chart', image: 'data:image/png;base64,AQ==' },
];
const image = { source: examples[0].image, width: 100, height: 120 };
const geometry: Geometry = {
  axis: null,
  bars: {
    orientation: 'vertical', baseline: 100,
    bars: [
      { tip: 90, rect: { x: 10, y: 90, width: 10, height: 10 }, colour: [20, 30, 40], confidence: 1 },
      { tip: 60, rect: { x: 30, y: 60, width: 10, height: 40 }, colour: [20, 30, 40], confidence: 1 },
    ],
  },
};
const ticks = [{ pixel: 100, value: 10 }, { pixel: 0, value: 110 }] as const;
const truncated = analyze(geometry, calibrate(ticks));
const zero = analyze(geometry, calibrate([{ pixel: 100, value: 0 }, { pixel: 0, value: 100 }]));

class TestWorker implements AnalysisWorker {
  request?: AnalysisRequest;
  update?: (event: WorkerUpdate) => void;
  failed?: () => void;
  terminated = false;

  start(request: AnalysisRequest, update: (event: WorkerUpdate) => void, failed: () => void): void {
    this.request = request;
    this.update = update;
    this.failed = failed;
  }

  terminate(): void {
    this.terminated = true;
  }

  chart(chart: Extract<WorkerUpdate, { type: 'chart' }>['chart']): void {
    this.update?.({ type: 'chart', chart });
  }

  finish(outcome: Outcome): void {
    this.update?.({ type: 'done', outcome });
  }
}

function setup(initialAxis?: 'original' | 'zero') {
  const workers: TestWorker[] = [];
  const controller = createController(examples, () => {
    const worker = new TestWorker();
    workers.push(worker);
    return worker;
  }, initialAxis);
  return {
    ...controller,
    open(id = 'first'): TestWorker {
      controller.dispatch({ type: 'open-example', id });
      return workers.at(-1)!;
    },
  };
}

describe('app controller', () => {
  it('can open at zero while keeping the original calibration and adjustable range', () => {
    const app = setup('zero');
    app.open().finish(truncated);
    expect(app.getState()).toMatchObject({
      comparison: { axisStart: 0, originalStart: 10, pairs: [{ factor: 1 }, { factor: 1 }] },
      analysis: { measurement: { baselineValue: 10, pairs: [{ lieFactor: 2 }, { lieFactor: 2 }] } },
    });
    app.dispatch({ type: 'set-axis-start', value: 10 });
    expect(app.getState()).toMatchObject({ comparison: { axisStart: 10, pairs: [{ factor: 2 }, { factor: 2 }] } });
  });

  it('publishes empty, working and progress, and cancels the worker on command', () => {
    const app = setup();
    const phases: string[] = [];
    const unsubscribe = app.subscribe(({ phase }) => { phases.push(phase); });
    const worker = app.open();
    const progress = { stage: 'ocr', completed: 2, total: 4 } as const;
    worker.update?.({ type: 'progress', progress, message: 'Reading labels' });
    expect(app.getState()).toMatchObject({ phase: 'working', progress });
    app.dispatch({ type: 'cancel' });
    expect(worker.terminated).toBe(true);
    expect(app.getState().phase).toBe('empty');
    worker.finish(truncated);
    expect(app.getState().phase).toBe('empty');
    unsubscribe();
    app.open();
    expect(phases).toEqual(['empty', 'working', 'working', 'empty']);
  });

  it('replaces a request and ignores its late updates both during and after the new result', () => {
    const app = setup();
    const first = app.open();
    const second = app.open('second');
    expect(first.terminated).toBe(true);
    expect(second.request?.source).toEqual({ image: examples[1].image });
    first.chart({ image });
    first.finish(truncated);
    first.failed?.();
    expect(app.getState()).toMatchObject({ phase: 'working', chart: { image: null, name: 'Second chart' } });
    second.chart({ image, geometry });
    second.finish(zero);
    expect(second.terminated).toBe(true);
    first.finish(truncated);
    expect(app.getState()).toMatchObject({ phase: 'no-finding', comparison: { originalStart: 0 } });
    expect(JSON.parse(JSON.stringify(app.getState()))).toEqual(app.getState());
  });

  it('terminates the worker when it reports a processing fault', () => {
    const app = setup();
    const worker = app.open();
    worker.failed?.();
    expect(worker.terminated).toBe(true);
    expect(app.getState()).toMatchObject(failure('processing'));
  });

  it('reports an actionable error when worker creation throws', () => {
    const app = createController(examples, () => { throw new Error('Worker construction failed'); });
    app.dispatch({ type: 'open-example', id: 'first' });
    expect(app.getState()).toMatchObject(failure('processing'));
  });

  it.each(Object.entries(unsupportedMessages))('reports unsupported input (%s) with a next step', (code, message) => {
    const app = setup();
    app.open().finish(unsupported(code as keyof typeof unsupportedMessages));
    expect(app.getState()).toMatchObject({ phase: 'unsupported', code, message });
  });

  it.each(['decode', 'ocr'] as const)('keeps worker errors (%s) distinct and actionable', (code) => {
    const app = setup();
    app.open().finish(failure(code));
    expect(app.getState()).toMatchObject({ phase: 'error', code, message: errorMessages[code] });
  });

  it('retains read, repaired and rejected labels, and recomputes immediately on an edit', () => {
    const app = setup();
    const labels: ChartDocument['labels'] = [
      { pixel: 100, value: 10, status: 'read', text: '10' },
      { pixel: 50, value: 60, status: 'repaired', text: '600' },
      { pixel: 0, value: null, status: 'rejected', text: '?' },
    ];
    const worker = app.open();
    worker.chart({ image, geometry, labels });
    worker.finish(unsupported('labels'));
    app.dispatch({ type: 'edit-label', index: 2, value: 110 });
    const state = app.getState();
    expect(state).toMatchObject({
      phase: 'result', analysis: { redraw: { bars: [{ value: 20 }, { value: 50 }] } },
      chart: { labels: [labels[0], labels[1], { ...labels[2], value: 110, status: 'typed' }] },
    });
    app.dispatch({ type: 'edit-label', index: 2, value: null });
    expect(app.getState()).toMatchObject(failure('calibration'));
  });

  it('asks for a third positive tick and retains all three positions when it is entered', () => {
    const app = setup();
    const worker = app.open();
    worker.chart({ image, geometry });
    worker.finish(unsupported('manual'));
    const manual: ManualInput = { orientation: 'vertical', baseline: 100, ticks: [...ticks], bars: [] };
    app.dispatch({ type: 'set-manual', manual });
    expect(app.getState()).toMatchObject({ phase: 'unsupported', message: expect.stringMatching(/third tick/i) });
    app.dispatch({ type: 'set-manual', manual: { ...manual, ticks: [...ticks, { pixel: 50, value: 60 }] } });
    expect(app.getState()).toMatchObject({ phase: 'result', analysis: { overlay: { ticks: [100, 0, 50] } } });
  });

  it('reaches a full result with manually marked geometry and three positive tick values after OCR is unavailable', () => {
    const app = setup();
    const worker = app.open();
    worker.chart({ image });
    worker.finish(unsupported('bars'));
    const manual: ManualInput = {
      orientation: 'vertical', baseline: 100, ticks: [...ticks, { pixel: 50, value: 60 }],
      bars: [{ tip: 90, start: 10, end: 20 }, { tip: 60, start: 30, end: 40 }],
    };
    app.dispatch({ type: 'set-manual', manual: { ...manual, ticks: [ticks[0], ticks[0]] } });
    expect(app.getState()).toMatchObject(failure('calibration'));
    app.dispatch({ type: 'set-manual', manual: { ...manual, bars: manual.bars.slice(0, 1) } });
    expect(app.getState()).toMatchObject(failure('geometry'));
    app.dispatch({ type: 'set-manual', manual });
    expect(app.getState()).toMatchObject({ phase: 'result', chart: { mode: 'manual' },
      comparison: { originalStart: 10, lengths: [10, 40], pairs: [{ factor: 2 }, { factor: 2 }] } });
    app.dispatch({ type: 'set-axis-start', value: 5 });
    expect(app.getState()).toMatchObject({ comparison: { axisStart: 5, lengths: [15, 45], pairs: [
      { lengths: [15, 45], values: [20, 50], factor: 4 / 3, drawnRatio: 2, dataRatio: 1.5, lengthChange: 30, valueChange: 30 },
      { factor: 4 / 3 },
    ] } });
    app.dispatch({ type: 'set-axis-start', value: -1 });
    expect(app.getState()).toMatchObject({ comparison: { axisStart: 0, lengths: [20, 50], pairs: [{ factor: 1 }, { factor: 1 }] } });
  });
});
