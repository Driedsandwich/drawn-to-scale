# Drawn to Scale

Measure how far a bar chart stretches the numbers behind it.

**Try it in your browser: https://driedsandwich.github.io/drawn-to-scale/** (no account, nothing to install)

Built during GenHacks 2026.

A local TypeScript engine for measuring the difference between drawn bar lengths and the values they represent. It detects geometry in an RGBA image, calibrates pixels from tick labels, reports the measurements and supplies data for a redraw with a zero baseline. The browser app analyzes bar images. The JSON CLI also compares marked line points with a zero-based line plot of the same size.

## Run the browser app

Use Node 22.18 or newer in the Node 22 series.

```sh
npm ci
npm run dev
```

The page opens on an example and computes its result from the image. Choose a PNG or JPEG, drop a file on the page, paste a copied image, or select an example. The browser finds the bars and reads the axis with bundled English OCR. You can review each read at its pixel position and change its value. Accepted reads, rereads and repairs, rejected labels, and your edits carry their own status. Edits recalculate the measurement as you type.

To enter the scale yourself, open **Manual calibration and bar markings**. Set two different positions on the value axis and type the values printed there. If both values are positive, add a third tick to distinguish a linear scale from a logarithmic scale. Select a coordinate and click on the image, or enter its pixel number with the keyboard. The value axis uses y pixels for vertical bars and x pixels for horizontal bars. If detection misses the bars, mark the shared baseline, the tip of each bar, and its two side edges. Mark at least two bars. To start with manual calibration, enable **Enter axis values manually when opening images** before choosing an image.

The result includes detected and marked image geometry, the two values and lengths used in each comparison, their absolute and relative changes, the Lie Factor, and zero-based redraw values. Drag the **Axis start** slider or use its keyboard controls to move from the original start toward zero. The reported lengths and factor update at the original pixels-per-unit scale. The estimated data values remain fixed during this comparison.

### Build and test

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Deploy the entire `dist/` directory to static hosting. The build uses relative asset URLs and works in a subfolder. The examples, OCR worker and WebAssembly, and English model arrive with the page. Analysis, image changes, and recalculations work without further network access. Use `npm run preview` to serve the production build locally. The Playwright test serves that build in a nested path, takes the browser offline after page load, and checks for subsequent HTTP requests.

### Replace the page

`createController(examples, createWorker)` in `src/app/controller.ts` provides `getState()`, `subscribe(listener)`, and `dispatch(action)`. The listener receives the current snapshot on subscription and after each state update. `subscribe` returns an unsubscribe function. Treat snapshots as read-only. The serialisable `AppState` has explicit phases for empty, working with progress, result, no finding, unsupported input, and error. `Action` covers opening images and examples, cancellation, label edits, manual calibration, and axis start. The browser worker factory is in `src/app/browser-worker.ts`. Each image gets a dedicated worker, and opening an image terminates the previous worker before starting a new one.

The analysis snapshot includes the overlay and original arithmetic, the zero-based redraw specification, and a comparison that changes with axis start. Pixel coordinates increase right and down. `src/app/main.ts` is a replaceable DOM adapter. It sends actions and renders controller snapshots.

## Run the CLI

Use Node 22.18 or newer in the Node 22 series.

```sh
npm ci
npm run --silent cli -- detect samples/02-truncated.png --json
node src/cli.ts analyze samples/02-truncated.png --config samples/02-truncated.json --json
node src/cli.ts analyze samples/06-marked-line.png --config samples/06-marked-line.json --json
```

The CLI accepts PNG and JPEG images. Use the direct Node command or `npm run --silent cli --` with `--json` to receive one JSON object on stdout, including for handled errors. The `detect` command returns geometry only and optionally accepts `--orientation vertical|horizontal`. A missing bar group or axis is represented by `null`.

| Exit | Meaning |
| ---: | --- |
| 0 | Detection completed, or analysis produced at least one numerical comparison. |
| 1 | Unexpected processing error. |
| 2 | Invalid arguments, input, calibration coordinates or OCR setup. |
| 3 | Insufficient evidence or no supported numerical comparison. The JSON supplies the available results and reasons. |

### Manual calibration

The input below uses three ticks on a vertical value axis. Two manual ticks suffice when at least one value is zero or negative. Two positive values need a third tick before the CLI can report values or a factor. Pixel coordinates increase to the right and down. For horizontal bars, choose `horizontal` and supply x coordinates.

