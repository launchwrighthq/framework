// @launchwrighthq/partners/vite: the Vite plugin of the partner console build, which serves the
// OCR files of the spend import from the console origin. Node only.
export { OCR_ASSET_BASE } from '../partner/console/spend-import/ocr.mts';
export { installedPackageDir, type OcrAssetFiles, ocrAssetFiles, type PackageDir } from './services/ocr-assets.mts';
export { assetHandler, spendImportAssets, type SpendImportAssetsOptions } from './services/spend-import-assets.mts';
