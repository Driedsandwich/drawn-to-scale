import coreScript from 'tesseract.js-core/tesseract-core-lstm.wasm.js?raw';
import workerScript from 'tesseract.js/dist/worker.min.js?raw';
import model from '../../vendor/ocr/eng.traineddata.gz?inline';
import WorkerBundle from './worker.ts?worker&inline';
import type { AnalysisWorker, WorkerRequest, WorkerUpdate } from './protocol.ts';

const script = new Blob([coreScript, '\n', workerScript.replace(/\n?\/\/# sourceMappingURL=.*$/, '')], {
  type: 'text/javascript',
});

export function createBrowserWorker(): AnalysisWorker {
  const worker = new WorkerBundle();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  return {
    start(request, update, failed) {
      const payload: WorkerRequest = { ...request, ocr: { script, model } };
      worker.onmessage = (event: MessageEvent<WorkerUpdate>) => update(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        failed();
      };
      worker.onmessageerror = failed;
      timeout = setTimeout(failed, 90_000);
      worker.postMessage(payload);
    },
    terminate() {
      clearTimeout(timeout);
      worker.terminate();
    },
  };
}
