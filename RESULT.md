# Verification results

The synthetic benchmark returned 192 correct answers before and after. Across the two held-out matplotlib seeds, correct answers increased from 115 to 117, no answers decreased from 40 to 38, and wrong accusations stayed at zero. One additional wrong bar count appeared in a chart whose factor was withheld. The number of factors more than 10% off remained one.

## Before and after

Each cell shows before → after. The baseline is the repository revision immediately before this change. Both revisions used the same generated images and scoring criteria. Development fixtures and the matplotlib tuning seed 40702 were available during implementation. Held-out results were excluded from tuning.

| Benchmark | Charts | Correct | No answer | Wrong accusation | Wrong bar count | Factor off by more than 10% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Synthetic development | 96 | 96 → 96 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Synthetic validation | 48 | 48 → 48 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Synthetic held-out | 48 | 48 → 48 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Matplotlib development 40702 | 80 | 63 → 63 | 17 → 17 | 0 → 0 | 0 → 0 | 0 → 0 |
| Matplotlib held-out 62831 | 80 | 57 → 57 | 22 → 23 | 0 → 0 | 2 → 2 | 0 → 0 |
| Matplotlib held-out 91463 | 80 | 58 → 60 | 18 → 15 | 0 → 0 | 1 → 2 | 1 → 1 |
| Matplotlib combined held-out | 160 | 115 → 117 | 40 → 38 | 0 → 0 | 3 → 4 | 1 → 1 |

A correct answer requires the expected verdict, matching bar geometry, and a factor and values within 10% of truth. Synthetic geometry also checks baseline, tips and categorical centres. No answer means the run withheld a conclusive verdict or a factor and issued no wrong accusation. The wrong-bar-count column counts detected groups of the wrong size even when the numerical answer was withheld. A factor error is scored for conclusive answers. Error columns can overlap.

The existing synthetic benchmark calibrates from exact renderer ticks. A separate check used those same coordinates as manual markings with the new two-pixel placement allowance. It withheld three additional comparisons, two in development and one in validation, with zero wrong accusations across the three sets.

The seeded matplotlib evaluation used each PNG as its only chart input and the bundled English OCR model. It used Python 3.13.18 and matplotlib 3.11.2. On seed 62831, the one new refusal replaced a result with estimated values about ten times the true values. On seed 91463, three earlier refusals became answers. Two were correct and one had a correct factor but a wrong value scale. Across both held-out seeds, conclusive value errors beyond 10% stayed at four, and conclusive wrong bar counts stayed at one. A missed additive offset still caused the largest factor error, approximately 2.21 versus 59,417. A missed scientific multiplier and decimal OCR errors also affected inferred values.

## Three seeds on two computers

The table above comes from a Linux computer. The same evaluator was then run on an Apple silicon Mac with matplotlib 3.11.2, on the two held-out seeds and on a third seed, 314159, that was also kept out of tuning.

| Seed | Charts | Correct | No answer | Misread |
| --- | ---: | ---: | ---: | ---: |
| 62831 | 80 | 55 | 25 | 0 |
| 91463 | 80 | 58 | 18 | 4 |
| 314159 | 80 | 57 | 23 | 0 |
| Total | 240 | 170 | 66 | 4 |

The Linux run of the same three seeds gave 175 correct, 60 without an answer and 5 other errors. On the Mac, the revision before the page design and the current revision gave the same counts for seeds 62831 and 91463, so the difference comes from the computer. Of the four misread charts, three had wrong values and one had a factor that was far off. None of the 120 charts that start at zero was reported as cut on either computer.

## Regression evidence

The first run of the CLI and automatic OCR regressions had 15 failures and 20 passes. The controller third-tick case, rotated-title fixture, two additional short-bar cases, and the mixed punctuation OCR case each failed on their previously unfixed path. The final suite includes the following coverage.

