// `brand.json`: the brand of one tenant. The schema and the loader moved to the `brand` module.
// This file re-exports them, so the `tenancy` API and its error codes stay as they were.
import { BrandLoader as BaseBrandLoader } from '@launchwrighthq/brand';

export { BRAND_FILE, BRAND_VARIANTS, brandSchema, type Brand, type BrandInput, type BrandVariant, type LoadedBrand } from '@launchwrighthq/brand';

/**
 * The loader of `brand`, with the `tenancy.brand.*` error codes: `tenancy.brand.slug`,
 * `tenancy.brand.missing`, `tenancy.brand.read`, `tenancy.brand.invalid` (context `key`),
 * `tenancy.brand.asset` (context `key`), `tenancy.brand.dir`.
 */
export class BrandLoader extends BaseBrandLoader {
  constructor(dir: string) {
    super(dir, { codePrefix: 'tenancy.brand' });
  }
}
