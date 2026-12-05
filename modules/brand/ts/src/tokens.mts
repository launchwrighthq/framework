import { token } from '@launchwrighthq/kernel';
import type { BrandLoader } from './services/loader.mts';

/** The `brand.json` loader of config `brand.dir`. */
export const BRAND_LOADER = token<BrandLoader>('brand.loader');
