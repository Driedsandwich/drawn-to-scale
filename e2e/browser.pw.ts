import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

function outlinedBars(): Buffer {
  const image = new PNG({ width: 100, height: 120 });
  image.data.fill(255);
  for (const [tip, left, right] of [[90, 10, 28], [60, 50, 77]]) {
    for (let y = tip; y <= 100; y++) {
      for (let x = left; x <= right; x++) {
        if (y === tip || y === 100 || x === left || x === right) {
          const offset = (y * image.width + x) * 4;
          image.data.fill(0, offset, offset + 3);
        }
      }
    }
  }
  return PNG.sync.write(image);
}

function horizontalGeometry(bars: Locator) {
  return bars.evaluateAll((nodes) => nodes.map((element) => {
    const rect = element as SVGRectElement;
    const matrix = rect.getScreenCTM()!;
    const x = rect.x.baseVal.value;
    const left = new DOMPoint(x, 0).matrixTransform(matrix).x;
    const right = new DOMPoint(x + rect.width.baseVal.value, 0).matrixTransform(matrix).x;
    return { x: left - rect.ownerSVGElement!.getBoundingClientRect().left, width: right - left };
  }));
}

test('opens under a subfolder and analyzes images without HTTP after load', async ({ page, context }) => {
  const requests: string[] = [];
  const pageErrors: string[] = [];
  let loaded = false;
  context.on('request', (request) => {
    if (loaded && /^https?:/.test(request.url())) requests.push(request.url());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.once('load', () => { loaded = true; });
  await page.goto('./');
  await context.setOffline(true);

  await expect(page.locator('#status')).toContainText('The original axis starts at 50');
  await expect(page.locator('#factor-value')).toHaveText('26.2×');
  await expect(page.locator('#factor-formula')).toHaveText('454% ÷ 17.3% = 26.2');
  await expect(page.getByRole('img', { name: 'Original image. Starts at 50. Bar values: 52, 55, 61, 58.' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Redrawn chart. Starts at 0. Bar values: 52, 55, 61, 58.' })).toBeVisible();
  await expect(page.locator('#factor-summary')).toHaveText('Redraw Lie Factor 1.0×');

  await page.getByText('Examples', { exact: true }).click();
  await page.getByRole('button', { name: 'Zero-based bars', exact: true }).click();
  await expect(page.locator('#status')).toHaveText('The original axis starts at 0.');
  await expect(page.locator('#factor-value')).toHaveText('1.0×');
  await page.getByText('Chart image and measurements', { exact: true }).click();
  await expect(page.getByRole('table', { name: 'Detected label positions and editable values' }).getByText('Read', { exact: true })).toHaveCount(7);

  const truncated = page.getByRole('button', { name: 'Truncated bars', exact: true });
  await truncated.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#status')).toContainText('The original axis starts at 50');
  const originalFactor = await page.locator('#factor-value').textContent();
  expect(originalFactor).toBe('26.2×');
  const axisStart = page.getByRole('slider', { name: 'Axis start' });
  await axisStart.focus();
  await page.keyboard.press('End');
  await expect(page.locator('#axis-value')).toHaveText('50');
  await expect(page.locator('#factor-summary')).toHaveText('Redraw Lie Factor 26.2×');
  await page.keyboard.press('Home');
  await expect(page.locator('#axis-value')).toHaveText('0');
  await expect(page.locator('#factor-summary')).toHaveText('Redraw Lie Factor 1.0×');
  await expect(page.locator('#factor-value')).toHaveText(originalFactor!);

  await page.getByText('Chart image and measurements', { exact: true }).click();
  const label = page.getByRole('spinbutton', { name: 'Value at pixel 392', exact: true });
  const originalExact = page.getByRole('table', { name: 'Original image arithmetic' })
    .getByRole('row', { name: /^Lie Factor/ }).getByRole('cell').first();
  const exactFactor = await originalExact.textContent();
  await label.fill('50.01');
  await expect(page.getByText('Typed by user')).toBeVisible();
  await expect(page.locator('#status')).toContainText('The original axis starts at 50');
  await expect(originalExact).not.toHaveText(exactFactor!);

  await page.getByRole('button', { name: 'Line chart, typed in by hand', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Bars could not be identified');
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.getByRole('img')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No comparison yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Type axis values' }).click();
  await expect(page.getByLabel('Coordinate to pick on the image')).toBeFocused();

  const file = page.getByLabel('Choose a chart image');
  await file.setInputFiles({ name: 'outlined.png', mimeType: 'image/png', buffer: outlinedBars() });
  await expect(page.locator('#status')).toContainText('Bars could not be identified');
  await expect(page.locator('#image-caption')).toContainText('outlined.png');
  await page.locator('#manual summary').focus();
  await page.keyboard.press('Enter');
  const mark = page.getByLabel('Coordinate to pick on the image');
  await mark.selectOption('tick-1');
  await page.getByRole('img').click({ position: { x: 5, y: 100 } });
  await expect(page.getByLabel('First axis position (px)')).toHaveValue('100');
  await expect(page.locator('#tick-marks .tick-mark')).toHaveCount(1);
  await page.getByLabel('First axis value').fill('10');
  await page.getByLabel('Second axis position (px)').fill('20');
  await page.getByLabel('Second axis value').fill('90');
  await page.getByLabel('Bar baseline (px)').fill('100');
  for (const [index, tip, start, end] of [[1, 90, 10, 28], [2, 60, 50, 77]]) {
    await page.getByRole('button', { name: 'Add a bar marking' }).click();
    await page.getByLabel(`Bar ${index} tip (px)`).fill(String(tip));
    await page.getByLabel(`Bar ${index} first side edge (px)`).fill(String(start));
    await page.getByLabel(`Bar ${index} second side edge (px)`).fill(String(end));
  }
  await expect(page.locator('#status')).toContainText('Mark a third tick');
  await expect(page.locator('#result')).toBeHidden();
  await page.getByLabel('Third axis position (px)').fill('60');
  await page.getByLabel('Third axis value').fill('50');
  await expect(page.locator('#status')).toContainText('The original axis starts at 10');
  await expect(page.locator('#factor-value')).toHaveText('2.0×');
  await expect(page.getByRole('table', { name: 'Bars in image pixels' }).getByRole('row')).toHaveCount(3);
  await expect(page.locator('#preview')).not.toHaveAttribute('data-aligned');
  await expect(page.locator('#redraw-chart .plot-bar').first()).toHaveCSS('fill', 'rgb(21, 95, 190)');

  const sample = await readFile(new URL('../samples/00-ocr-zero-baseline.png', import.meta.url));
  const jpegImage = jpeg.encode(PNG.sync.read(sample), 100).data;
  await file.setInputFiles({ name: 'chart.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpegImage) });
  await expect(page.locator('#status')).toHaveText('The original axis starts at 0.');
  await expect(page.locator('#image-caption')).toContainText('chart.jpg');

  for (const method of ['drop', 'paste']) {
    await page.evaluate(({ method, bytes }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], `${method}.png`, { type: 'image/png' }));
      const event = method === 'drop' ? new DragEvent('drop', { dataTransfer: transfer, bubbles: true })
        : new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true });
      document.body.dispatchEvent(event);
    }, { method, bytes: [...sample] });
    await expect(page.locator('#status')).toHaveText('The original axis starts at 0.');
    await expect(page.locator('#image-caption')).toContainText(`${method}.png`);
  }

  const skipOcr = page.getByLabel('Enter axis values manually when opening images');
  await page.getByText('Image settings', { exact: true }).click();
  await skipOcr.check();
  await page.getByRole('button', { name: 'Zero-based bars', exact: true }).click();
  await expect(page.locator('#status')).toHaveText('Enter two axis positions and values to measure the bars.');
  await expect(page.locator('#reads')).toBeHidden();
  await page.getByLabel('First axis position (px)').fill('391');
  await page.getByLabel('First axis value').fill('0');
  await page.getByLabel('Second axis position (px)').fill('53');
  await page.getByLabel('Second axis value').fill('60');
  await expect(page.locator('#factor-value')).toHaveText('1.0×');
  await skipOcr.uncheck();

  await file.setInputFiles({
    name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  await expect(page.locator('#status')).toContainText('Export it again as PNG or JPEG');
  await expect(page.locator('#result')).toBeHidden();
  expect(requests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('plays from the original start to zero while leaving the original chart fixed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./');
  const play = page.getByRole('button', { name: 'Play to zero' });
  await expect(play).toBeInViewport({ ratio: 1 });
  const original = page.locator('#original-chart');
  const fixed = await original.innerHTML();
  const source = await page.locator('#image').getAttribute('src');
  const start = page.locator('#axis-start');
  await play.click();
  await expect(page.getByRole('button', { name: 'Stop playback' })).toBeVisible();
  await expect.poll(() => start.evaluate((input: HTMLInputElement) => input.valueAsNumber))
    .toBeGreaterThan(0);
  await expect.poll(() => start.evaluate((input: HTMLInputElement) => input.valueAsNumber))
    .toBeLessThan(35);
  await expect(page.locator('#axis-value')).toHaveText('0', { timeout: 4000 });
  await expect(play).toBeVisible();
  expect(await original.innerHTML()).toBe(fixed);
  await expect(page.locator('#image')).toHaveAttribute('src', source!);
  await expect(page.locator('#factor-summary')).toHaveText('Redraw Lie Factor 1.0×');
});

test('keeps the narrow view in one column and supports reduced motion and forced colors', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
  await page.goto('./');
  await expect(page.locator('#factor-value')).toBeVisible();
  const original = page.locator('#original-chart');
  const redraw = page.locator('#redraw-chart');
  const originalBounds = (await original.boundingBox())!;
  const redrawBounds = (await redraw.boundingBox())!;
  expect(redrawBounds.y).toBeGreaterThan(originalBounds.y + originalBounds.height);
  expect(redrawBounds.width).toBe(originalBounds.width);
  const range = page.getByRole('slider', { name: 'Axis start' });
  await range.focus();
  await page.keyboard.press('End');
  await expect(page.locator('#axis-value')).toHaveText('50');
  expect(await range.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
  const play = page.getByRole('button', { name: 'Play to zero' });
  await play.click();
  await expect(page.locator('#axis-value')).toHaveText('0');
  await expect(play).toBeVisible();
  await page.getByText('Chart image and measurements', { exact: true }).click();
  await expect(page.getByRole('table', { name: 'Comparison arithmetic' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('uses the uploaded pixels, aligns measured bars and keeps the bar colours', async ({ page }) => {
  const file = await readFile(new URL('../samples/07-ocr-truncated.png', import.meta.url));
  await page.goto('./');
  await page.getByLabel('Choose a chart image').setInputFiles({ name: 'Uploaded chart.png', mimeType: 'image/png', buffer: file });
  const original = page.getByRole('img', { name: /^Original image. Starts at 50/ });
  await expect(original).toHaveAttribute('src', `data:image/png;base64,${file.toString('base64')}`);
  const measured = page.locator('.measured-outline rect');
  const readings = page.locator('#original-chart .plot-value');
  const redrawn = page.locator('#redraw-chart .plot-bar');
  await expect(measured).toHaveCount(4);
  await expect(readings).toHaveText(['52', '55', '61', '58']);
  await expect(page.locator('#factor-pair')).toHaveText('52 to 61, the shortest and tallest bars');
  const originalBaseline = await measured.first().evaluate((node: SVGRectElement) =>
    new DOMPoint(0, node.y.baseVal.value + node.height.baseVal.value).matrixTransform(node.getScreenCTM()!).y);
  const redrawBaseline = await page.locator('.plot-baseline').evaluate((node: SVGLineElement) =>
    new DOMPoint(0, node.y1.baseVal.value).matrixTransform(node.getScreenCTM()!).y);
  expect(originalBaseline).toBeCloseTo(redrawBaseline, 1);
  const positions = await horizontalGeometry(measured);
  const redrawPositions = await horizontalGeometry(redrawn);
  for (const [index, { x, width }] of positions.entries()) {
    expect(width).toBeCloseTo(redrawPositions[index].width, 1);
    expect(x).toBeCloseTo(redrawPositions[index].x, 1);
  }
  await expect(redrawn.nth(0)).toHaveCSS('fill', 'rgb(76, 114, 176)');
  await expect(redrawn.nth(1)).toHaveCSS('fill', 'rgb(221, 132, 82)');
  await expect(redrawn.nth(1)).toHaveClass(/pale-bar/);
  await expect(redrawn.nth(2)).toHaveCSS('fill', 'rgb(85, 168, 104)');
  await expect(redrawn.nth(0)).not.toHaveClass(/pale-bar/);
  await expect(redrawn.nth(3)).toHaveCSS('fill', 'rgb(196, 78, 82)');

  await page.getByText('Chart image and measurements', { exact: true }).click();
  const exact = page.getByRole('table', { name: 'Original image arithmetic' });
  const originalFactor = Number(await exact.getByRole('row', { name: /^Lie Factor/ }).getByRole('cell').first().textContent());
  expect(originalFactor).toBeCloseTo(26.24, 2);
  const axisStart = page.getByRole('slider', { name: 'Axis start' });
  await axisStart.fill('25');
  await expect(page.locator('#axis-value')).toHaveText('25');
  await expect(page.locator('#factor-summary')).toHaveText('Redraw Lie Factor 1.9×');
  await expect(page.locator('#factor-formula')).toHaveText('454% ÷ 17.3% = 26.2');
  expect(Number(await exact.getByRole('row', { name: /^Lie Factor/ }).getByRole('cell').first().textContent())).toBe(originalFactor);
});

test('keeps unreadable axes at natural proportions and opens the typing controls', async ({ page }) => {
  const image = PNG.sync.read(await readFile(new URL('../samples/07-ocr-truncated.png', import.meta.url)));
  for (let y = 0; y < image.height; y++) {
    const start = y * image.width * 4;
    image.data.fill(255, start, start + 82 * 4);
  }
  await page.goto('./');
  await page.getByLabel('Choose a chart image')
    .setInputFiles({ name: 'Unlabelled axis.png', mimeType: 'image/png', buffer: PNG.sync.write(image) });
  await expect(page.getByRole('heading', { name: 'Axis values could not be read' })).toBeVisible();
  const original = page.getByRole('img', { name: 'Original chart image' });
  const bounds = (await original.boundingBox())!;
  expect(bounds.width / bounds.height).toBeCloseTo(image.width / image.height, 2);
  await expect(page.locator('.measured-outline rect')).toHaveCount(4);
  await expect(page.locator('#redraw-chart')).toBeHidden();
  await page.getByRole('button', { name: 'Type axis values' }).click();
  await expect(page.locator('#manual')).toHaveAttribute('open', '');
  await expect(page.getByLabel('Coordinate to pick on the image')).toBeFocused();
  await expect(page.getByLabel('First axis value')).toBeVisible();
});
