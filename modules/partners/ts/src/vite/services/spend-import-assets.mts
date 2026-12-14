// The Vite plugin that serves the OCR files of the spend import from the origin of the console:
// the dev server answers them under `OCR_ASSET_BASE`, and a build writes them to the same folder of
// the bundle. Without a peer of the spend import the build goes on with a warning, and the page
// says what to install when a person drops a file that needs it.
import { createReadStream, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import { OCR_ASSET_BASE, OCR_LANGUAGES } from '../../partner/console/spend-import/ocr.mts';
import { XLSX_TARBALL } from '../../partner/console/spend-import/workbook.mts';
import { type OcrAssetFiles, ocrAssetFiles } from './ocr-assets.mts';

/** The browser imports of the spend import that a console app may leave out. */
const BROWSER_PEERS: Readonly<Record<string, string>> = {
  'tesseract.js': 'screenshots are not read',
  xlsx: `Excel files are not read; install xlsx from ${XLSX_TARBALL}`,
};
const MISSING = '\0lw-partners-missing-peer:';

export interface SpendImportAssetsOptions {
  /** The languages whose data the build serves. Default: every language of the reader. */
  languages?: readonly string[];
  /** The files to serve. Default: `ocrAssetFiles(languages)`. Tests pass their own. */
  assets?: () => OcrAssetFiles;
}

const TYPES: Readonly<Record<string, string>> = { js: 'text/javascript; charset=utf-8', gz: 'application/octet-stream' };

/** The served path of a request under the base, such as `core/tesseract-core-lstm.wasm.js`. */
const servedPath = (url: string | undefined): string => decodeURIComponent((url ?? '/').split('?')[0] ?? '/').replace(/^\/+/, '');

/** The middleware of the dev server: a known path gets its file, every other path goes on. */
export function assetHandler(files: Readonly<Record<string, string>>) {
  return (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void): void => {
    const file = files[servedPath(req.url)];
    if (file === undefined || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next();
      return;
    }
    res.setHeader('content-type', TYPES[file.split('.').at(-1) ?? ''] ?? 'application/octet-stream');
    res.setHeader('cache-control', 'no-cache');
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file).on('error', next).pipe(res);
  };
}

const missingText = (missing: readonly string[]): string => `The spend import needs ${missing.join(', ')} to read screenshots. Install them in the console app.`;

/**
 * Serves the OCR files of `ocrAssetFiles()` at `OCR_ASSET_BASE` of the console origin, in dev and
 * in a build, where `SpendImportOcr` finds them by default. Add it to the plugins of the Vite
 * config of the console app.
 */
export function spendImportAssets(opts: SpendImportAssetsOptions = {}): Plugin {
  const languages = opts.languages ?? OCR_LANGUAGES;
  let found: OcrAssetFiles | null = null;
  const assets = (): OcrAssetFiles => (found ??= (opts.assets ?? (() => ocrAssetFiles(languages)))());
  const folder = OCR_ASSET_BASE.replace(/^\//, '');
  return {
    name: 'lw-partners-spend-import-assets',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const what = BROWSER_PEERS[source];
      if (what === undefined) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved !== null) return resolved;
      this.warn(`${source} is not installed, so ${what}.`);
      return `${MISSING}${source}`;
    },
    load(id) {
      if (!id.startsWith(MISSING)) return null;
      const name = id.slice(MISSING.length);
      return `throw new Error(${JSON.stringify(`The console app does not hold ${name}.`)});\n`;
    },
    configureServer(server: ViteDevServer) {
      const { files, missing } = assets();
      if (missing.length > 0) server.config.logger.warn(`[lw-partners] ${missingText(missing)}`);
      server.middlewares.use(OCR_ASSET_BASE, assetHandler(files));
    },
    generateBundle() {
      const { files, missing } = assets();
      if (missing.length > 0) this.warn(missingText(missing));
      for (const [path, file] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: `${folder}/${path}`, source: readFileSync(file) });
    },
  };
}
