import type {
  AxisDetection, BarDetection, BarMeasurement, BarRedrawSpec, Calibration, Colour, Orientation, PairMeasurement, Rect, Verdict,
} from '../core/index.ts';

export interface Example {
  id: string;
  name: string;
  image: string;
}

export interface ImageInfo {
  source: string;
  width: number;
  height: number;
}

export interface Geometry {
  bars: BarDetection | null;
  axis: AxisDetection | null;
}

export interface AxisLabel {
  pixel: number;
  text: string;
  initialText?: string;
  value: number | null;
  status: 'read' | 'repaired' | 'rejected' | 'typed';
}

export interface ScaleNote {
  region: Rect;
  text: string;
  multiplier?: number;
  offset?: number;
}

export interface TickDraft {
  pixel: number | null;
  value: number | null;
}

export interface BarDraft {
  tip: number | null;
  start: number | null;
  end: number | null;
}

export interface ManualInput {
  orientation: Orientation;
  ticks: [TickDraft, TickDraft, TickDraft?];
  baseline: number | null;
  bars: BarDraft[];
}

export interface ChartDocument {
  name: string;
  image: ImageInfo | null;
  geometry: Geometry;
  labels: AxisLabel[];
  scaleNote: ScaleNote | null;
  mode: 'automatic' | 'edited' | 'manual';
  manual: ManualInput;
}

export interface Overlay {
  orientation: Orientation;
  baseline: number;
  bars: { rect: Rect; tip: number; colour: Colour | null }[];
  ticks: number[];
  plot: Rect | null;
}

export interface Analysis {
  overlay: Overlay;
  calibration: Calibration;
  measurement: BarMeasurement;
  verdict: Verdict;
  redraw: BarRedrawSpec;
}

// Animated lengths use the original pixels-per-unit scale. Values come from the fixed calibration.
export interface Comparison {
  axisStart: number;
  originalStart: number;
  lengths: (number | null)[];
  pairs: {
    comparison: PairMeasurement['comparison'];
    indices: [number, number];
    lengths: [number, number];
    values: [number, number];
    lengthChange: number;
    valueChange: number;
    drawnRatio: number;
    dataRatio: number;
    factor: number;
  }[];
}

export const unsupportedMessages = {
  format: 'Choose, drop, or paste a PNG or JPEG image.',
  size: 'This image is too large. Use a PNG or JPEG under 20 MiB with at most 16 million pixels.',
  bars: 'Bars could not be identified. Mark the baseline and at least two bars, then enter two axis positions and values.',
  manual: 'Enter two axis positions and values to measure the bars.',
  labels: 'The axis labels could not establish a reliable scale. Correct the labels or enter two axis positions and values.',
  scale: 'This scale cannot be measured with a linear comparison. Check the values or try a chart with a linear scale.',
  comparison: 'These bars do not support a numerical comparison. Check the baseline, bar tips, and axis values, or try another chart.',
};

export const errorMessages = {
  decode: 'The image could not be opened. Export it again as PNG or JPEG and try again.',
  ocr: 'Text recognition could not finish. Enter two axis positions and values, or reload to try recognition again.',
  processing: 'Analysis could not finish. Try opening the image again or use a smaller image.',
  calibration: 'Check the numeric label values, or enter two distinct axis positions with different values.',
  geometry: 'Check the baseline and bar markings. Enter at least two non-overlapping bars with tips on the same side of the baseline.',
};

export type UnsupportedCode = keyof typeof unsupportedMessages;
export type ErrorCode = keyof typeof errorMessages;

export interface Progress {
  stage: 'decode' | 'geometry' | 'ocr' | 'measure';
  completed: 0 | 1 | 2 | 3;
  total: 4;
}

export type Outcome =
  | { phase: 'unsupported'; code: UnsupportedCode; message: string }
  | { phase: 'error'; code: ErrorCode; message: string }
  | { phase: 'result' | 'no-finding'; message: string; analysis: Analysis; comparison: Comparison };

export type AppState =
  | { phase: 'empty'; message: string; chart: null }
  | { phase: 'working'; message: string; chart: ChartDocument; progress: Progress }
  | (Outcome & { chart: ChartDocument });

export type Action =
  | { type: 'open-file'; file: File; skipOcr?: boolean }
  | { type: 'open-example'; id: string; skipOcr?: boolean }
  | { type: 'cancel' }
  | { type: 'edit-label'; index: number; value: number | null }
  | { type: 'set-manual'; manual: ManualInput }
  | { type: 'set-axis-start'; value: number };
