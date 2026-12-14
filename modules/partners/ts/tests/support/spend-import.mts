// The spend fixtures of `fixtures/spend/` as browser files, with the readings that each one must give.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { OcrEngine, OcrPage, OcrWorker } from '../../src/partner/console/spend-import/ocr.mts';
import type { ColumnMapping, DetectedCurrency, ReportCampaign, ReportNetwork } from '../../src/partner/console/spend-import/types.mts';

const DIR = fileURLToPath(new URL('../../../fixtures/spend/', import.meta.url));

export const spendBytes = (name: string): Buffer => readFileSync(`${DIR}${name}`);

const TYPES: Record<string, string> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  png: 'image/png',
};

/** A fixture as the file that the upload step receives. */
export function spendFile(name: string, bytes: Uint8Array = spendBytes(name)): File {
  return new File([new Uint8Array(bytes)], name, { type: TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? '' });
}

export interface ExpectedReading {
  network: ReportNetwork;
  mapping: ColumnMapping;
  campaigns: ReportCampaign[];
  pick: string;
  currency: DetectedCurrency;
  days: Record<string, string>;
  periodEnd?: string;
  rowNumbers?: number[];
}

export const EXPECTED = JSON.parse(spendBytes('expected.json').toString('utf8')) as Record<string, ExpectedReading>;

/** The recorded word boxes of two screenshots of one table. */
export const SCREENSHOT_PAGES = (JSON.parse(spendBytes('screenshots.json').toString('utf8')) as { pages: OcrPage[] }).pages;

/** The decimals of the currencies of the fixtures, as the fx list gives them. */
export const fixtureDigits = (currency: string): number => ({ TON: 9, ETH: 18, JPY: 0 })[currency] ?? 2;

export interface FakeOcr {
  engine: () => Promise<OcrEngine>;
  languages: string[][];
  terminated: number;
}

/** An OCR engine that answers each recognition with the next recorded page. */
export function fakeOcr(pages: readonly OcrPage[], hold?: Promise<never>): FakeOcr {
  const state: FakeOcr = { engine: async () => engine, languages: [], terminated: 0 };
  let next = 0;
  const worker: OcrWorker = {
    recognize: async () => {
      if (hold !== undefined) await hold;
      const data = pages[next++];
      if (data === undefined) throw new RangeError(`the fake OCR holds ${pages.length} pages`);
      return { data };
    },
    terminate: async () => {
      state.terminated++;
    },
  };
  const engine: OcrEngine = {
    createWorker: async (languages, _oem, options) => {
      state.languages.push(languages);
      options.logger({ status: 'recognizing text', progress: 1 });
      return worker;
    },
  };
  return state;
}
