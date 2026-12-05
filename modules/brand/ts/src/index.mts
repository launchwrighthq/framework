// The public API of @launchwrighthq/brand. It has no native dependency, so a server imports it.
// The build (resvg, harfbuzzjs) is `@launchwrighthq/brand/build`.
export { brandConfig, type BrandConfig, type OutputGroup } from './config.mts';
export { brandProvider } from './provider.mts';
export {
  BRAND_FILE,
  BRAND_SLUG,
  BRAND_VARIANTS,
  brandAssets,
  brandSchema,
  MASTER_FILES,
  uiVariant,
  type Brand,
  type BrandInput,
  type BrandVariant,
  type MasterFile,
} from './services/brand-json.mts';
export { BrandLoader, type BrandLoaderOptions, type LoadedBrand } from './services/loader.mts';
export { BRAND_LOADER } from './tokens.mts';
