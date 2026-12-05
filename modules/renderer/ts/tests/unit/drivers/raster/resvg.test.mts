import { copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { refuseExternalImages } from '../../../../src/drivers/raster/contract.mts';
import { ResvgRasterDriver } from '../../../../src/drivers/raster/resvg.mts';
import { FONT } from '../../../support/renderer.mts';

const wrap = (inner: string): string => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">${inner}</svg>`;

describe('SVG safety', () => {
  it.each([
    ['DOCTYPE', `<!DOCTYPE svg [<!ENTITY e "<image href='/etc/passwd'/>">]>${wrap('&e;')}`],
    ['ENTITY', `<!ENTITY x "a">${wrap('')}`],
  ])('refuses an SVG with a %s declaration', (_name, svg) => {
    expect(() => refuseExternalImages(svg)).toThrow(expect.objectContaining({ code: 'renderer.svg.dtd' }));
  });

  it.each([
    wrap('<image href="/etc/passwd" width="1" height="1"/>'),
    wrap('<image xlink:href="file:///etc/passwd" width="1" height="1"/>'),
    wrap('<image href = \'https://evil.test/x.png\' width="1" height="1"/>'),
    wrap('<image foo:href="../secret.png" xmlns:foo="http://www.w3.org/1999/xlink" width="1" height="1"/>'),
  ])('refuses an external image: %s', (svg) => {
    expect(() => refuseExternalImages(svg)).toThrow(expect.objectContaining({ code: 'renderer.svg.external_image' }));
  });

  it('accepts a data: image and a fragment link', () => {
    expect(() => refuseExternalImages(wrap('<image href="data:image/png;base64,AAAA" width="1" height="1"/><use href="#a"/>'))).not.toThrow();
  });

  it('the resvg driver refuses a DTD before it parses', async () => {
    const driver = new ResvgRasterDriver();
    await expect(driver.rasterize(`<!DOCTYPE svg>${wrap('')}`)).rejects.toMatchObject({ code: 'renderer.svg.dtd' });
  });
});

describe('ResvgRasterDriver with <text>', () => {
  let driver: ResvgRasterDriver | undefined;
  afterEach(async () => {
    await driver?.close();
    driver = undefined;
  });

  const label = (size: number, blur = 0): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs><filter id="b"><feGaussianBlur stdDeviation="${blur}"/></filter></defs>` +
    `<g filter="url(#b)">${Array.from({ length: 40 }, (_, i) => `<text x="${(i * 53) % size}" y="${40 + ((i * 97) % size)}" font-size="48">Hello ${i}</text>`).join('')}</g></svg>`;

  it('reads each font file once per process and draws from the kept bytes after', async () => {
    driver = new ResvgRasterDriver();
    const font = join(await tmpDir(), 'noto.ttf');
    await copyFile(FONT, font);
    const opts = { fontFiles: [font], defaultFontFamily: 'Noto Sans' };
    const first = await driver.rasterize(label(200), opts);
    await rm(font);
    const second = await driver.rasterize(label(200), opts);
    const blank = await driver.rasterize(label(200));
    expect(second).toEqual(first);
    expect(first).not.toEqual(blank);
  });

  it('keeps the event loop free while a large text render runs', async () => {
    driver = new ResvgRasterDriver();
    const opts = { fontFiles: [FONT], defaultFontFamily: 'Noto Sans' };
    await driver.rasterize(label(20), opts);
    let rendered = false;
    const render = driver.rasterize(label(2048, 40), opts).then((png) => {
      rendered = true;
      return png;
    });
    const started = performance.now();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const elapsed = performance.now() - started;
    const freeBeforeRender = !rendered;
    expect((await render).byteLength).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(50);
    expect(freeBeforeRender).toBe(true);
  });
});
