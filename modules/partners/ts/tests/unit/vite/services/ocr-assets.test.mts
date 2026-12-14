import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OCR_LANGUAGES } from '../../../../src/partner/console/spend-import/ocr.mts';
import { installedPackageDir, ocrAssetFiles, type PackageDir } from '../../../../src/vite/services/ocr-assets.mts';

const CORES = ['core/tesseract-core-lstm.wasm.js', 'core/tesseract-core-relaxedsimd-lstm.wasm.js', 'core/tesseract-core-simd-lstm.wasm.js'];

describe('ocrAssetFiles', () => {
  it('maps the worker, the cores and each language pack to files on disk', () => {
    const { files, missing } = ocrAssetFiles();
    expect(missing).toEqual([]);
    expect(Object.keys(files).sort()).toEqual([...CORES, ...OCR_LANGUAGES.map((l) => `lang/${l}.traineddata.gz`), 'worker.min.js'].sort());
    expect(Object.values(files).filter((file) => !existsSync(file))).toEqual([]);
  });

  it('names a missing language pack and keeps the other files', () => {
    const withoutTurkish: PackageDir = (name, from) => (name === '@tesseract.js-data/tur' ? null : installedPackageDir(name, from));
    const { files, missing } = ocrAssetFiles(['eng', 'tur'], withoutTurkish);
    expect(missing).toEqual(['@tesseract.js-data/tur']);
    expect(Object.keys(files).sort()).toEqual([...CORES, 'lang/eng.traineddata.gz', 'worker.min.js'].sort());
  });

  it('serves nothing and names every package when tesseract.js is missing', () => {
    expect(ocrAssetFiles(['eng'], () => null)).toEqual({ files: {}, missing: ['tesseract.js', '@tesseract.js-data/eng'] });
  });
});
