/** Public core API for RGBA chart geometry, calibration, measurement and optional local OCR. */
export type { Image, Rect, Colour, Orientation, Bar, BarDetection, AxisTick, AxisDetection } from './types.ts';
export { MAX_IMAGE_PIXELS, validateImage } from './image.ts';
export { detectAxis, detectBars, detectGeometry } from './detection.ts';
export type { DetectionOptions } from './detection.ts';
export { calibrate, calibrateManual, calibrateOcr, pixelToValue } from './calibration.ts';
export type { TickPoint, Residual, Calibration, CalibrationOptions, OcrTickAdjustment } from './calibration.ts';
export { parseTickLabel, readTickLabels } from './ocr.ts';
export type { OcrProvider, TickRegion, TickRead } from './ocr.ts';
export { readAutomaticBarScale } from './automatic-ocr.ts';
export { createTesseractProvider } from './tesseract.ts';
export type { TesseractOptions } from './tesseract.ts';
export { measure } from './measurement.ts';
export type {
  BarInput, LinePoint, LineInput, MeasureInput, EvidenceCode, RefusalCode, Refusal, PairMetrics, PairMeasurement,
  BarMeasurement, LineMetrics, LineMeasurement, Measurement,
} from './measurement.ts';
export { verdict, redrawSpec } from './report.ts';
export type { FindingCode, AdvisoryCode, Verdict, BarRedrawSpec, LineRedrawSpec, RedrawSpec } from './report.ts';
