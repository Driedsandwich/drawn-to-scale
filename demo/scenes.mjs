import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const unlabelledAxis = fileURLToPath(new URL('./unlabelled-axis.png', import.meta.url));
const original = '.original';
const redraw = '.redraw';
const factor = '#original-factor';
const formula = '#factor-formula';
const details = '#chart-details > summary';
const examples = '#example-picker > summary';
const example = '#examples [data-example="Truncated bars"]';

// Schedule against the scene clock so time spent moving the camera does not
// shift the following sentence. Offsets allow for camera and pointer travel.
function sceneClock(api, timing) {
  const start = performance.now();
  return async (sentence, offset = 0) => {
    const delay = (timing.sentences[sentence].t0 + offset) * 1000 - (performance.now() - start);
    if (delay > 0) await api.wait(delay);
  };
}

async function cutTo(api, selector, top = 24) {
  await api.page.locator(selector).evaluate((node, margin) => {
    scrollBy({ top: node.getBoundingClientRect().top - margin, behavior: 'instant' });
  }, top);
}

// Frame adjacent elements that do not share a close-fitting container.
async function zoomTogether(api, selectors, scale) {
  const boxes = await Promise.all(selectors.map(selector => api.page.locator(selector).boundingBox()));
  const x = Math.min(...boxes.map(box => box.x));
  const y = Math.min(...boxes.map(box => box.y));
  const right = Math.max(...boxes.map(box => box.x + box.width));
  const bottom = Math.max(...boxes.map(box => box.y + box.height));
  await api.zoom({ boundingBox: async () => ({ x, y, width: right - x, height: bottom - y }) }, scale);
}

async function zoomText(api, selector, scale) {
  const bounds = await api.page.locator(selector).evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y, width, height };
  });
  await api.zoom({ boundingBox: async () => bounds }, scale);
}

async function showTruncatedExample(api) {
  const page = api.page;
  if (await page.locator('#manual').evaluate(node => node.open)) {
    await page.locator('#manual > summary').click();
  }
  if (await page.locator('#chart-details').evaluate(node => node.open)) {
    await page.locator(details).click();
  }
  if (await page.locator(example).getAttribute('aria-pressed') !== 'true') {
    if (!(await page.locator('#example-picker').evaluate(node => node.open))) {
      await page.locator(examples).click();
    }
    await page.locator(example).click();
  }
  await page.locator('#factor-value').waitFor({ state: 'visible', timeout: 5000 });
  await cutTo(api, 'main', 0);
}

const originalValue = index => `#original-chart .plot-value >> nth=${index}`;
const originalBar = index => `#original-chart .measured-outline rect >> nth=${index}`;
const redrawValue = index => `#redraw-chart .plot-value >> nth=${index}`;

// Totals from the repository evaluator, reproduced in RESULT.md.
const benchmark = { charts: 240, correct: 170, noAnswer: 66, misread: 4, zeroStart: 120, falseCuts: 0 };
const row = (label, count) => `<tr><th scope="row" style="font-weight:500">${label}</th><td>${count}</td></tr>`;
const table = (heading, rows) => `
  <table style="width:min(100%,860px);margin:0 auto;font-size:52px">
    <thead><tr><th scope="col">${heading}</th><th scope="col">Charts</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table>`;