```json
{
  "kind": "bar",
  "orientation": "vertical",
  "ticks": [{"pixel": 300, "value": 25}, {"pixel": 200, "value": 50}, {"pixel": 100, "value": 75}],
  "labels": ["A", "B"]
}
```

The optional `baseline` is a pixel coordinate that overrides the inferred baseline. By default the engine compares the smallest value with the largest, and the first bar with the last in image reading order. Supply `pairs` such as `[[1, 0]]` to select ordered pairs of zero-based bar indices. When you supply `labels`, their count must match the detected bars before a factor or labeled redraw is available. A line config uses `kind: "line"`, y-axis ticks, and at least two `points` with `x`, `y`, and an optional `label`. Supply `plot` as `{x, y, width, height}` when the detected plot bounds are missing or unreliable.

The drawn ratio is `abs(L2 - L1) / L1`, where the lengths are measured from the shared drawn baseline. The data ratio is `abs(V2 - V1) / V1`. The Lie Factor divides the drawn ratio by the data ratio. A ratio of 1 means the two relative changes agree. The line summary reports the slope factor against a zero-based plot of the same dimensions. The factor depends on the original axis range and is the same for any two distinct marked points with a nonzero slope. A non-zero baseline can be legitimate for a line chart.

Manual calibration allows independent placement errors of 2 pixels per tick. It propagates this error to the inferred zero position using the distance from and spacing of the ticks. When that range reaches the drawn bar baseline, the engine gives an advisory and withholds the comparison. A visible zero marked at the baseline establishes the zero origin. If a small placement error could account for apparently uneven ticks, the engine asks you to check the entries.

The detector checks for short fills at the expected positions after finding a bar group. Possible missing bars and aligned fills consistent with a stack produce an advisory and an undetermined verdict. A same-colour fill can be recovered across an interior label box. When a supported baseline is snapped to zero, `measurement.baselineSnap` records the fitted value and snap tolerance in data units.

### Optional local OCR

Use `ocr` in place of `ticks` in the config. Supply a local directory containing `eng.traineddata.gz`. Set `language` for another model and `gzip: false` for an uncompressed file. Paths supplied to the CLI are relative to the working directory. The optional package and worker load when the engine recognizes the first crop. The adapter uses local assets and disables the model cache.

```json
{
  "kind": "bar",
  "orientation": "vertical",
  "ocr": {"modelDirectory": "ocr-models", "language": "eng"}
}
```

Automatic bar OCR looks for a row or column of labels below or to the left of the plot. It reads tight crops and uses their centres when the detected tick marks or gridlines cannot confirm their positions. The parser accepts English-style decimal points and comma grouping, leading currency signs, Unicode minus, and `k`, `K`, `M`, `B`, or `T` suffixes. A percentage maps to a fraction, so `95%` maps to `0.95`. Automatic bar OCR can also apply a detected axis-wide note such as `1e6`, `×10^6`, or `+1e6`. The output includes the note's crop and read in `scaleNote`.

Automatic bar OCR requires at least three aligned and readable labels. An unreadable label or detected scale note produces exit 3 and a reason. The optional Tesseract adapter tries another recognition mode for suspect crops. When a read changes, `initialReads` retains the first pass. A printed zero close to the detected bar origin allows up to four pixels of baseline tolerance for automatic OCR. The engine withholds an automatic finding when the estimated zero could plausibly coincide with the baseline or when a short bar makes a truncated factor sensitive to a few pixels. It can separate a rotated vertical axis title from the numeric labels when a visible gutter separates their ink.

Supply `ocr.regions` as an array of `{pixel, region}` entries to mark crops yourself. Each `region` is an image rectangle with integer `x`, `y`, `width` and `height`. Review the raw `reads` and their parsed values before relying on the result.

When the OCR labels disagree, calibration looks for a single scale supported by at least two thirds of the parsed labels. It can restore a dropped decimal when only one placement agrees with that scale and no read has exactly three fractional digits. For sequences like `0, 500, 1.000, 1.500, 2.000`, the engine uses dot grouping only when the complete sequence supports it and the decimal reading fails. When both conventions fit, it asks you to confirm the values. Leading-zero decimals such as `0.125` and `0.250` keep their fractional values. The CLI keeps the original `reads` and parsed `ticks`. In `calibration.ocr`, `inliers` lists the unedited ticks that support the fit and `adjustments` lists the original reads marked `rejected` or `repaired`. A repaired read also provides `repairedText` and `repairedValue`. For a supported fit, `calibration.tickCount` counts the ticks used, including any repairs. The optional `calibration.ocr.format` records dot grouping.

