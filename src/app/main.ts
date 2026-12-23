import './style.css';
import { compare } from './analysis.ts';
import { createBrowserWorker } from './browser-worker.ts';
import { createController } from './controller.ts';
import { examples } from './examples.ts';
import { factorEquation, factorLabel } from './format.ts';
import { calibratedLabel, drawOriginal, drawPlot, frameWidth, plotExtent, plotLayout, redrawColours } from './plot.ts';
import type { Analysis, AppState, ChartDocument, Comparison, ImageInfo, ManualInput } from './state.ts';

const controller = createController(examples, createBrowserWorker, 'zero');
const { dispatch } = controller;

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing page element: ${id}`);
  return node as T;
}

function text(node: HTMLElement, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

function display(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Unavailable' : String(value);
}

function tableRow(heading: string, cells: readonly (string | number)[]): HTMLTableRowElement {
  const row = document.createElement('tr');
  const header = document.createElement('th');
  header.scope = 'row';
  header.textContent = heading;
  row.append(header);
  for (const value of cells) row.insertCell().textContent = String(value);
  return row;
}

function numeric(input: HTMLInputElement): number | null {
  return Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null;
}

function reflect(input: HTMLInputElement, value: number | null): void {
  if (document.activeElement !== input && numeric(input) !== value) input.value = value === null ? '' : String(value);
}

const skipOcr = element<HTMLInputElement>('skip-ocr');
const file = element<HTMLInputElement>('file');
const openFile = (file: File) => dispatch({ type: 'open-file', file, skipOcr: skipOcr.checked });
file.addEventListener('change', () => {
  const selection = file.files?.[0];
  if (selection) openFile(selection);
  file.value = '';
});

document.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
document.addEventListener('drop', (event) => {
  const selection = event.dataTransfer?.files[0];
  if (selection) {
    event.preventDefault();
    openFile(selection);
  }
});
document.addEventListener('paste', (event) => {
  const files = Array.from(event.clipboardData?.files ?? []);
  const selection = files.find(({ type }) => type === 'image/png' || type === 'image/jpeg') ?? files[0];
  if (selection) {
    event.preventDefault();
    openFile(selection);
  }
});

for (const example of examples) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.example = example.name;
  button.textContent = example.name;
  button.addEventListener('click', () => dispatch({ type: 'open-example', id: example.id, skipOcr: skipOcr.checked }));
  element('examples').append(button, ' ');
}
element('cancel').addEventListener('click', () => dispatch({ type: 'cancel' }));

const preview = element<HTMLImageElement>('image');
const previewFigure = element('preview');
const details = element<HTMLDetailsElement>('manual');
const chartDetails = element<HTMLDetailsElement>('chart-details');
const mark = element<HTMLSelectElement>('mark');
const orientation = element<HTMLSelectElement>('orientation');
const manualBars = element('manual-bars');
const addBar = element<HTMLButtonElement>('add-bar');

element('manual-next').addEventListener('click', () => {
  details.open = true;
  element('mark').focus();
});

function editManual(edit: (manual: ManualInput) => void): void {
  const chart = controller.getState().chart;
  if (!chart) return;
  const manual = structuredClone(chart.manual);
  edit(manual);
  dispatch({ type: 'set-manual', manual });
}

interface Coordinate {
  input: HTMLInputElement;
  title: string;
  direction: 'value' | 'cross';
}

const axisCoordinates: Coordinate[] = [
  { input: element('tick-1'), title: 'First axis position', direction: 'value' },
  { input: element('tick-2'), title: 'Second axis position', direction: 'value' },
  { input: element('tick-3'), title: 'Third axis position', direction: 'value' },
  { input: element('baseline'), title: 'Bar baseline', direction: 'value' },
];

const tickValues = [element<HTMLInputElement>('value-1'), element<HTMLInputElement>('value-2'), element<HTMLInputElement>('value-3')];
for (const index of [0, 1, 2] as const) {
  const input = axisCoordinates[index].input;
  input.addEventListener('input', () => editManual((manual) => { (manual.ticks[index] ??= { pixel: null, value: null }).pixel = numeric(input); }));
  tickValues[index].addEventListener('input', () => editManual((manual) => { (manual.ticks[index] ??= { pixel: null, value: null }).value = numeric(tickValues[index]); }));
}
const baseline = axisCoordinates[3].input;
baseline.addEventListener('input', () => editManual((manual) => { manual.baseline = numeric(baseline); }));
orientation.addEventListener('change', () => editManual((manual) => {
  manual.orientation = orientation.value === 'horizontal' ? 'horizontal' : 'vertical';
  manual.baseline = null;
  manual.bars = [];
  for (const tick of manual.ticks) if (tick) tick.pixel = null;
}));
addBar.addEventListener('click', () => {
  editManual((manual) => manual.bars.push({ tip: null, start: null, end: null }));
  barCoordinates.at(-1)?.[0].input.focus();
});

let barCoordinates: Coordinate[][] = [];
function makeBarFields(count: number): void {
  manualBars.replaceChildren();
  barCoordinates = [];
  for (let index = 0; index < count; index++) {
    const fieldset = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = `Bar ${index + 1}`;
    fieldset.append(legend);
    const coordinates: Coordinate[] = [];
    for (const [key, name] of [['tip', 'tip'], ['start', 'first side edge'], ['end', 'second side edge']] as const) {
      const title = `Bar ${index + 1} ${name}`;
      const input = document.createElement('input');
      input.id = `bar-${index}-${key}`;
      input.type = 'number';
      input.step = 'any';
      input.min = '0';
      const label = document.createElement('label');
      label.htmlFor = input.id;
      label.textContent = `${title} (px)`;
      input.addEventListener('input', () => editManual((manual) => { manual.bars[index][key] = numeric(input); }));
      coordinates.push({ input, title, direction: key === 'tip' ? 'value' : 'cross' });
      fieldset.append(label, ' ', input, ' ');
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = `Remove bar ${index + 1} marking`;
    remove.addEventListener('click', () => {
      editManual((manual) => { manual.bars.splice(index, 1); });
      addBar.focus();
    });
    fieldset.append(remove);
    manualBars.append(fieldset);
    barCoordinates.push(coordinates);
  }
  const previous = mark.value;
  mark.replaceChildren(...[...axisCoordinates, ...barCoordinates.flat()].map(({ input, title }) => new Option(title, input.id)));
  if (Array.from(mark.options).some(({ value }) => value === previous)) mark.value = previous;
}
makeBarFields(0);

preview.addEventListener('click', (event) => {
  const chart = controller.getState().chart;
  if (!details.open || !chart?.image) return;
  const coordinate = [...axisCoordinates, ...barCoordinates.flat()].find(({ input }) => input.id === mark.value);
  if (!coordinate) return;
  const bounds = preview.getBoundingClientRect();
  const x = chart.image.width * event.offsetX / bounds.width;
  const y = chart.image.height * event.offsetY / bounds.height;
  const vertical = chart.manual.orientation === 'vertical';
  const pixel = vertical === (coordinate.direction === 'value') ? y : x;
  coordinate.input.value = String(Math.round(pixel));
  coordinate.input.dispatchEvent(new Event('input'));
  coordinate.input.focus({ preventScroll: true });
});

let labelFields: { input: HTMLInputElement; raw: HTMLTableCellElement; status: HTMLTableCellElement }[] = [];
function renderLabels(chart: ChartDocument | null, newImage: boolean): void {
  const labels = chart?.labels ?? [];
  const note = chart?.scaleNote;
  element('reads').hidden = labels.length === 0 && !note;
  const scale = element('scale-note');
  scale.hidden = !note;
  if (note) {
    text(scale, note.multiplier === undefined
      ? `Axis scale note: ${note.text || 'unreadable'}. Enter the full values using manual calibration.`
      : `Axis scale note: ${note.text}. Displayed values include its multiplier and offset.`);
  }
  if (newImage || labelFields.length !== labels.length) {
    const body = element('label-rows');
    body.replaceChildren();
    labelFields = labels.map(({ pixel }, index) => {
      const row = tableRow(String(pixel), []);
      const raw = row.insertCell();
      const cell = row.insertCell();
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.id = `ocr-label-${index}`;
      const label = document.createElement('label');
      label.htmlFor = input.id;
      label.textContent = `Value at pixel ${pixel}`;
      cell.append(label, ' ', input);
      const status = row.insertCell();
      input.addEventListener('input', () => dispatch({ type: 'edit-label', index, value: numeric(input) }));
      body.append(row);
      return { input, raw, status };
    });
  }
  for (const [index, label] of labels.entries()) {
    const { input, raw, status } = labelFields[index];
    reflect(input, label.value);
    text(raw, label.initialText === undefined ? label.text || 'Unreadable' : `${label.initialText} → ${label.text}`);
    text(status, { read: 'Read', repaired: 'Repaired', rejected: 'Rejected', typed: 'Typed by user' }[label.status]);
  }
}

function renderManual(chart: ChartDocument | null): void {
  details.hidden = !chart?.image;
  if (!chart?.image) {
    details.open = false;
    return;
  }
  const manual = chart.manual;
  orientation.value = manual.orientation;
  reflect(baseline, manual.baseline);
  for (const index of [0, 1, 2] as const) {
    reflect(axisCoordinates[index].input, manual.ticks[index]?.pixel ?? null);
    reflect(tickValues[index], manual.ticks[index]?.value ?? null);
  }
  if (barCoordinates.length !== manual.bars.length) makeBarFields(manual.bars.length);
  for (const [index, { tip, start, end }] of manual.bars.entries()) {
    [tip, start, end].forEach((value, field) => reflect(barCoordinates[index][field].input, value));
  }
}

function renderTickMarks(chart: ChartDocument | null): void {
  previewFigure.toggleAttribute('data-marking', details.open);
  const tickMarks = element('tick-marks');
  if (!details.open || !chart?.image) {
    tickMarks.replaceChildren();
    return;
  }
  const horizontal = chart.manual.orientation === 'horizontal';
  const extent = horizontal ? chart.image.width : chart.image.height;
  tickMarks.replaceChildren(...chart.manual.ticks.flatMap((tick) => {
    if (!tick || tick.pixel === null) return [];
    const line = document.createElement('span');
    line.className = horizontal ? 'tick-mark horizontal' : 'tick-mark';
    line.style[horizontal ? 'left' : 'top'] = `${tick.pixel / extent * 100}%`;
    return [line];
  }));
}

details.addEventListener('toggle', () => {
  const state = controller.getState();
  if (details.open && (state.phase === 'result' || state.phase === 'no-finding')) chartDetails.open = true;
  renderTickMarks(state.chart);
});

function renderGeometry(state: AppState): void {
  const result = state.phase === 'result' || state.phase === 'no-finding' ? state.analysis.overlay : null;
  const detected = state.chart?.geometry.bars;
  const axis = state.chart?.geometry.axis;
  const bars = result?.bars ?? detected?.bars ?? [];
  const direction = result?.orientation ?? detected?.orientation ?? axis?.orientation;
  element('overlay').hidden = !direction;
  if (!direction) return;
  const baselinePixel = result?.baseline ?? detected?.baseline ?? axis?.baseline;
  const ticks = result?.ticks ?? axis?.ticks.map(({ pixel }) => pixel) ?? [];
  text(element('geometry-summary'), `${direction === 'vertical' ? 'Vertical' : 'Horizontal'} value axis. Baseline: ${baselinePixel} px. Tick positions: ${ticks.join(', ') || 'unavailable'}.`);
  element('geometry-rows').replaceChildren(...bars.map(({ rect, tip }, index) =>
    tableRow(String(index + 1), [rect.x, rect.y, rect.width, rect.height, tip])));
}

const range = element<HTMLInputElement>('axis-start');
const play = element<HTMLButtonElement>('play-axis');
const factorSummary = element('factor-summary');
const originalPlot = document.querySelector<SVGSVGElement>('#original-chart')!;
const redrawPlot = document.querySelector<SVGSVGElement>('#redraw-chart')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let animationFrame = 0;

function stopPlayback(): void {
  if (!animationFrame) return;
  cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  factorSummary.removeAttribute('aria-busy');
  text(play, 'Play to zero');
}

range.addEventListener('input', () => {
  stopPlayback();
  dispatch({ type: 'set-axis-start', value: range.valueAsNumber });
});

reducedMotion.addEventListener('change', ({ matches }) => {
  if (matches && animationFrame) {
    stopPlayback();
    dispatch({ type: 'set-axis-start', value: 0 });
  }
});

play.addEventListener('click', () => {
  if (animationFrame) {
    stopPlayback();
    return;
  }
  const state = controller.getState();
  if (state.phase !== 'result' && state.phase !== 'no-finding') return;
  const { originalStart } = state.comparison;
  if (reducedMotion.matches) {
    dispatch({ type: 'set-axis-start', value: 0 });
    return;
  }
  const start = performance.now();
  factorSummary.setAttribute('aria-busy', 'true');
  text(play, 'Stop playback');
  function animate(now: number): void {
    const elapsed = Math.min((now - start) / 3000, 1);
    dispatch({ type: 'set-axis-start', value: originalStart * (1 - elapsed) });
    if (elapsed < 1) animationFrame = requestAnimationFrame(animate);
    else stopPlayback();
  }
  dispatch({ type: 'set-axis-start', value: originalStart });
  animationFrame = requestAnimationFrame(animate);
});

let plottedAnalysis: Analysis | undefined;
let plot: {
  layout: ReturnType<typeof plotLayout>;
  extent: ReturnType<typeof plotExtent>;
  colours: ReturnType<typeof redrawColours>;
} | undefined;

function smallestPair(comparison: Comparison) {
  return comparison.pairs.find((pair) => pair.comparison === 'smallest-largest');
}

const quantities = [
  'First length (px)', 'Second length (px)', 'Absolute length change (px)', 'Drawn change ÷ first length',
  'First value', 'Second value', 'Absolute value change', 'Value change ÷ first value', 'Lie Factor',
];

function renderArithmetic(target: HTMLElement, comparison: Comparison): void {
  const columns = (['smallest-largest', 'first-last'] as const).map((name) => {
    const pair = comparison.pairs.find(({ comparison }) => comparison === name);
    return pair ? [
      ...pair.lengths, pair.lengthChange, pair.drawnRatio, ...pair.values, pair.valueChange, pair.dataRatio, pair.factor,
    ] : [];
  });
  target.replaceChildren(...quantities.map((name, index) =>
    tableRow(name, columns.map((values) => display(values[index])))));
}

function renderOriginal(analysis: Analysis, originalStart: number, image: ImageInfo): void {
  const original = compare(analysis, originalStart);
  const layout = plotLayout(analysis.overlay, image);
  plot = { layout, extent: plotExtent(analysis), colours: redrawColours(analysis.overlay.bars, preview) };
  previewFigure.toggleAttribute('data-aligned', Boolean(layout.source));
  if (layout.source) {
    previewFigure.style.setProperty('--image-width', `${image.width * layout.source.scale / frameWidth * 100}%`);
    previewFigure.style.setProperty('--image-inset', `${layout.source.inset / frameWidth * 100}%`);
    previewFigure.style.setProperty('--frame-ratio', `${frameWidth} / ${layout.height}`);
  }
  const smallest = smallestPair(original);
  const pair = smallest ?? original.pairs[0];
  const factor = pair ? `${factorLabel(pair.factor)}×` : '';
  const print = element('factor-value');
  print.classList.toggle('compact', factor.length > 7);
  text(print, factor);
  text(element('factor-formula'), pair ? factorEquation(pair.drawnRatio, pair.dataRatio, pair.factor) : '');
  const barNames = smallest
    ? (smallest.lengths[0] < smallest.lengths[1] ? 'shortest and tallest bars' : 'tallest and shortest bars')
    : 'first and last bars';
  const values = pair?.values.map((value) => calibratedLabel(value, analysis.calibration.slope));
  text(element('factor-pair'), values ? `${values.join(' to ')}, the ${barNames}` : '');
  const labels = analysis.redraw.bars.map(({ value }) => calibratedLabel(value, analysis.calibration.slope));
  preview.alt = `Original image. Starts at ${calibratedLabel(originalStart, analysis.calibration.slope)}. Bar values: ${labels.join(', ')}.`;
  renderArithmetic(element('original-factor-rows'), original);
}

preview.addEventListener('load', () => {
  const state = controller.getState();
  if (!plot || !plottedAnalysis?.overlay.bars.some(({ colour }) => !colour) ||
      (state.phase !== 'result' && state.phase !== 'no-finding')) return;
  plot.colours = redrawColours(plottedAnalysis.overlay.bars, preview);
  drawPlot(redrawPlot, state.analysis, state.comparison, plot.extent, plot.layout, plot.colours);
});

function renderResult(state: AppState): void {
  const ready = state.phase === 'result' || state.phase === 'no-finding';
  element('result').hidden = !ready;
  element('baseline-value').hidden = !ready;
  element('redraw-baseline').hidden = !ready;
  element('axis-tools').hidden = !ready;
  element('original-factor').hidden = !ready;
  element('comparison-pending').hidden = ready;
  element('redraw-placeholder').hidden = ready;
  redrawPlot.toggleAttribute('hidden', !ready);
  element('image-caption').hidden = ready;
  const canMark = Boolean(state.chart?.image) && !ready && state.phase !== 'working';
  element('manual-next').hidden = !canMark;
  if (!ready) {
    stopPlayback();
    plottedAnalysis = undefined;
    plot = undefined;
    previewFigure.removeAttribute('data-aligned');
    preview.alt = 'Original chart image';
    const unreadable = state.phase === 'unsupported' && state.code === 'labels';
    text(element('pending-title'), unreadable ? 'Axis values could not be read'
      : state.phase === 'working' ? 'Reading the chart' : 'No comparison yet');
    text(element('pending-help'), canMark ? 'Enter the values and mark their positions.'
      : state.phase === 'working' ? 'Looking for the bars and axis values.' : 'Choose a chart image or try an example.');
    text(factorSummary, '');
    return;
  }

  const { analysis, comparison } = state;
  const { originalStart, axisStart } = comparison;
  if (analysis !== plottedAnalysis) {
    stopPlayback();
    renderOriginal(analysis, originalStart, state.chart.image!);
    plottedAnalysis = analysis;
  }
  const startLabel = calibratedLabel(axisStart, analysis.calibration.slope);
  text(element('baseline-value'), `Starts at ${calibratedLabel(originalStart, analysis.calibration.slope)}`);
  text(element('redraw-baseline'), `Starts at ${startLabel}`);
  element('axis-control').hidden = originalStart === 0;
  play.hidden = originalStart === 0;
  range.max = String(originalStart);
  range.value = String(axisStart);
  range.style.setProperty('--range-progress', `${originalStart ? axisStart / originalStart * 100 : 0}%`);
  text(element('axis-value'), startLabel);
  range.setAttribute('aria-valuetext', startLabel);
  if (plot) drawPlot(redrawPlot, analysis, comparison, plot.extent, plot.layout, plot.colours);

  const current = smallestPair(comparison) ?? comparison.pairs[0];
  const currentText = current ? `${factorLabel(current.factor)}×` : 'Unavailable';
  const currentLabel = 'Redraw Lie Factor';
  if (factorSummary.textContent !== `${currentLabel} ${currentText}`) {
    const value = document.createElement('strong');
    value.textContent = currentText;
    factorSummary.replaceChildren(`${currentLabel} `, value);
  }

  renderArithmetic(element('factor-rows'), comparison);
  element('redraw-rows').replaceChildren(...analysis.redraw.bars.map(({ label, value }, index) =>
    tableRow(label, [display(value), display(comparison.lengths[index])])));
}

let shownImage: ImageInfo | null = null;
let lastChart: ChartDocument | null | undefined;
let lastAnalysis: Analysis | undefined;
controller.subscribe((state) => {
  const ready = state.phase === 'result' || state.phase === 'no-finding';
  const noAxisValues = state.phase === 'unsupported' && state.code === 'labels' &&
    state.chart.labels.every(({ value }) => value === null);
  const status = element('status');
  status.classList.toggle('visually-hidden', ready || noAxisValues);
  const message = ready
    ? [`The original axis starts at ${calibratedLabel(state.comparison.originalStart, state.analysis.calibration.slope)}.`,
      ...state.analysis.verdict.findings.filter(({ code }) => code !== 'truncated-axis').map(({ message }) => message)].join(' ')
    : state.message;
  text(status, message);
  element('working').hidden = state.phase !== 'working';
  if (state.phase === 'working') element<HTMLProgressElement>('progress').value = state.progress.completed;
  const image = state.chart?.image ?? null;
  const newImage = image !== shownImage;
  if (newImage) {
    shownImage = image;
    if (image) {
      preview.src = image.source;
      const caption = `${state.chart?.name} (${image.width} × ${image.height} px)`;
      text(element('image-caption'), caption);
      text(element('image-metadata'), caption);
    } else {
      preview.removeAttribute('src');
    }
  }
  const analysis = ready ? state.analysis : undefined;
  if (state.chart !== lastChart || analysis !== lastAnalysis) {
    lastChart = state.chart;
    lastAnalysis = analysis;
    previewFigure.hidden = !image;
    for (const button of element('examples').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.example === state.chart?.name));
    }
    if (!image) chartDetails.open = false;
    renderLabels(state.chart, newImage);
    renderManual(state.chart);
    if (newImage && state.chart?.mode === 'manual') details.open = true;
    if (ready && details.open) chartDetails.open = true;
    const detected = state.chart?.geometry.bars;
    const bars = analysis?.overlay.bars ?? detected?.bars ?? [];
    originalPlot.toggleAttribute('hidden', !image || !bars.length);
    if (image && bars.length) drawOriginal(originalPlot, image, bars,
      (analysis?.overlay.orientation ?? detected?.orientation) === 'horizontal', analysis);
    renderTickMarks(state.chart);
    renderGeometry(state);
    chartDetails.hidden = !analysis && element('reads').hidden && element('overlay').hidden;
  }
  renderResult(state);
});

dispatch({ type: 'open-example', id: examples[0].id });
