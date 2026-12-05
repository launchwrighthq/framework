import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cacheProvider } from '@launchwrighthq/cache';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { storageProvider } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { MOTION, RASTER, RENDERER, rendererProvider } from '../../src/index.mts';
import { font, FONT, quiet } from '../support/renderer.mts';

async function bootError(renderer: Record<string, unknown>): Promise<BootError> {
  const err = await (async () => {
    const app = createApp({ providers: [storageProvider, cacheProvider, rendererProvider], config: { storage: { default: 'fake' }, renderer }, env: 'production', logger: quiet });
    await app.boot();
  })().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('rendererProvider', () => {
  it('binds RENDERER with resvg and ffmpeg by default and registers the config fonts', async () => {
    const app = createApp({ providers: [storageProvider, cacheProvider, rendererProvider], config: { storage: { default: 'fake' }, renderer: { fonts: [font] } }, logger: quiet });
    await app.boot();
    expect(app.get(RASTER).driver().name).toBe('resvg');
    expect(app.get(MOTION).driver().name).toBe('ffmpeg');
    expect(app.get(RENDERER).fonts.list().map((f) => `${f.family} ${f.weight}`)).toEqual(['Noto Sans 400', 'Launchwright Sans 400', 'Launchwright Sans 700']);
    expect(app.get(RENDERER).config.keys).toEqual({ image: 'renderer/{module}/{id}', props: 'renderer/{module}/props/{id}' });
  });

  it('leaves the built-in og font out when config renderer.builtinFont is false', async () => {
    const app = createApp({
      providers: [storageProvider, cacheProvider, rendererProvider],
      config: { storage: { default: 'fake' }, renderer: { fonts: [font], builtinFont: false } },
      logger: quiet,
    });
    await app.boot();
    expect(app.get(RENDERER).fonts.list().map((f) => f.family)).toEqual(['Noto Sans']);
  });

  it('fails boot with BootError that names renderer.fonts.0.path when the path is missing', async () => {
    const err = await bootError({ fonts: [{ family: 'X', scripts: ['latin'] }] });
    expect(err.message).toContain('renderer.fonts.0.path');
  });

  it('fails boot with BootError that names renderer.fonts.1.path when the file does not exist', async () => {
    const err = await bootError({ fonts: [font, { family: 'X', path: '/nonexistent/x.ttf', scripts: ['latin'] }] });
    expect(err.message).toContain('key "renderer.fonts.1.path"');
    expect(err.message).toContain('.env.production');
    expect(err.context).toMatchObject({ module: 'renderer', key: 'renderer.fonts.1.path' });
  });

  it('fails boot for a WOFF2 file', async () => {
    const path = join(tmpdir(), `lw-renderer-${process.pid}.woff2`);
    await writeFile(path, Buffer.from('wOF2\0\0\0\0', 'latin1'));
    const err = await bootError({ fonts: [{ family: 'X', path, scripts: ['latin'] }] });
    expect(err.code).toBe('renderer.font.format');
    expect(err.message).toContain('renderer.fonts.0.path');
  });

  it('fails boot when a font names a script that it draws as tofu', async () => {
    const err = await bootError({ fonts: [{ family: 'Noto Sans', path: FONT, scripts: ['latin', 'cjk'] }] });
    expect(err.code).toBe('renderer.font.tofu');
    expect(err.message).toMatch(/for script cjk draws no glyph for U\+5B57/);
  });

  it('boots that font when the ink check is off', async () => {
    const app = createApp({
      providers: [storageProvider, cacheProvider, rendererProvider],
      config: { storage: { default: 'fake' }, renderer: { inkCheck: false, fonts: [{ family: 'Noto Sans', path: FONT, scripts: ['cjk'] }] } },
      logger: quiet,
    });
    await expect(app.boot()).resolves.toBeUndefined();
  });

  it('fails boot for an unknown raster driver and a bad key template', async () => {
    expect((await bootError({ raster: { default: 'canvas' } })).message).toContain('renderer.raster.default');
    expect((await bootError({ keys: { image: 'renderer/{id}' } })).message).toContain('renderer.keys.image');
    expect((await bootError({ signingKey: 'short' })).message).toContain('renderer.signingKey');
  });
});