export default {
  async S01(api, timing) {
    const at = sceneClock(api, timing);
    await api.page.locator('#factor-value').waitFor({ state: 'visible', timeout: 5000 });
    await api.mark(originalValue(0));
    await api.mark(originalValue(2));
    await api.zoom(original, 1.62);

    await at(1);
    await api.unmark();
    await api.mark(originalBar(0));
    await api.mark(originalBar(2));

    await at(2, -0.86);
    await api.unmark();
    await api.unzoom();
    await api.mark(formula);
    await api.zoom(factor, 1.94);
    await at(2, 3.22);
    await api.unmark();
    await api.unzoom();
  },

  async S02(api, timing) {
    const at = sceneClock(api, timing);
    await api.page.locator(details).click();
    await cutTo(api, '#reads', 26);
    await zoomText(api, '#reads-heading', 1.72);

    await at(1, -0.9);
    await api.unzoom();
    await cutTo(api, 'main', 0);
    await api.point(formula, { x: 0.94, y: 0.85 });
    await api.mark(formula);
    await api.zoom(factor, 1.94);

    await at(2);
    await api.unmark();
    await api.mark('#factor-value');

    await at(3);
    await api.unmark();
    await api.mark(`${factor} h2`);
    await at(3, 3.35);
    await api.unmark();
    await api.unzoom();
  },

  async S03(api, timing) {
    const at = sceneClock(api, timing);
    const slider = api.page.locator('#axis-start');
    await slider.press('End');
    await zoomTogether(api, [redraw, '#axis-tools'], 1.32);

    await at(1, -1.38);
    await api.unzoom();
    const { x, y, width, height } = await slider.boundingBox();
    // The native thumb is 18 CSS pixels wide.
    const inset = 9 / width;
    await api.point(slider, { x: 1 - inset, y: 0.5 });
    await at(1);
    await api.page.mouse.down();
    try {
      for (let step = 1; step <= 20; step++) {
        await at(1, 1.6 * step / 20);
        await api.page.mouse.move(x + width - 9 - (width - 18) * step / 20, y + height / 2);
      }
    } finally {
      await api.page.mouse.up();
    }
    await zoomTogether(api, [redraw, '#axis-tools'], 1.32);

    await at(2);
    await api.page.waitForFunction(() => document.querySelector('#axis-start').valueAsNumber === 0, null, { timeout: 4000 });
    await api.mark('#factor-summary');

    await at(3, -1.05);
    await api.unmark();
    await api.unzoom();
    for (let index = 0; index < 4; index++) await api.mark(redrawValue(index));
    await api.zoom(redraw, 1.6);
    await at(3, 1.96);
    await api.unmark();
    await api.unzoom();
  },

  async S04(api, timing) {
    const at = sceneClock(api, timing);
    const page = api.page;
    await page.locator('#file').setInputFiles(unlabelledAxis);
    await page.getByText('Axis values could not be read', { exact: true }).waitFor({ timeout: 5000 });
    await zoomTogether(api, [original, '#comparison-pending'], 1.52);

    await at(1, -1.48);
    await api.unzoom();
    await api.click('#manual-next');
    await cutTo(api, 'main', 0);

    // Positions from the printed axis of sample 07. This upload erases its
    // labels and leaves the horizontal grid and the bars in place.
    const ticks = [[392, 50], [222, 56], [109, 60]];
    const image = page.locator('#image');
    const { x, y, width, height } = await image.boundingBox();
    const size = await image.evaluate(node => ({ width: node.naturalWidth, height: node.naturalHeight }));
    for (const [index, [pixel]] of ticks.entries()) {
      await page.locator('#mark').selectOption(`tick-${index + 1}`);
      const axisX = x + width * 86 / size.width;
      const axisY = y + height * pixel / size.height;
      await page.mouse.move(axisX, axisY, { steps: 5 });
      await api.wait(120);
      await page.mouse.click(axisX, axisY);
      await api.wait(120);
    }

    await cutTo(api, '#manual fieldset:first-of-type', 104);
    const fieldZoom = zoomTogether(api, ['#manual fieldset legend >> nth=0', '#value-2', '#value-3'], 1.82);
    await api.wait(230);
    for (const [index, [, value]] of ticks.entries()) {
      await page.locator(`#value-${index + 1}`).pressSequentially(String(value), { delay: 50 });
      await api.wait(100);
    }
    await fieldZoom;
    await at(2, -0.83);
    await api.unzoom();
    await page.locator('#factor-value').waitFor({ state: 'visible', timeout: 1500 });
    await cutTo(api, 'main', 0);
    await zoomTogether(api, [original, factor], 1.47);
    await at(2, 2.52);
    await api.unzoom();
  },

  async S05(api, timing) {
    const at = sceneClock(api, timing);
    await api.card(table('Test charts', [row('Total', benchmark.charts)]));

    await at(1);
    await api.card(table('Result', [
      row('Correct', benchmark.correct),
      row('No answer', benchmark.noAnswer),
      row('Misread', benchmark.misread),
      row('Total', benchmark.charts),
    ]));
    await at(1, 3.05);
    await api.setCard('tbody tr:nth-child(3) td', `<strong>${benchmark.misread}</strong>`);

    await at(2);
    await api.card(table('Charts that start at zero', [
      row('Tested', benchmark.zeroStart),
      row('Cut axis reported', benchmark.falseCuts),
    ]));
    await showTruncatedExample(api);
    await at(2, 3.05);
    await api.setCard('tbody tr:last-child td', `<strong>${benchmark.falseCuts}</strong>`);
  },

  async S06(api, timing) {
    const at = sceneClock(api, timing);
    await showTruncatedExample(api);
    await api.app();

    await at(1, -0.32);
    if (!(await api.page.locator('#example-picker').evaluate(node => node.open))) {
      await api.page.locator(examples).click();
    }
    await cutTo(api, examples, 148);
    await api.zoom(example, 1.75);

    await at(2, -1.3);
    await api.unzoom();
    await api.page.getByRole('button', { name: 'Truncated horizontal bars', exact: true }).click();
    await cutTo(api, 'main', 0);
    await api.page.waitForFunction(() => document.querySelector('#factor-value')?.offsetParent && !document.querySelector('#factor-value').textContent.includes('26.2'), null, { timeout: 5000 });

    await at(3, -0.84);
    await api.unzoom();
    await at(3, 2.55);
    await api.mark('.intent-note');
    await at(3, 5.1);
    await api.unmark();
  },
};
