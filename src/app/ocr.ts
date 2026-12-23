import Tesseract from 'tesseract.js';
import { bitmap, numericOptions } from '../core/tesseract-image.ts';
import type { OcrProvider } from '../core/index.ts';
import { dataBytes } from './decode.ts';
import type { WorkerRequest } from './protocol.ts';

export function browserOcr({ script, model }: WorkerRequest['ocr']): OcrProvider {
  let pending: Promise<Tesseract.Worker> | undefined;
  let worker: Tesseract.Worker | undefined;

  async function start(): Promise<Tesseract.Worker> {
    const url = URL.createObjectURL(script);
    const modelUrl = URL.createObjectURL(new Blob([dataBytes(model)]));
    let rejectStartup: (reason: Error) => void = () => {};
    const failed = new Promise<never>((_, reject) => { rejectStartup = reject; });
    try {
      worker = await Promise.race([
        Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
          // Tesseract appends the language filename. The fragment keeps it outside the blob URL.
          langPath: `${modelUrl}#model`,
          workerPath: url,
          corePath: `${url}#core.js`,
          workerBlobURL: false,
          cacheMethod: 'none',
          errorHandler: () => rejectStartup(new Error('OCR initialization failed')),
        }),
        failed,
      ]);
      await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE, user_defined_dpi: '150' });
      return worker;
    } finally {
      URL.revokeObjectURL(url);
      URL.revokeObjectURL(modelUrl);
    }
  }

  return {
    async recognize(image) {
      const engine = await (pending ??= start());
      return (await engine.recognize(bitmap(image))).data.text;
    },
    async recognizeNumeric(image, kind) {
      const engine = await (pending ??= start());
      return (await engine.recognize(bitmap(image, true), numericOptions(kind))).data.text;
    },
    async close() {
      await worker?.terminate();
    },
  };
}
