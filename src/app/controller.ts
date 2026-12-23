import { compare, failure, recalculate } from './analysis.ts';
import type { AnalysisWorker, ImageSource, WorkerUpdate } from './protocol.ts';
import type { Action, AppState, ChartDocument, Example, ManualInput, Outcome } from './state.ts';

export type { Action, AppState, Example } from './state.ts';

const empty: AppState = { phase: 'empty', message: 'Choose, drop, or paste a PNG or JPEG to analyze.', chart: null };

function finite(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value || 0 : null;
}

function validNumbers({ orientation, baseline, ticks: [a, b, c], bars }: ManualInput): ManualInput {
  const ticks: ManualInput['ticks'] = [
    { pixel: finite(a.pixel), value: finite(a.value) }, { pixel: finite(b.pixel), value: finite(b.value) },
  ];
  if (c) ticks.push({ pixel: finite(c.pixel), value: finite(c.value) });
  return {
    orientation, baseline: finite(baseline), ticks,
    bars: bars.map(({ tip, start, end }) => ({ tip: finite(tip), start: finite(start), end: finite(end) })),
  };
}

export function createController(
  examples: readonly Example[],
  createWorker: () => AnalysisWorker,
  initialAxis: 'original' | 'zero' = 'original',
) {
  let state = empty;
  let active: { worker?: AnalysisWorker } | undefined;
  const listeners = new Set<(state: AppState) => void>();

  function publish(next: AppState): void {
    state = next;
    for (const listener of listeners) listener(state);
  }

  function publishAnalysis(outcome: Outcome, chart: ChartDocument): void {
    if (initialAxis === 'zero' && (outcome.phase === 'result' || outcome.phase === 'no-finding')) {
      publish({ ...outcome, chart, comparison: compare(outcome.analysis, 0) });
    } else {
      publish({ ...outcome, chart });
    }
  }

  function cancel(): void {
    const previous = active;
    active = undefined;
    previous?.worker?.terminate();
  }

  function start(name: string, source: ImageSource, skipOcr = false): void {
    cancel();
    const job: NonNullable<typeof active> = {};
    active = job;
    const chart: ChartDocument = {
      name, image: null, geometry: { axis: null, bars: null }, labels: [], scaleNote: null,
      mode: skipOcr ? 'manual' : 'automatic',
      manual: { orientation: 'vertical', ticks: [{ pixel: null, value: null }, { pixel: null, value: null }],
        baseline: null, bars: [] },
    };
    publish({ phase: 'working', chart, message: 'Opening the image…', progress: { stage: 'decode', completed: 0, total: 4 } });
    if (active !== job) return;

    function update(event: WorkerUpdate): void {
      if (active !== job || state.phase !== 'working') return;
      if (event.type === 'done') {
        const { chart } = state;
        cancel();
        publishAnalysis(event.outcome, chart);
      } else if (event.type === 'chart') {
        const chart = { ...state.chart, ...event.chart };
        const bars = event.chart.geometry?.bars;
        if (bars) chart.manual = { ...chart.manual, orientation: bars.orientation, baseline: bars.baseline };
        publish({ ...state, chart });
      } else {
        publish({ ...state, progress: event.progress, message: event.message });
      }
    }

    const failed = () => update({ type: 'done', outcome: failure('processing') });
    try {
      job.worker = createWorker();
      job.worker.start({ source, skipOcr }, update, failed);
    } catch {
      failed();
    }
  }

  function revise(chart: ChartDocument): void {
    cancel();
    let outcome;
    try {
      outcome = recalculate(chart);
    } catch {
      outcome = failure('processing');
    }
    publishAnalysis(outcome, chart);
  }

  function dispatch(action: Action): void {
    switch (action.type) {
      case 'open-file':
        start(action.file.name || 'Pasted image', { file: action.file }, action.skipOcr);
        break;
      case 'open-example': {
        const example = examples.find(({ id }) => id === action.id);
        if (example) start(example.name, { image: example.image }, action.skipOcr);
        break;
      }
      case 'cancel':
        if (state.phase === 'working') {
          cancel();
          publish(empty);
        }
        break;
      case 'edit-label':
        if (state.chart?.labels[action.index]) {
          const labels = state.chart.labels.map((label, index) => index === action.index
            ? { ...label, status: 'typed' as const, value: finite(action.value) }
            : label);
          revise({ ...state.chart, labels, mode: 'edited' });
        }
        break;
      case 'set-manual':
        if (state.chart?.image) revise({ ...state.chart, mode: 'manual', manual: validNumbers(action.manual) });
        break;
      case 'set-axis-start':
        if ((state.phase === 'result' || state.phase === 'no-finding') && Number.isFinite(action.value)) {
          publish({ ...state, comparison: compare(state.analysis, action.value) });
        }
        break;
    }
  }

  return {
    getState: (): AppState => state,
    dispatch,
    subscribe(listener: (state: AppState) => void): () => void {
      listeners.add(listener);
      listener(state);
      return () => { listeners.delete(listener); };
    },
  };
}
