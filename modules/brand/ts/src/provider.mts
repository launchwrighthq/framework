import { BootError, CONFIG, LaunchwrightError, provider } from '@launchwrighthq/kernel';
import { type BrandConfig, brandConfig } from './config.mts';
import { BrandLoader } from './services/loader.mts';
import { BRAND_LOADER } from './tokens.mts';

/**
 * Binds BRAND_LOADER on config `brand.dir`. Boot reads and checks every `brand.json`, so a bad
 * brand fails boot with a BootError that names the key `brand.dir` and the file.
 */
export const brandProvider = provider({
  name: 'brand',
  requires: ['kernel'],
  config: { section: 'brand', schema: brandConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<BrandConfig>('brand');
    app.singleton(BRAND_LOADER, () => new BrandLoader(cfg.dir));
  },
  async boot(app) {
    const envFile = app.config.envFile;
    try {
      await app.get(BRAND_LOADER).loadAll();
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError)) throw cause;
      const file = typeof cause.context.file === 'string' ? cause.context.file : undefined;
      throw new BootError(cause.code, `Boot failed in module "brand": key "brand.dir": ${cause.message} Check ${envFile}.`, {
        cause,
        context: { ...cause.context, module: 'brand', key: 'brand.dir', envFile, ...(file ? { file } : {}) },
      });
    }
  },
});