Disagreement in OCR tick spacing goes in `verdict.advisories` for review. Other OCR-derived findings require at least three unedited supporting ticks and must survive removing any one of them. A verdict with only advisories is `undetermined`. Manual ticks can still produce an `uneven-ticks` finding.

## Core API

Import the types and functions from `src/core/index.ts` or from the package export. The core works with straight-alpha, row-major RGBA bytes. Rectangles use exclusive right and bottom edges. The image detector and measurement code have no DOM or Node I/O dependencies.

```ts
import { calibrateManual, detectGeometry, measure, redrawSpec, verdict } from './src/core/index.ts';
import type { Image } from './src/core/index.ts';

export function analyze(image: Image) {
  const { bars, axis } = detectGeometry(image);
  if (!bars) return { axis };
  const calibration = calibrateManual([{ pixel: 220, value: 0 }, { pixel: 100, value: 40 }]);
  const input = { kind: 'bar' as const, detection: bars, calibration };
  const measurement = measure(input);
  return { axis, calibration, measurement, verdict: verdict(input, measurement), redraw: redrawSpec(input) };
}
```

- `detectBars` returns bars in reading order, with rectangles, interior RGB estimates, tip pixels, and heuristic confidence. `detectAxis` estimates plot bounds, the drawn baseline, ticks and grid positions. When conventional axis lines yield few ticks, it can use faint gridlines and short tick marks on a distinct plot panel. `detectGeometry` shares the image scan when both are needed.
- `calibrateManual` fits human-marked ticks and applies the placement and scale-type checks used by the CLI and browser. Use `calibrate` when tick coordinates and the linear interpretation of a two-point input are known. Both report residuals in value units. `pixelToValue` evaluates a supported mapping and returns `null` for an unconfirmed scale.
- `readTickLabels` calls any supplied `OcrProvider` with each RGBA crop. Pass its `reads` to `calibrateOcr` to fit the scale and retain OCR provenance for the verdict. `readAutomaticBarScale` takes detected bar and axis geometry and runs the same automatic OCR path as the CLI. Call the provider's `close` method after use. For browser OCR, host the worker bundle and matching core WASM assets with the app, then supply their root-relative `workerPath` and `corePath` under `browserAssets` and a root-relative `modelDirectory`. The core directory needs the core variants from the installed OCR package's matching core dependency.
- `measure`, `verdict` and `redrawSpec` consume a typed bar or line input. A refused comparison includes a reason. Redraw values are estimates from calibration and geometry, and the redraw uses a linear scale that includes zero.

## Verification and samples

Run the strict typecheck and tests on Node 22. Unit tests use fake OCR providers and need no traineddata file.

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run benchmark -- --development --details
npm run benchmark -- --held-out --details
npm run samples
```

All images in `samples/` use invented data. Images 00 and 07 to 10 were drawn with matplotlib, and `scripts/realworld.py --seed 20261223 --count 40` made 09 and 10. The other six come from `scripts/samples.ts`. For those six, each companion JSON is a CLI config with a separate `truth` object containing the renderer's known geometry and values. The development, validation and final held-out benchmark sets use disjoint seeds. See [RESULT.md](RESULT.md) for the run results, [LIMITS.md](LIMITS.md) for scope, and [DEPENDENCIES.md](DEPENDENCIES.md) for licences.

### Matplotlib OCR benchmark

Python and matplotlib are development tools for generating this corpus. The evaluator and CLI run in Node.

```sh
python3 -m pip install matplotlib==3.11.2
python3 scripts/realworld.py --seed 40702 --count 80 --output realworld-40702
node scripts/realworld-eval.ts realworld-40702/truth.json --model-directory vendor/ocr
```

The default loads `eng.traineddata.gz`. Use `--uncompressed` for an uncompressed model. The generator writes PNGs and a truth manifest. The evaluator reads each image without orientation hints, uses the CLI's automatic OCR, calibration and verdict functions, and emits JSON with per-style counts and detailed reads. Use a fresh seed for another corpus.

See the before-and-after counts, definitions and remaining benchmark errors in [RESULT.md](RESULT.md).
