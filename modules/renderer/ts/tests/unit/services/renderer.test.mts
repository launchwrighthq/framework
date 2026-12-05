import { writeFile } from 'node:fs/promises';
import { CACHE } from '@launchwrighthq/cache';
import { provider, z } from '@launchwrighthq/kernel';
import { STORAGE, type FakeStorageDriver } from '@launchwrighthq/storage';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  defineTemplate,
  FakeMotionDriver,
  FakeRasterDriver,
  FILE_ID_CACHE,
  MemoryFileIdCache,
  MOTION,
  pngSize,
  PROCESS_RUNNER,
  type ProcessRunner,
  RASTER,
  RENDERER,
} from '../../../src/index.mts';
import { bootRenderer, card } from '../../support/renderer.mts';

async function setup(renderer: Record<string, unknown> = {}) {
  const app = await bootRenderer(renderer);
  const r = app.get(RENDERER).register(card);
  return { app, r, storage: app.get(STORAGE).driver() as FakeStorageDriver };
}

describe('render', () => {
  it('renders a satori template to a PNG of the preset size with resvg', async () => {
    const { r } = await setup();
    const out = await r.render('og.card', { title: 'Hello, мир' });
    expect(out.contentType).toBe('image/png');
    expect(pngSize(out.bytes)).toEqual({ width: 1200, height: 630 });
    expect(out.hash).toMatch(/^[0-9a-f]{64}$/);
    const stats = await sharp(out.bytes).stats();
    // The background colour #123456 is the dominant colour, so the tree was drawn.
    expect(stats.dominant).toMatchObject({ r: expect.any(Number) });
    expect(stats.channels[2]?.mean).toBeGreaterThan(stats.channels[0]?.mean ?? 0);
  });

  it('encodes JPEG and WebP with sharp', async () => {
    const { r } = await setup();
    for (const format of ['jpeg', 'webp'] as const) {
      const out = await r.render('og.card', { title: 'A' }, { format });
      const meta = await sharp(out.bytes).metadata();
      expect(meta).toMatchObject({ format, width: 1200, height: 630 });
      expect(out.contentType).toBe(`image/${format}`);
    }
  });

  it('gives the SVG text for format svg', async () => {
    const { r } = await setup();
    const out = await r.render('og.card', { title: 'A' }, { format: 'svg' });
    expect(Buffer.from(out.bytes).toString('utf8')).toMatch(/^<svg width="1200" height="630"/);
  });

  it('renders an SVG string template, and refuses one of the wrong size with renderer.size.mismatch', async () => {
    const { r } = await setup();
    const ok = defineTemplate({ id: 'raw.ok', size: { width: 40, height: 20 }, schema: z.object({}), render: () => '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>' });
    const bad = defineTemplate({ id: 'raw.bad', size: { width: 40, height: 20 }, schema: z.object({}), render: () => '<svg xmlns="http://www.w3.org/2000/svg" width="41" height="20"/>' });
    r.register(ok, bad);
    expect(pngSize((await r.render('raw.ok', {})).bytes)).toEqual({ width: 40, height: 20 });
    await expect(r.render('raw.bad', {})).rejects.toThrow(expect.objectContaining({ code: 'renderer.size.mismatch' }));
  });

  it('refuses unknown templates, bad props and a motion format on a still template', async () => {
    const { r } = await setup();
    await expect(r.render('og.none', {})).rejects.toThrow(expect.objectContaining({ code: 'renderer.template.unknown' }));
    const err = await r.render('og.card', { title: '' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'renderer.props.invalid', context: { template: 'og.card', issues: [{ path: 'title' }] } });
    await expect(r.render('og.card', { title: 'A' }, { format: 'mp4' })).rejects.toThrow(expect.objectContaining({ code: 'renderer.format.invalid' }));
  });

  it('wraps a template that throws in renderer.template.failed', async () => {
    const { r } = await setup();
    r.register(defineTemplate({ id: 'og.throws', size: 'og', schema: z.object({}), render: () => { throw new TypeError('boom'); } }));
    await expect(r.render('og.throws', {})).rejects.toThrow(expect.objectContaining({ code: 'renderer.template.failed' }));
  });

  it('refuses an output above maxBytes', async () => {
    const { r } = await setup();
    r.register(defineTemplate({ id: 'og.small', size: 'og', schema: z.object({}), maxBytes: 10, render: (_p, ctx) => ctx.h('div', { style: { display: 'flex', background: '#fff', width: '100%', height: '100%' } }) }));
    await expect(r.render('og.small', {})).rejects.toThrow(expect.objectContaining({ code: 'renderer.output.too_large' }));
  });

  it('refuses a second template with the same id', async () => {
    const { r } = await setup();
    expect(() => r.register(defineTemplate({ ...card, id: 'og.card' }))).toThrow(expect.objectContaining({ code: 'renderer.template.duplicate' }));
    r.register(card);
  });
});

