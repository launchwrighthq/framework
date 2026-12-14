// Screenshots of one report as a table. Tesseract.js runs in the browser and loads only here. The
// engine and its language data come from `assets`, which the console serves from its own origin.
import { SpendImportError } from './errors.mts';
import { type OcrWord, tableFromWords } from './ocr-table.mts';

/** The languages that the screenshot reader knows. `ocrAssetFiles` copies their data. */
export const OCR_LANGUAGES: readonly string[] = ['eng', 'rus', 'spa', 'por', 'deu', 'fra', 'tur'];

/** The path of the console origin where `spendImportAssets()` of `@launchwrighthq/partners/vite` serves the OCR files. */
export const OCR_ASSET_BASE = '/lw-ocr';

/** The URLs of the worker script, the folder of the core files and the folder of the language data. */
export interface OcrAssets {
  workerPath: string;
  corePath: string;
  langPath: string;
}

/** The URLs of the OCR files under `base`, in the layout that `spendImportAssets()` serves. */
export const ocrAssetsAt = (base: string): OcrAssets => {
  const root = base.replace(/\/$/, '');
  return { workerPath: `${root}/worker.min.js`, corePath: `${root}/core`, langPath: `${root}/lang` };
};

/** The OCR files on the console origin, where `spendImportAssets()` serves them. */
export const DEFAULT_OCR_ASSETS: OcrAssets = ocrAssetsAt(OCR_ASSET_BASE);

/** What a console app installs to read screenshots. */
export const OCR_PACKAGES = (languages: readonly string[] = OCR_LANGUAGES): string =>
  ['tesseract.js', ...languages.map((lang) => `@tesseract.js-data/${lang}`)].join(', ');

/** The part of a Tesseract.js page that the reader reads. */
export interface OcrPage {
  blocks: { paragraphs: { lines: { words: OcrWord[] }[] }[] }[] | null;
}

export interface OcrWorker {
  recognize(image: OcrImage, options: object, output: { blocks: boolean }): Promise<{ data: OcrPage }>;
  terminate(): Promise<unknown>;
}

/** The part of Tesseract.js that the reader calls. */
export interface OcrEngine {
  createWorker(languages: string[], oem: 1, options: OcrWorkerOptions): Promise<OcrWorker>;
}

export interface OcrWorkerOptions extends OcrAssets {
  workerBlobURL: boolean;
  logger: (message: { status: string; progress: number }) => void;
}

export type OcrImage = HTMLCanvasElement | OffscreenCanvas | Blob;

export interface OcrOptions {
  assets: OcrAssets;
  languages?: readonly string[];
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  /** The engine loader. Tests pass a fake. */
  engine?: () => Promise<OcrEngine>;
  /** The image step before recognition. Tests pass a fake. */
  prepare?: (file: Blob) => Promise<OcrImage>;
}

/** A screenshot narrower than this has small text, which Tesseract reads better at twice the size. */
const UPSCALE_BELOW_PX = 1600;
const CONTRAST = 1.6;

export const scaleFor = (width: number): number => (width < UPSCALE_BELOW_PX ? 2 : 1);

/** Grey scale, stretched around the middle grey, in place. */
export function greyAndContrast(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const grey = 0.299 * (pixels[i] ?? 0) + 0.587 * (pixels[i + 1] ?? 0) + 0.114 * (pixels[i + 2] ?? 0);
    const value = (grey - 128) * CONTRAST + 128;
    pixels[i] = value;
    pixels[i + 1] = value;
    pixels[i + 2] = value;
  }
}

async function preparedCanvas(file: Blob): Promise<OcrImage> {
  const bitmap = await createImageBitmap(file);
  const scale = scaleFor(bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width * scale;
  canvas.height = bitmap.height * scale;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    // Tesseract reads the file as it is, at a lower accuracy.
    bitmap.close();
    return file;
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  greyAndContrast(image.data);
  context.putImageData(image, 0, 0);
  return canvas;
}

export function wordsOf(page: OcrPage): OcrWord[] {
  return (page.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words.map(({ text, confidence, bbox }) => ({ text, confidence, bbox })))),
  );
}

const defaultLoad = async (): Promise<{ default: OcrEngine }> => (await import('./peer-imports.mjs')).importTesseract();

/** The engine of the optional peer `tesseract.js`. A console app without it gets `missing_package`. */
export async function loadTesseract(load: () => Promise<{ default: OcrEngine }> = defaultLoad): Promise<OcrEngine> {
  let engine: OcrEngine;
  try {
    engine = (await load()).default;
  } catch (cause) {
    throw new SpendImportError('missing_package', { what: `Install ${OCR_PACKAGES()} in the console app to read screenshots.`, cause });
  }
  return { createWorker: (languages, oem, options) => engine.createWorker(languages, oem, options) };
}

const rowKey = (row: readonly string[] | undefined): string => (row ?? []).join('\u0000').toLowerCase();

/** The first row with two cells or more: the header, under any title line. */
const headerAt = (cells: readonly string[][]): number => cells.findIndex((row) => row.filter((cell) => cell !== '').length > 1);

/** The rows of a later screenshot after the header and the title lines that repeat those of the first one. */
function newRows(first: readonly string[][], cells: readonly string[][]): number {
  const at = headerAt(cells);
  return at >= 0 && rowKey(cells[at]) === rowKey(first[headerAt(first)]) ? at + 1 : 0;
}

/**
 * The cells of the screenshots, one table, with the confidence of each cell. A later screenshot
 * that repeats the header row drops it and the lines above it. Tesseract has no cancel: an abort
 * rejects at once with the reason of the signal, and the worker is terminated in the background.
 */
export async function readScreenshots(files: readonly Blob[], options: OcrOptions): Promise<{ cells: string[][]; confidence: number[][] }> {
  const { signal, onProgress = () => undefined, prepare = preparedCanvas } = options;
  signal?.throwIfAborted();
  const engine = await (options.engine ?? (() => loadTesseract()))();
  signal?.throwIfAborted();
  let rejectStop: (reason: unknown) => void = () => undefined;
  const stop = new Promise<never>((_, reject) => (rejectStop = reject));
  const onAbort = (): void => rejectStop(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });

  let current = 0;
  const starting = engine.createWorker([...(options.languages ?? OCR_LANGUAGES)], 1, {
    ...options.assets,
    workerBlobURL: false,
    logger: ({ status, progress }) => {
      if (status === 'recognizing text') onProgress(Math.round(((current + progress) / files.length) * 100));
    },
  });
  try {
    const worker = await Promise.race([starting, stop]);
    const cells: string[][] = [];
    const confidence: number[][] = [];
    for (const [index, file] of files.entries()) {
      current = index;
      const image = await Promise.race([prepare(file), stop]);
      const { data } = await Promise.race([worker.recognize(image, {}, { blocks: true }), stop]);
      const table = tableFromWords(wordsOf(data));
      const from = index > 0 ? newRows(cells, table.cells) : 0;
      cells.push(...table.cells.slice(from));
      confidence.push(...table.confidence.slice(from));
    }
    onProgress(100);
    return { cells, confidence };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    // Not awaited, so an abort during the language download returns at once. A failed start has
    // already reached the caller through the race.
    void starting.then(
      (worker) => worker.terminate(),
      () => undefined,
    );
  }
}
