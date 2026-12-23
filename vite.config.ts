import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const notices = {
  'project.txt': 'LICENSE',
  'english-model.txt': 'vendor/ocr/LICENSE',
  'tesseract-js.txt': 'node_modules/tesseract.js/LICENSE.md',
  'tesseract-core.txt': 'node_modules/tesseract.js-core/LICENSE',
  'ocr-worker-notices.txt': 'node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt',
  'bmp-js.txt': 'node_modules/bmp-js/LICENSE',
  'idb-keyval.txt': 'node_modules/idb-keyval/LICENCE',
  'is-url.txt': 'node_modules/is-url/LICENSE-MIT',
  'regenerator-runtime.txt': 'node_modules/regenerator-runtime/LICENSE',
  'wasm-feature-detect.txt': 'node_modules/wasm-feature-detect/LICENSE',
  'zlibjs.txt': 'node_modules/zlibjs/LICENSE',
};

export default defineConfig({
  base: './',
  assetsInclude: ['**/*.traineddata.gz'],
  plugins: [{
    name: 'bundle-license-notices',
    generateBundle() {
      for (const [name, path] of Object.entries(notices)) {
        this.emitFile({ type: 'asset', fileName: `licenses/${name}`, source: readFileSync(new URL(path, import.meta.url)) });
      }
    },
  }],
});