describe('renderToStorage', () => {
  it('stores the image under the key template with its hash and renders it once', async () => {
    const { app, r, storage } = await setup({ raster: { default: 'fake' } });
    const raster = app.get(RASTER).driver() as FakeRasterDriver;
    const first = await r.renderToStorage('og.card', { title: 'A' });
    expect(first.key).toBe(`renderer/og.card/${first.hash}.png`);
    expect(first.bytes).toBeDefined();
    const head = await storage.head(first.key);
    expect(head).toMatchObject({ contentType: 'image/png' });
    const second = await r.renderToStorage('og.card', { color: '#123456', title: 'A' });
    expect(second).toEqual({ ...first, bytes: undefined });
    expect(raster.calls).toHaveLength(1);
  });

  it('does not render again when storage has the key but the cache lost it', async () => {
    const { app, r } = await setup({ raster: { default: 'fake' } });
    const raster = app.get(RASTER).driver() as FakeRasterDriver;
    await r.renderToStorage('og.card', { title: 'A' });
    await app.get(CACHE).delPrefix('renderer:');
    const again = await r.renderToStorage('og.card', { title: 'A' });
    expect(again.bytes).toBeUndefined();
    expect(raster.calls).toHaveLength(1);
  });

  it('shares one render between concurrent calls', async () => {
    const { app, r } = await setup({ raster: { default: 'fake' } });
    const raster = app.get(RASTER).driver() as FakeRasterDriver;
    const all = await Promise.all([1, 2, 3, 4].map(() => r.renderToStorage('og.card', { title: 'same' })));
    expect(new Set(all.map((s) => s.key)).size).toBe(1);
    expect(raster.calls).toHaveLength(1);
  });

  it('keys each locale and format apart', async () => {
    const { r } = await setup({ raster: { default: 'fake' } });
    const keys = await Promise.all([
      r.renderToStorage('og.card', { title: 'A' }),
      r.renderToStorage('og.card', { title: 'A' }, { locale: 'ru' }),
      r.renderToStorage('og.card', { title: 'A' }, { format: 'webp' }),
    ]);
    expect(new Set(keys.map((k) => k.key)).size).toBe(3);
    expect(keys[2]?.key).toMatch(/\.webp$/);
  });

  it('names the stored image with config renderer.keys.image', async () => {
    const { r } = await setup({ raster: { default: 'fake' }, keys: { image: 'cards/{module}/img/{id}' } });
    expect((await r.renderToStorage('og.card', { title: 'A' })).key).toMatch(/^cards\/og\.card\/img\/[0-9a-f]{64}\.png$/);
  });

  it('opens the image again from storage after a render', async () => {
    const { r } = await setup({ raster: { default: 'fake' } });
    const first = await r.open('og.card', { title: 'A' });
    expect(first.body).toBeInstanceOf(Uint8Array);
    const second = await r.open('og.card', { title: 'A' });
    expect(second.body).not.toBeInstanceOf(Uint8Array);
  });
});

