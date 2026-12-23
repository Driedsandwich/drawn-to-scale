import type { ChartDocument, Outcome, Progress } from './state.ts';

export type ImageSource = { file: File } | { image: string };

export interface AnalysisRequest {
  source: ImageSource;
  skipOcr: boolean;
}

export interface WorkerRequest extends AnalysisRequest {
  ocr: { script: Blob; model: string };
}

export type WorkerUpdate =
  | { type: 'progress'; progress: Progress; message: string }
  | { type: 'chart'; chart: Partial<Pick<ChartDocument, 'image' | 'geometry' | 'labels' | 'scaleNote'>> }
  | { type: 'done'; outcome: Outcome };

export interface AnalysisWorker {
  start(request: AnalysisRequest, update: (event: WorkerUpdate) => void, failed: () => void): void;
  terminate(): void;
}
