# Dependencies and licences

## Direct runtime dependencies

| Package | Version | Licence | Use |
| --- | --- | --- | --- |
| pngjs | 7.0.0 | MIT | PNG decode in the CLI and encode in the synthetic sample tool |
| jpeg-js | 0.4.4 | BSD-3-Clause | JPEG decode in the CLI and JPEG round trips in synthetic tests |
| tesseract.js | 7.0.0 | Apache-2.0 | Browser OCR and optional local CLI OCR |

## Transitive runtime dependencies of the optional OCR adapter

| Package | Version | Licence |
| --- | --- | --- |
| bmp-js | 0.1.0 | MIT |
| idb-keyval | 6.3.0 | Apache-2.0 |
| is-url | 1.2.4 | MIT |
| node-fetch | 2.7.0 | MIT |
| opencollective-postinstall | 2.0.3 | MIT |
| regenerator-runtime | 0.13.11 | MIT |
| tesseract.js-core | 7.0.0 | Apache-2.0 |
| tr46 | 0.0.3 | MIT |
| wasm-feature-detect | 1.10.1 | Apache-2.0 |
| webidl-conversions | 3.0.1 | BSD-2-Clause |
| whatwg-url | 5.0.0 | MIT |
| zlibjs | 0.3.1 | MIT |

Project install scripts are disabled in `.npmrc`. The CLI accepts a locally supplied model and licence. The browser includes the English model listed below. The core geometry, calibration and measurement need no runtime packages.

## Bundled browser OCR assets

| Asset | Licence | Source size |
| --- | --- | ---: |
| Tesseract.js 7.0.0 browser worker | Apache-2.0 | 111,307 bytes |
| Tesseract.js Core 7.0.0 LSTM script with embedded WebAssembly | Apache-2.0 | 3,896,484 bytes |
| tessdata_fast English model, gzip compressed | Apache-2.0 | 1,976,293 bytes |
| **Total for these OCR assets** | | **5,984,084 bytes (5.71 MiB)** |

The English model comes from tessdata_fast revision `87416418657359cb625c412a48b6e1d6d41c29bd`. The uncompressed SHA-256 is `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`. The [model licence](vendor/ocr/LICENSE) accompanies the source. The build includes licence files and the upstream worker notices for embedded code, including Buffer, ieee754, regenerator-runtime and zlibjs, under `dist/licenses/`.

The production HTML and JavaScript total about **7.15 MB uncompressed** or **3.83 MB gzip-compressed**, including encoded OCR assets, the OCR JavaScript client, the examples, and the app. They load from the static site before analysis. The OCR worker and model are opened from in-memory blobs.

## Direct development dependencies

| Package | Version | Licence |
| --- | --- | --- |
| @playwright/test | 1.64.1 | Apache-2.0 |
| tesseract.js-core | 7.0.0 | Apache-2.0 |
| vite | 8.4.5 | MIT |
| @types/node | 22.19.7 | MIT |
| @types/pngjs | 6.0.5 | MIT |
| typescript | 5.9.3 | Apache-2.0 |
| vitest | 4.1.0 | MIT |
