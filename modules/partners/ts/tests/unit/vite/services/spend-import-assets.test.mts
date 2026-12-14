// The plugin hooks called as Vite calls them, with a dev server and a build context that record
// what the plugin registers, emits and warns.
import { writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { spendImportAssets } from '../../../../src/vite/services/spend-import-assets.mts';

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void;
type Hook = (this: unknown, ...args: unknown[]) => unknown;

/** A plugin hook as a plain function. */
const hook = (plugin: ReturnType<typeof spendImportAssets>, name: 'configureServer' | 'generateBundle' | 'resolveId' | 'load'): Hook => plugin[name] as unknown as Hook;

async function served(files: Record<string, string>) {
  const plugin = spendImportAssets({ assets: () => ({ files, missing: ['@tesseract.js-data/tur'] }) });
  const mounted: Array<{ path: string; handle: Middleware }> = [];
  const warned: string[] = [];
  const server = { middlewares: { use: (path: string, handle: Middleware) => mounted.push({ path, handle }) }, config: { logger: { warn: (m: string) => warned.push(m) } } };
  await hook(plugin, 'configureServer').call({}, server);
  return { mounted, warned };
}

/** Runs one request through the middleware: the answer status, headers and body, or `next`. */
function request(handle: Middleware, url: string): Promise<{ next: boolean; headers: Record<string, string>; body: string }> {
  return new Promise((done, fail) => {
    const headers: Record<string, string> = {};
    const sink = new PassThrough();
    const chunks: Buffer[] = [];
    sink.on('data', (c: Buffer) => chunks.push(c));
    sink.on('end', () => done({ next: false, headers, body: Buffer.concat(chunks).toString('utf8') }));
    const res = Object.assign(sink, { setHeader: (name: string, value: string) => (headers[name] = value) }) as unknown as ServerResponse;
    handle({ url, method: 'GET' } as IncomingMessage, res, (error) => (error === undefined ? done({ next: true, headers, body: '' }) : fail(error)));
  });
}

describe('spendImportAssets', () => {
  it('serves each OCR file under the base path of the dev server', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'worker.min.js'), 'self.onmessage = null;');
    const { mounted, warned } = await served({ 'worker.min.js': join(dir, 'worker.min.js') });
    expect(mounted.map((m) => m.path)).toEqual(['/lw-ocr']);
    const handle = mounted[0]?.handle as Middleware;
    expect(await request(handle, '/worker.min.js?v=1')).toEqual({ next: false, headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }, body: 'self.onmessage = null;' });
    expect((await request(handle, '/core/other.js')).next).toBe(true);
    expect(warned).toEqual(['[lw-partners] The spend import needs @tesseract.js-data/tur to read screenshots. Install them in the console app.']);
  });

  it('emits each OCR file into the base folder of the build', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'eng.traineddata.gz'), 'data');
    const plugin = spendImportAssets({ assets: () => ({ files: { 'lang/eng.traineddata.gz': join(dir, 'eng.traineddata.gz') }, missing: [] }) });
    const emitted: Array<{ fileName: string; source: string }> = [];
    const context = { emitFile: (f: { fileName: string; source: Uint8Array }) => emitted.push({ fileName: f.fileName, source: Buffer.from(f.source).toString('utf8') }), warn: () => undefined };
    await hook(plugin, 'generateBundle').call(context);
    expect(emitted).toEqual([{ fileName: 'lw-ocr/lang/eng.traineddata.gz', source: 'data' }]);
  });

  it('turns a missing reader into a module that throws, with a build warning', async () => {
    const plugin = spendImportAssets({ assets: () => ({ files: {}, missing: [] }) });
    const warned: string[] = [];
    const context = { resolve: () => Promise.resolve(null), warn: (m: string) => warned.push(m) };
    const id = await hook(plugin, 'resolveId').call(context, 'xlsx', '/app/src/peer-imports.mjs', {});
    expect(warned).toEqual(['xlsx is not installed, so Excel files are not read; install xlsx from https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz.']);
    expect(hook(plugin, 'load').call({}, id)).toBe('throw new Error("The console app does not hold xlsx.");\n');
  });

  it('leaves an installed reader and other imports to Vite', async () => {
    const plugin = spendImportAssets({ assets: () => ({ files: {}, missing: [] }) });
    const context = { resolve: (source: string) => Promise.resolve({ id: `/node_modules/${source}/index.js` }), warn: () => undefined };
    expect(await hook(plugin, 'resolveId').call(context, 'tesseract.js', '/app/src/peer-imports.mjs', {})).toEqual({ id: '/node_modules/tesseract.js/index.js' });
    expect(await hook(plugin, 'resolveId').call(context, 'react', '/app/src/main.tsx', {})).toBeNull();
  });
});
