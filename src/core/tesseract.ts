import { bitmap, numericOptions } from './tesseract-image.ts';
import type { OcrProvider } from './ocr.ts';

export interface TesseractOptions {
  /** Local directory containing the language model. In browsers this is a root-relative asset path. */
  modelDirectory: string;
  /** Whether the traineddata file ends in .gz. Defaults to true. */
  gzip?: boolean;
  /** Single language code corresponding to the model. Defaults to eng. */
  language?: string;
  /** Required in a browser. Supply root-relative paths served with the app. */
  browserAssets?: { workerPath: string; corePath: string };
}

function localAsset(path: string): boolean {
  return /^\/(?!\/)[a-zA-Z0-9_./-]+$/.test(path);
}

/** Create an optional OCR adapter. Its package and worker are initialized on the first recognition. */
export function createTesseractProvider(options: TesseractOptions): OcrProvider {
  const { modelDirectory, language = 'eng', gzip = true, browserAssets } = options;
  if (!/^[a-zA-Z0-9_]+$/.test(language) || !modelDirectory.trim()) {
    throw new RangeError('Supply a local traineddata directory and a single language code.');
  }
  const node = typeof process !== 'undefined' && Boolean(process.versions?.node);
  if (node && (/^[/\\]{2}|:\/\/|^[\w+.-]+:(?![/\\])/.test(modelDirectory) || modelDirectory !== modelDirectory.trim())) {
    throw new RangeError('Node OCR requires a local filesystem directory.');
  }
  if (!node && (!browserAssets || !localAsset(modelDirectory))) throw new RangeError('Browser OCR requires local worker and core assets.');
  if (browserAssets && (!localAsset(browserAssets.workerPath) || !localAsset(browserAssets.corePath))) {
    throw new RangeError('Browser OCR assets must use root-relative paths.');
  }

  async function start() {
    const { createWorker, PSM, OEM } = (await import('tesseract.js')).default;
    let rejectStartup: (error: Error) => void = () => {};
    const failure = new Promise<never>((_, reject) => { rejectStartup = reject; });
    const worker = await Promise.race([
      createWorker(language, OEM.LSTM_ONLY, {
        ...browserAssets,
        langPath: modelDirectory,
        gzip,
        cacheMethod: 'none',
        workerBlobURL: false,
        errorHandler: (error: unknown) => rejectStartup(new Error('Local OCR worker failed to initialize or recognize a label.', { cause: error })),
      }),
      failure,
    ]);
    try {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, user_defined_dpi: '150' });
      return worker;
    } catch (error) {
      await worker.terminate();
      throw error;
    }
  }

  let pending: ReturnType<typeof start> | undefined;
  let closed = false;
  return {
    async recognize(image) {
      if (closed) throw new Error('The OCR provider has been closed.');
      const encoded = bitmap(image);
      const worker = await (pending ??= start());
      const result = await worker.recognize(encoded);
      return result.data.text;
    },
    async recognizeNumeric(image, kind) {
      if (closed) throw new Error('The OCR provider has been closed.');
      const encoded = bitmap(image, true);
      const worker = await (pending ??= start());
      const result = await worker.recognize(encoded, numericOptions(kind));
      return result.data.text;
    },
    async close() {
      if (!closed) {
        closed = true;
        const worker = await pending?.catch(() => undefined);
        await worker?.terminate();
      }
    },
  };
}
