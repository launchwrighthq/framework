// The render of an SVG with `<text>` on one worker thread. resvg-js takes fonts only as file paths
// and reads each file again on every render. resvg-wasm takes font bytes, so the worker reads each
// font file once and keeps the bytes for its life. The wasm render is synchronous, so it runs in
// the worker and never blocks the event loop of the process.
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';

/** The resvg options of a text render, without the fonts. */
export interface TextRenderOptions {
  fitTo: { mode: 'original' };
  textRendering: 0 | 1 | 2;
  background?: string;
}

/** The font options of a text render: the files in fallback order and the default family. */
export interface TextFonts {
  files: readonly string[];
  defaultFontFamily?: string;
}

interface Reply {
  id: number;
  png?: Uint8Array;
  error?: unknown;
}

interface Pending {
  resolve: (png: Uint8Array) => void;
  reject: (error: unknown) => void;
}

// Plain CommonJS: an `eval` worker loads no TypeScript loader. It reads each font path once.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const resvg = require(workerData.module);
const ready = resvg.initWasm(readFileSync(workerData.wasm));
const fonts = new Map();
const fontOf = (path) => {
  let bytes = fonts.get(path);
  if (bytes === undefined) {
    bytes = readFileSync(path);
    fonts.set(path, bytes);
  }
  return bytes;
};
parentPort.on('message', async (job) => {
  try {
    await ready;
    const font = { ...job.font, fontBuffers: job.files.map(fontOf) };
    const doc = new resvg.Resvg(job.svg, { ...job.options, font });
    const image = doc.render();
    const png = image.asPng();
    image.free();
    doc.free();
    parentPort.postMessage({ id: job.id, png });
  } catch (error) {
    parentPort.postMessage({ id: job.id, error });
  }
});
`;

/** The files of `@resvg/resvg-wasm` that the worker loads. */
function wasmFiles(): { module: string; wasm: string } {
  const require = createRequire(import.meta.url);
  return { module: require.resolve('@resvg/resvg-wasm'), wasm: require.resolve('@resvg/resvg-wasm/index_bg.wasm') };
}

/**
 * One worker thread that draws SVGs with `<text>` through resvg-wasm. The worker starts on the
 * first render and holds the process open only while a render waits. A worker that fails rejects
 * the renders it held, and the next render starts a new one.
 */
export class TextRasterizer {
  private worker: Worker | undefined;
  private next = 0;
  private readonly pending = new Map<number, Pending>();

  render(svg: string, fonts: TextFonts, options: TextRenderOptions): Promise<Uint8Array> {
    const worker = this.started();
    const id = (this.next += 1);
    const font = fonts.defaultFontFamily === undefined ? {} : { defaultFontFamily: fonts.defaultFontFamily, sansSerifFamily: fonts.defaultFontFamily };
    return new Promise<Uint8Array>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.ref();
      worker.postMessage({ id, svg, files: [...fonts.files], font, options });
    });
  }

  /** Stops the worker. A render that waits fails with `renderer.raster.worker`. */
  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = undefined;
    this.failAll(new LaunchwrightError('renderer.raster.worker', 'The text raster worker was closed.'));
    await worker?.terminate();
  }

  private started(): Worker {
    if (this.worker !== undefined) return this.worker;
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: wasmFiles() });
    worker.unref();
    worker.on('message', (reply: Reply) => this.settle(worker, reply));
    worker.on('error', (cause) => this.lost(worker, cause));
    worker.on('exit', (code) => this.lost(worker, new Error(`exit code ${code}`)));
    this.worker = worker;
    return worker;
  }

  private settle(worker: Worker, reply: Reply): void {
    const job = this.pending.get(reply.id);
    this.pending.delete(reply.id);
    if (this.pending.size === 0) worker.unref();
    if (job === undefined) return;
    if (reply.png !== undefined) job.resolve(reply.png);
    else job.reject(new LaunchwrightError('renderer.svg.invalid', `The SVG cannot be rendered: ${messageOf(reply.error)}`, { cause: reply.error }));
  }

  private lost(worker: Worker, cause: unknown): void {
    if (this.worker !== worker) return;
    this.worker = undefined;
    this.failAll(new LaunchwrightError('renderer.raster.worker', `The text raster worker stopped: ${messageOf(cause)}`, { cause }));
  }

  private failAll(error: LaunchwrightError): void {
    for (const job of this.pending.values()) job.reject(error);
    this.pending.clear();
  }
}
