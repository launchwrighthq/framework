import { CACHE } from '@launchwrighthq/cache';
import { type App, BootError, CONFIG, LaunchwrightError, messageOf, provider } from '@launchwrighthq/kernel';
import { type RendererConfig, rendererConfig } from './config.mts';
import { MotionManager, RasterManager } from './services/engines.mts';
import { OG_FONTS } from './services/og/library.mts';
import { CacheFileIdCache } from './services/file-ids.mts';
import { RendererService } from './services/renderer.mts';
import { FILE_ID_CACHE, MOTION, RASTER, RENDERER } from './tokens.mts';

function fontBootError(app: App, index: number, err: unknown): BootError {
  const envFile = app.get(CONFIG).envFile;
  const key = `renderer.fonts.${index}.path`;
  const reason = messageOf(err);
  return new BootError(err instanceof LaunchwrightError ? err.code : 'renderer.font.read', `Boot failed in module "renderer": key "${key}" ${reason}. Check ${envFile}.`, {
    cause: err,
    context: { module: 'renderer', key, envFile },
  });
}

/**
 * Binds `RENDERER`, `RASTER`, `MOTION` and `FILE_ID_CACHE`. Boot builds every configured engine
 * driver, registers the fonts of config `renderer.fonts`, and draws the ink sample of each script
 * of each font. A missing file, a WOFF file or a font that draws tofu fails boot with the key named.
 * Then it registers the built-in og font unless config `renderer.builtinFont` is false.
 */
export const rendererProvider = provider({
  name: 'renderer',
  requires: ['kernel', 'storage', 'cache'],
  config: { section: 'renderer', schema: rendererConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<RendererConfig>('renderer');
    app.singleton(RASTER, (c) => new RasterManager(cfg.raster, c));
    app.singleton(MOTION, (c) => new MotionManager(cfg.motion, c));
    app.singleton(RENDERER, (c) => new RendererService(cfg, c));
    app.singleton(FILE_ID_CACHE, (c) => new CacheFileIdCache(c.get(CACHE)));
  },
  async boot(app) {
    const cfg = app.get(CONFIG).section<RendererConfig>('renderer');
    app.get(RASTER).checkDrivers();
    app.get(MOTION).checkDrivers();
    const renderer = app.get(RENDERER);
    for (const [i, font] of cfg.fonts.entries()) {
      let added;
      try {
        added = renderer.fonts.register(font);
      } catch (err) {
        throw fontBootError(app, i, err);
      }
      if (!cfg.inkCheck) continue;
      try {
        await renderer.fonts.checkFont(added, cfg.inkSamples);
      } catch (err) {
        throw fontBootError(app, i, err);
      }
    }
    if (cfg.builtinFont) for (const font of OG_FONTS) renderer.fonts.register(font);
  },
});
