import { describe, expect, it } from 'vitest';
import { refuseExternalImages } from '../../../../src/drivers/raster/contract.mts';
import { ResvgRasterDriver } from '../../../../src/drivers/raster/resvg.mts';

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
