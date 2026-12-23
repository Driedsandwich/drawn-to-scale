/** Row-major, straight-alpha RGBA with four bytes per pixel. */
export interface Image {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Pixel rectangle with exclusive right and bottom edges. Coordinates increase right and down. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** RGB channels in the range 0–255, estimated from interior pixels. */
export type Colour = readonly [red: number, green: number, blue: number];
export type Orientation = 'vertical' | 'horizontal';

export interface Bar {
  rect: Rect;
  colour: Colour;
  /** Heuristic in [0, 1] based on fill coverage and alignment. */
  confidence: number;
  /** Pixel coordinate on the value axis opposite the shared baseline. */
  tip: number;
}

/** Bars in reading order, from left to right or top to bottom. */
export interface BarDetection {
  orientation: Orientation;
  /** The shared drawn origin in pixels, which may represent a nonzero value. */
  baseline: number;
  bars: Bar[];
  /** Additional image evidence that prevents a supported bar comparison. */
  issue?: 'possible-missing-bars' | 'stacked-bars';
}

export interface AxisTick {
  /** Pixel along the value axis. */
  pixel: number;
  /** Suggested image crop for a possible tick label, when there is room outside the plot. */
  labelRegion?: Rect;
  source: 'tick' | 'gridline' | 'both';
}

export interface AxisDetection {
  orientation: Orientation;
  plot: Rect;
  /** The plot extent was inferred from straight lines or from the bounds of detected bars. */
  plotSource: 'lines' | 'bars';
  baseline: number;
  baselineSource: 'line' | 'bars';
  ticks: AxisTick[];
  /** Horizontal lines are specified by y, vertical lines by x. Excludes identified axis rails. */
  gridlines: { horizontal: number[]; vertical: number[] };
}
