// The files that the screenshot reader loads, for the build that serves them. Node only: the
// browser code never imports this file.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { OCR_LANGUAGES } from '../../partner/console/spend-import/ocr.mts';

/** The folder of package `name` as seen from `from`, or null when it is not installed. */
export type PackageDir = (name: string, from: string) => string | null;

/** The folder that Node resolves for package `name` from `from`, or null when it is not installed. */
export const installedPackageDir: PackageDir = (name, from) => {
  try {
    return dirname(createRequire(from).resolve(`${name}/package.json`));
  } catch (cause) {
    if ((cause as { code?: unknown }).code === 'MODULE_NOT_FOUND') return null;
    throw cause;
  }
};

/** The worker picks one of these cores by the SIMD support of the browser. */
const CORES = ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'];

export interface OcrAssetFiles {
  /** Each served path under the OCR folder, mapped to its file on disk. */
  files: Record<string, string>;
  /** The packages to install for the files that are absent. */
  missing: string[];
}

/**
 * The served paths `worker.min.js`, `core/<file>` and `lang/<lang>.traineddata.gz`, each mapped to
 * its file on disk. The `4.0.0_best_int` data is the smallest set that the LSTM core reads. Without
 * `tesseract.js` no file is served; without a language pack only that language is absent.
 */
export function ocrAssetFiles(languages: readonly string[] = OCR_LANGUAGES, find: PackageDir = installedPackageDir): OcrAssetFiles {
  const tesseract = find('tesseract.js', import.meta.url);
  const core = tesseract === null ? null : find('tesseract.js-core', join(tesseract, 'package.json'));
  if (tesseract === null || core === null) return { files: {}, missing: ['tesseract.js', ...languages.map((lang) => `@tesseract.js-data/${lang}`)] };
  const files: Record<string, string> = { 'worker.min.js': join(tesseract, 'dist', 'worker.min.js') };
  for (const file of CORES) files[`core/${file}`] = join(core, file);
  const missing: string[] = [];
  for (const lang of languages) {
    const data = find(`@tesseract.js-data/${lang}`, import.meta.url);
    if (data === null) missing.push(`@tesseract.js-data/${lang}`);
    else files[`lang/${lang}.traineddata.gz`] = join(data, '4.0.0_best_int', `${lang}.traineddata.gz`);
  }
  return { files, missing };
}