| Item | Reproduction and verified result |
| --- | --- |
| 1 | Bars at tips 240, 180 and 100 with baseline 300. A tick marked at 98 or 102 with the other at 200 gives a baseline advisory without a factor. Both cases also remain undetermined after adding a third tick. A clearly positive baseline still gives a truncation finding. |
| 2 | Bars 6, 120 and 200 pixels high now retain labels A, B and C and give a factor of 81. A horizontal short middle bar is recovered. A one-row fill and a mismatch between the label and bar counts both withhold the factor. |
| 3 | Ticks 300 → 1 and 100 → 100 with a tip at 200 ask for a third tick and suppress values and factors. Two ticks with a zero or a negative value still allow a linear calibration. The controller and browser accept the third mark. |
| 4 | A label box at rows 90 through 101 in a 60-pixel-wide bar no longer moves the tip from row 80. Tested with box widths of 40 and 60 pixels. Thin lettering without the box preserves the tip. |
| 5 | Stacks with bottom segment heights 60, 90 and 70 are refused with touching fills and with a one-pixel separator. A filled outline, value label and gridline still allow measurement. |
| 6 | The tick sequence 0, 500, 1.000, 1.500, 2.000 resolves to grouped integers without decimal repair. A sequence compatible with both readings withholds its result, including when OCR reads one dot as a comma. Tests and drawn charts preserve 0.125 and 0.250 as decimals and withhold answers when an ambiguous grouping convention cannot be resolved. |
| 7 | Ticks at 100, 200 and 304 with values 30, 20 and 10 ask for a check of the entries. Moving the last tick to 330 still produces an uneven-ticks finding. |
| 8 | The marked-line check reports a slope factor of 20 in the summary, explains its dependence on the plot range and preserves the absence of a truncation finding. |
| 9 | The test runs the command printed in CLI help and parses stdout as a single JSON object. The old invocation emitted npm header lines. |
| 10 | Drawn charts included six title spacings with seven ticks, plus three heights with three or four ticks and title-free controls. The retained fixture has a 400 × 320 canvas, three bars of 30, 75 and 100, four ticks from 0 to 120, and a rotated title with an 8-point pad. The old detector found only two label crops and the CLI withheld its result. The new crops yielded 120, 80, 40 and 0 with real OCR, and the factor was 1. |

Two existing checks were updated for the intentional third-tick requirement. The controller test formerly named “reaches a full result with manually marked geometry and two tick values after OCR is unavailable” now supplies three positive ticks and keeps its geometry and factor assertions. The Playwright test “opens under a subfolder and analyzes images without HTTP after load” now checks that two positive marks withhold the comparison, enters a third mark, then verifies the same factor as before.

## Final checks

| Check | Passed | Failed |
| --- | ---: | ---: |
| Locked install | 1 | 0 |
| Strict TypeScript | 1 | 0 |
| Vitest | 123 | 0 |
| Vite production build | 1 | 0 |
| Playwright Chromium | 1 | 0 |
| CLI with marked sample configurations | 6 | 0 |
| Automatic OCR CLI samples | 3 | 0 |

The first browser launch failed because the required Chromium version was absent. After installation, the production smoke test passed, including the offline nested deployment, the third-tick prompt and the original input and recovery checks. Vite retained its existing large-chunk warning for bundled OCR assets.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run test:e2e
npm run benchmark -- --development --details
npm run benchmark -- --validation --details
npm run benchmark -- --held-out --details
python3 scripts/realworld.py --seed 40702 --output realworld-40702
node scripts/realworld-eval.ts realworld-40702/truth.json --model-directory vendor/ocr
```

Generate and evaluate seeds 62831 and 91463 with the same two matplotlib commands and separate output directories.

## Visual design verification

| Final check | Passed | Failed |
| --- | ---: | ---: |
| Strict TypeScript | 1 | 0 |
| Unit tests in 9 suites | 130 | 0 |
| Production build | 1 | 0 |
| Chromium browser tests | 5 | 0 |

The unit suite ran with one worker after the detection stress test timed out
during a concurrent run. The browser suite used an available preview port
because the default was occupied. The production build retained its existing
size warning for the bundled OCR.

The offline browser test observed zero HTTP requests after loading and zero
page errors. Browser coverage includes image pixel preservation, measured
baseline and bar spacing, colour fallback, typed axis values, slider
playback, reduced motion, forced colours and keyboard focus.

### Screenshots reviewed

| Screenshot | Size |
| --- | --- |
| First view | 1280 × 720 |
| Full page | 1280 × 923 |
| Mobile | 390 × 1603 |
| Slider halfway | 1280 × 720 |
| Unreadable axis | 1280 × 918 |

The original starts at 50 and compares the shortest and tallest bars, 52 and
61. The displayed division is 454% ÷ 17.3% = 26.2. At the slider midpoint, the
redraw starts at 25 and shows 1.9×. The unreadable-axis capture uses the same
chart with its value-axis labels removed and shows the action for typing the
values.