describe('motion', () => {
  const pulse = defineTemplate({
    id: 'tg.pulse',
    size: { width: 64, height: 36 },
    schema: z.object({}),
    motion: { fps: 12, frames: 4 },
    render: (_p, ctx) => ctx.h('div', { style: { display: 'flex', width: '100%', height: '100%', background: `rgb(${Math.round((ctx.frame?.t ?? 0) * 255)},0,0)` } }),
  });

  it('renders each frame and encodes them with the motion driver', async () => {
    const app = await bootRenderer({ motion: { default: 'fake' } });
    const r = app.get(RENDERER).register(pulse);
    const out = await r.render('tg.pulse', {}, { format: 'mp4' });
    expect(out.contentType).toBe('video/mp4');
    expect((app.get(MOTION).driver() as FakeMotionDriver).calls).toEqual([{ frames: 4, fps: 12, format: 'mp4', width: 64, height: 36 }]);
  });

  it('runs ffmpeg through the PROCESS_RUNNER of the container', async () => {
    const calls: string[][] = [];
    const runner: ProcessRunner = async (command, args, opts) => {
      calls.push([command, ...args]);
      await writeFile(args[args.length - 1] as string, opts.input.subarray(0, 16));
      return { code: 0, stderr: '' };
    };
    const app = await bootRenderer({ motion: { drivers: { ffmpeg: { binary: '/opt/ffmpeg' } } } }, {
      providers: [provider({ name: 'runner', register: (a) => a.instance(PROCESS_RUNNER, runner) })],
    });
    const r = app.get(RENDERER).register(pulse);
    const out = await r.render('tg.pulse', {}, { format: 'webm' });
    expect(out.bytes.length).toBe(16);
    expect(calls[0]?.slice(0, 1)).toEqual(['/opt/ffmpeg']);
    expect(calls[0]).toContain('libvpx-vp9');
  });

  it('gives renderer.motion.failed with the end of stderr when ffmpeg fails', async () => {
    const runner: ProcessRunner = async () => ({ code: 1, stderr: 'Unknown encoder libx264' });
    const app = await bootRenderer({}, { providers: [provider({ name: 'runner', register: (a) => a.instance(PROCESS_RUNNER, runner) })] });
    const r = app.get(RENDERER).register(pulse);
    await expect(r.render('tg.pulse', {}, { format: 'mp4' })).rejects.toThrow(/ffmpeg exited with code 1: Unknown encoder libx264/);
  });

  it('refuses more frames than config renderer.maxFrames', async () => {
    const app = await bootRenderer({ motion: { default: 'fake' }, maxFrames: 3 });
    const r = app.get(RENDERER).register(pulse);
    await expect(r.render('tg.pulse', {}, { format: 'gif' })).rejects.toThrow(expect.objectContaining({ code: 'renderer.motion.frames' }));
  });
});

describe('telegramCard', () => {
  it('gives the stored image first, and the file_id after saveFileId for the same scope only', async () => {
    const files = new MemoryFileIdCache();
    const app = await bootRenderer({ raster: { default: 'fake' } }, { providers: [provider({ name: 'files', requires: ['renderer'], register: (a) => a.instance(FILE_ID_CACHE, files) })] });
    const r = app.get(RENDERER).register(card);
    const first = await r.telegramCard('og.card', { title: 'A' }, { scope: 'bot1' });
    expect(first.fileId).toBeUndefined();
    if (first.fileId !== undefined) return;
    expect(pngSize(first.bytes)).toEqual({ width: 1200, height: 630 });
    await r.saveFileId(first.hash, 'bot1', 'AgACAgIAAxk');
    expect(files.entries.get(`bot1:${first.hash}`)).toBe('AgACAgIAAxk');
    expect(await r.telegramCard('og.card', { title: 'A' }, { scope: 'bot1' })).toEqual({ hash: first.hash, fileId: 'AgACAgIAAxk' });
    const other = await r.telegramCard('og.card', { title: 'A' }, { scope: 'bot2' });
    expect(other.fileId).toBeUndefined();
    expect(other.hash).toBe(first.hash);
  });

  it('keeps file_ids in cache by default', async () => {
    const { app, r } = await setup({ raster: { default: 'fake' } });
    await r.saveFileId('h1', 'bot1', 'F1');
    expect(await app.get(CACHE).get('renderer:file_id:bot1:h1')).toBe('F1');
    expect(await app.get(FILE_ID_CACHE).get('h1', 'bot1')).toBe('F1');
  });
});
