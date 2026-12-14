import { describe, expect, it } from 'vitest';
import { analyzeTable, defaultSelection, sumDays } from '../../../../../src/partner/console/spend-import/analyze.mts';
import { contentMapping } from '../../../../../src/partner/console/spend-import/columns.mts';
import { DEFAULT_OCR_ASSETS, greyAndContrast, loadTesseract, OCR_LANGUAGES, readScreenshots, scaleFor, wordsOf } from '../../../../../src/partner/console/spend-import/ocr.mts';
import { readReport } from '../../../../../src/partner/console/spend-import/read-report.mts';
import { fakeOcr, SCREENSHOT_PAGES } from '../../../../support/spend-import.mts';

const ASSETS = { workerPath: '/ocr/worker.min.js', corePath: '/ocr/core', langPath: '/ocr/lang' };
const shot = (name: string): File => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' });
const prepare = async (file: Blob): Promise<Blob> => file;

describe('readScreenshots', () => {
  it('joins two screenshots into one table and drops the repeated header', async () => {
    const ocr = fakeOcr(SCREENSHOT_PAGES);
    const { cells } = await readScreenshots([shot('a.png'), shot('b.png')], { assets: ASSETS, engine: ocr.engine, prepare });
    expect(cells).toEqual([
      ['Ads Manager report', '', ''],
      ['Day', 'Campaign name', 'Amount spent (USD)'],
      ['Nov 2, 2026', 'Autumn podcasts', '$20.00'],
      ['Nov 3, 2026', 'Autumn podcasts', '$23.35'],
      ['Nov 4, 2026', 'Autumn podcasts', '$21.15'],
      ['Nov 5, 2026', 'Autumn podcasts', '$19.40'],
      ['Nov 6, 2026', 'Autumn podcasts', '$0.00'],
    ]);
  });

  it('starts the engine with every reader language and terminates it', async () => {
    const ocr = fakeOcr(SCREENSHOT_PAGES);
    await readScreenshots([shot('a.png')], { assets: ASSETS, engine: ocr.engine, prepare });
    await Promise.resolve();
    expect({ languages: ocr.languages, terminated: ocr.terminated }).toEqual({ languages: [[...OCR_LANGUAGES]], terminated: 1 });
  });

  it('rejects at once with the abort reason while a page is in recognition', async () => {
    // The page step aborts, and the recognition of the fake never settles, as a slow engine would.
    const controller = new AbortController();
    const ocr = fakeOcr(SCREENSHOT_PAGES, new Promise<never>(() => undefined));
    const abortThenPass = async (file: Blob): Promise<Blob> => {
      controller.abort(new Error('closed'));
      return file;
    };
    const read = readScreenshots([shot('a.png')], { assets: ASSETS, engine: ocr.engine, prepare: abortThenPass, signal: controller.signal });
    await expect(read).rejects.toThrow('closed');
  });
});

describe('readReport on screenshots', () => {
  it('reads the days and marks the cell read with low confidence', async () => {
    // The recorded page gives the Nov 3 amount a confidence of 55, under the mark of 70.
    const ocr = fakeOcr(SCREENSHOT_PAGES);
    const table = await readReport([shot('a.png')], { ocr: { assets: ASSETS, engine: ocr.engine, prepare } });
    const mapping = contentMapping(table);
    const days = sumDays(table, mapping, defaultSelection(analyzeTable(table, mapping), 'Autumn podcasts'));
    expect(days.map((d) => [d.day, d.rows.map((r) => [r.amount, r.lowConfidence])])).toEqual([
      ['2026-11-02', [['20.00', false]]],
      ['2026-11-03', [['23.35', true]]],
      ['2026-11-04', [['21.15', false]]],
    ]);
  });

  it('refuses screenshots when the console gives no OCR assets', async () => {
    await expect(readReport([shot('a.png')])).rejects.toMatchObject({ reason: 'unreadable' });
  });
});

describe('loadTesseract', () => {
  it('names the packages to install when tesseract.js does not load', async () => {
    const load = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
    await expect(loadTesseract(load)).rejects.toMatchObject({
      reason: 'missing_package',
      message: `The console cannot read this file type. Install tesseract.js, ${OCR_LANGUAGES.map((l) => `@tesseract.js-data/${l}`).join(', ')} in the console app to read screenshots.`,
    });
  });
});

describe('DEFAULT_OCR_ASSETS', () => {
  it('points at the OCR folder of the console origin', () => {
    expect(DEFAULT_OCR_ASSETS).toEqual({ workerPath: '/lw-ocr/worker.min.js', corePath: '/lw-ocr/core', langPath: '/lw-ocr/lang' });
  });
});

describe('wordsOf', () => {
  it('flattens the blocks of a page to its words', () => {
    expect(wordsOf(SCREENSHOT_PAGES[1] ?? { blocks: null }).map((w) => w.text).slice(0, 4)).toEqual(['Day', 'Campaign', 'name', 'Amount']);
  });
});

describe('scaleFor', () => {
  it('doubles a screenshot narrower than 1600 pixels', () => {
    expect([scaleFor(1280), scaleFor(1920)]).toEqual([2, 1]);
  });
});

describe('greyAndContrast', () => {
  it('turns a pixel grey and stretches it from the middle', () => {
    const pixels = new Uint8ClampedArray([255, 0, 0, 255, 128, 128, 128, 255]);
    greyAndContrast(pixels);
    // Red has a luma of 0.299 * 255 = 76.2; (76.2 - 128) * 1.6 + 128 = 45.1, and middle grey stays.
    expect([...pixels]).toEqual([45, 45, 45, 255, 128, 128, 128, 255]);
  });
});
