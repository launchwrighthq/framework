// The files that the screenshot reader loads, for the build that serves them. Node only: the
// browser code never imports this file.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { OCR_LANGUAGES } from './ocr.mts';

const packageDir = (name: string, from: string): string => dirname(createRequire(from).resolve(`${name}/package.json`));

/** The worker picks one of these cores by the SIMD support of the browser. */
const CORES = ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'];

/**
 * Each served path under the OCR folder, mapped to its file on disk: `worker.min.js`, `core/<file>`
 * and `lang/<lang>.traineddata.gz`. Serve the folder and pass its URLs as the `OcrAssets`. The
 * `4.0.0_best_int` data is the smallest set that the LSTM core reads.
 */
export function ocrAssetFiles(languages: readonly string[] = OCR_LANGUAGES): Record<string, string> {
  const tesseract = packageDir('tesseract.js', import.meta.url);
  const core = packageDir('tesseract.js-core', join(tesseract, 'package.json'));
  return {
    'worker.min.js': join(tesseract, 'dist', 'worker.min.js'),
    ...Object.fromEntries(CORES.map((file) => [`core/${file}`, join(core, file)])),
    ...Object.fromEntries(
      languages.map((lang) => [`lang/${lang}.traineddata.gz`, join(packageDir(`@tesseract.js-data/${lang}`, import.meta.url), '4.0.0_best_int', `${lang}.traineddata.gz`)]),
    ),
  };
}
