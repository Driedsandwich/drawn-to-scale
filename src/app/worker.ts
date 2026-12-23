import { detectGeometry, readAutomaticBarScale } from '../core/index.ts';
import { evidenceMessage } from '../core/measurement.ts';
import { analyze, failure, unsupported } from './analysis.ts';
import { decode } from './decode.ts';
import { browserOcr } from './ocr.ts';
import type { WorkerRequest, WorkerUpdate } from './protocol.ts';
import type { AxisLabel, Outcome } from './state.ts';

const send = (message: WorkerUpdate) => self.postMessage(message);

async function run({ source, ocr, skipOcr }: WorkerRequest): Promise<Outcome> {
  let decoded;
  try {
    decoded = await decode(source);
  } catch {
    return failure('decode');
  }
  if ('issue' in decoded) return unsupported(decoded.issue);
  const { image, info } = decoded;
  send({ type: 'chart', chart: { image: info } });
  send({ type: 'progress', progress: { stage: 'geometry', completed: 1, total: 4 }, message: 'Finding bars and axis positions…' });
  const geometry = detectGeometry(image);
  send({ type: 'chart', chart: { geometry } });
  if (!geometry.bars) return unsupported('bars');
  if (geometry.bars.issue) return unsupported('comparison', evidenceMessage(geometry.bars.issue));
  if (skipOcr) return unsupported('manual');
  if (!geometry.axis) return unsupported('labels');

  send({ type: 'progress', progress: { stage: 'ocr', completed: 2, total: 4 }, message: 'Reading axis labels…' });
  const provider = browserOcr(ocr);
  let scale;
  try {
    scale = await readAutomaticBarScale(image, geometry.axis, geometry.bars, provider);
  } catch {
    return failure('ocr');
  } finally {
    await provider.close?.();
  }
  const adjustments = new Map(scale.calibration?.ocr?.adjustments.map((read) => [read.pixel, read]));
  const labels = scale.reads.map(({ pixel, text, value }, index): AxisLabel => {
    const adjustment = adjustments.get(pixel);
    const initial = scale.initialReads?.[index]?.text;
    const initialText = initial !== undefined && initial !== text ? initial : undefined;
    const raw = { pixel, text, value, ...(initialText === undefined ? {} : { initialText }) };
    if (scale.ambiguousFormat) return { ...raw, value: null, status: 'rejected' };
    if (adjustment?.status === 'repaired') return { ...raw, value: adjustment.repairedValue, status: 'repaired' };
    if (adjustment?.status === 'rejected' || value === null) return { ...raw, status: 'rejected' };
    return { ...raw, status: initialText === undefined ? 'read' : 'repaired' };
  });
  send({ type: 'chart', chart: { labels, scaleNote: scale.scaleNote ?? null } });
  if (scale.reason || !scale.calibration) return unsupported('labels', scale.reason);
  send({ type: 'progress', progress: { stage: 'measure', completed: 3, total: 4 }, message: 'Calibrating the axis and measuring bars…' });
  const pixels = new Set([...geometry.axis.ticks, ...labels].map(({ pixel }) => pixel));
  return analyze(geometry, scale.calibration, [...pixels].sort((a, b) => a - b));
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  void run(event.data)
    .catch(() => failure('processing'))
    .then((outcome) => send({ type: 'done', outcome }));
});
