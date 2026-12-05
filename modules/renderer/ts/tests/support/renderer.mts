import { fileURLToPath } from 'node:url';
import { cacheProvider } from '@launchwrighthq/cache';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, type Provider, z } from '@launchwrighthq/kernel';
import { storageProvider } from '@launchwrighthq/storage';
import { defineTemplate, rendererProvider } from '../../src/index.mts';

export const quiet = jsonLogger({ write: () => undefined });

/** A Noto Sans subset (OFL 1.1): ASCII and the basic Cyrillic letters. See fixtures/fonts/README.md. */
export const FONT = fileURLToPath(new URL('../../../fixtures/fonts/NotoSans-Subset.ttf', import.meta.url));

export const font = { family: 'Noto Sans', path: FONT, scripts: ['latin', 'cyrillic'] };

/** A booted app with storage (fake), cache (memory), http and the renderer with the fixture font. */
export async function bootRenderer(renderer: Record<string, unknown> = {}, more: { providers?: Provider[]; config?: Record<string, unknown> } = {}): Promise<App> {
  const app = createApp({
    providers: [storageProvider, cacheProvider, httpProvider, fixedSizingProvider, rendererProvider, ...(more.providers ?? [])],
    config: { storage: { default: 'fake' }, renderer: { fonts: [font], ...renderer }, ...more.config },
    logger: quiet,
  });
  await app.boot();
  return app;
}

/** An og card: a title on a coloured background. */
export const card = defineTemplate({
  id: 'og.card',
  size: 'og',
  schema: z.object({ title: z.string().min(1).max(80), color: z.string().default('#123456') }),
  render: (p, ctx) =>
    ctx.h(
      'div',
      { style: { display: 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', background: p.color, color: '#fff', fontSize: 64, fontFamily: ctx.fontFamily } },
      p.title,
    ),
});
