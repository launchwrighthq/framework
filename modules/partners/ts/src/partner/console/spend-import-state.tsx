/** @jsxImportSource react */
// The state of the spend import: the file read in the browser, the column mapping, the campaign
// and ad set pick, the ticks of the days, and the spend preview of the server. Nothing writes
// before Save: the preview converts and stores nothing.
import { useConsole, usePoll } from '@launchwrighthq/console/react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { z } from '@launchwrighthq/kernel';
import { messageOf } from '@launchwrighthq/kernel/errors';
import type { previewSchema } from '../../http/campaigns-schema.mts';
import { currencyDigits, usdPerUnit } from './campaign-money.mts';
import { useToday } from './campaign-parts.tsx';
import {
  analyzeTable,
  autoMapping,
  type ColumnMapping,
  contentMapping,
  DEFAULT_OCR_ASSETS,
  defaultSelection,
  evenResult,
  type ImportDay,
  type ImportReading,
  type ImportStorage,
  importDays,
  importResult,
  type OcrAssets,
  rateDayOf,
  readReport,
  readSelection,
  recallMapping,
  recallSelection,
  rememberMapping,
  rememberSelection,
  type ReportAnalysis,
  type ReportNetwork,
  type ReportSelection,
  type ReportTable,
  selectionInFile,
  type SpendImportResult,
  type SpendImportTarget,
  type SpendPreview,
  spendPreviewInput,
} from './spend-import/index.mts';
import { usePartnerScope } from './scope.tsx';

/**
 * Where the screenshot reader loads its engine from. The default is the console origin, where
 * `spendImportAssets()` of `@launchwrighthq/partners/vite` serves the files. Null: spreadsheets only.
 */
export const SpendImportOcr = createContext<OcrAssets | null>(DEFAULT_OCR_ASSETS);

type PreviewWire = z.infer<typeof previewSchema>;

export type ImportStep = { kind: 'upload'; refusal: string | null } | { kind: 'reading'; percent: number } | { kind: 'match' } | { kind: 'review' };

/** The browser storage of the mapping memory, or a store that forgets outside a browser. */
const storage = (): ImportStorage => (typeof localStorage === 'undefined' ? { getItem: () => null, setItem: () => undefined } : localStorage);

const hasRequired = (m: ColumnMapping): boolean => m.day !== undefined && m.spend !== undefined;

/** The answer of the server as the review reads it: each rate as USD for one unit. */
const previewOf = (wire: PreviewWire): SpendPreview => ({
  days: wire.days.map((d) => ({
    day: d.day,
    currency: d.currency,
    amountMinor: Number(d.amountMinor),
    state: d.state,
    usdMinor: d.usdMinor,
    rate: d.rate === null ? null : String(usdPerUnit(d.rate, d.rateQuoted)),
    rateDay: d.rateDay,
  })),
});

/** The mapping of a new table: the one remembered for its headers, else the columns found by content, else by header. */
function firstMapping(table: ReportTable): { mapping: ColumnMapping; sure: boolean } {
  const recalled = recallMapping(storage(), table.headers);
  if (recalled !== null) return { mapping: recalled, sure: true };
  const found = contentMapping(table);
  if (found.spend !== undefined) return { mapping: found, sure: true };
  const byHeader = autoMapping(table.headers);
  return { mapping: byHeader, sure: hasRequired(byHeader) };
}

/** The spend preview of the current reading. The answer carries its own body, so a stale one never shows. */
function usePreview(reading: ImportReading | null, target: SpendImportTarget, rateDay: string) {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const input = reading === null ? null : spendPreviewInput(reading, target, rateDay, currencyDigits);
  const body =
    input === null || reading?.currency == null
      ? null
      : { ...(target.id === null ? { startsOn: target.startsOn, endsOn: target.endsOn } : { campaign: target.id }), currency: reading.currency, split: 'daily', days: input.days };
  const key = body === null ? null : JSON.stringify(body);
  const read = usePoll(
    async (signal) => ({ key, answer: await client.request<PreviewWire>('POST', scope.path('/campaigns/preview'), { body, signal }) }),
    null,
    { key, skip: key === null },
  );
  const answer = read.data !== undefined && read.data.key === key ? previewOf(read.data.answer) : null;
  return { answer, error: key === null ? null : read.error };
}

export interface SpendImport {
  step: ImportStep;
  fileName: string;
  table: ReportTable | null;
  mapping: ColumnMapping;
  network: ReportNetwork;
  analysis: ReportAnalysis | null;
  selection: ReportSelection;
  reading: ImportReading | null;
  days: ImportDay[];
  answer: SpendPreview | null;
  previewError: Error | null;
  result: SpendImportResult | null;
  choose(files: readonly File[]): void;
  cancel(): void;
  setMapping(m: ColumnMapping): void;
  setNetwork(n: ReportNetwork): void;
  confirmMapping(): void;
  openMatch(): void;
  backFromMatch(): void;
  setSelection(s: ReportSelection): void;
  setCurrency(code: string | null): void;
  tick(change: { day: string; on: boolean }): void;
  correct(index: number, text: string): void;
  remember(): void;
}

/** True when every ticked day converted, so Save may run. */
const savable = (days: readonly ImportDay[], reading: ImportReading | null, answer: SpendPreview | null): boolean => {
  if (reading === null || answer === null) return false;
  if (reading.noDays) return answer.days[0]?.usdMinor != null;
  const ticked = days.filter((d) => d.ticked === true);
  return ticked.length > 0 && ticked.every((d) => d.refusal === null && d.usdMinor !== null);
};

/** Reads the files into a table. An abort ends the read in silence: the step is already back at Upload. */
function readFiles(files: readonly File[], ocr: OcrAssets | null, controller: AbortController, on: { progress: (percent: number) => void; done: (t: ReportTable) => void; fail: (message: string) => void }): void {
  const onProgress = (_stage: string, percent: number): void => {
    if (!controller.signal.aborted) on.progress(percent);
  };
  readReport(files, { onProgress, signal: controller.signal, ...(ocr === null ? {} : { ocr: { assets: ocr } }) }).then(
    (read) => {
      if (!controller.signal.aborted) on.done(read);
    },
    (caught: unknown) => {
      if (!controller.signal.aborted) on.fail(messageOf(caught));
    },
  );
}

export function useSpendImport(target: SpendImportTarget): SpendImport {
  const today = useToday();
  const ocr = useContext(SpendImportOcr);
  const [step, setStep] = useState<ImportStep>({ kind: 'upload', refusal: null });
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState<ReportTable | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [network, setNetwork] = useState<ReportNetwork>('unknown');
  const [analysis, setAnalysis] = useState<ReportAnalysis | null>(null);
  const [selection, setSelection] = useState<ReportSelection>({ campaigns: [], adSets: {} });
  const [asked, setAsked] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const toReview = (read: ReportTable, map: ColumnMapping, kept: ReportSelection | null): void => {
    const next = analyzeTable(read, map);
    const remembered = target.id === null ? null : recallSelection(storage(), target.id);
    setAnalysis(next);
    setMapping(next.mapping);
    setSelection(selectionInFile(next, kept) ?? selectionInFile(next, remembered) ?? defaultSelection(next, target.name));
    setStep({ kind: 'review' });
  };

  const choose = (files: readonly File[]): void => {
    work.current?.abort();
    const controller = new AbortController();
    work.current = controller;
    setFileName(files.map((f) => f.name).join(', '));
    setStep({ kind: 'reading', percent: 0 });
    readFiles(files, ocr, controller, {
      progress: (percent) => setStep({ kind: 'reading', percent }),
      fail: (message) => setStep({ kind: 'upload', refusal: message }),
      done: (read) => {
        const first = firstMapping(read);
        setTable(read);
        setNetwork(analyzeTable(read, first.mapping).network);
        setAsked(null);
        setEdits({});
        setTicks({});
        setAnalysis(null);
        setMapping(first.mapping);
        if (first.sure) toReview(read, first.mapping, null);
        else setStep({ kind: 'match' });
      },
    });
  };

  const reading = table === null || analysis === null ? null : readSelection(table, analysis.mapping, selection, asked, edits);
  const rateDay = table === null ? today : rateDayOf(table, today);
  const { answer, error } = usePreview(reading, target, rateDay);
  const days = reading === null ? [] : importDays(reading, { target, today, digitsOf: currencyDigits, ticks, answer });
  const ready = savable(days, reading, answer);
  const result = !ready || reading === null ? null : reading.noDays ? evenResult(reading, currencyDigits) : importResult(days, reading.currency);

  return {
    step,
    fileName,
    table,
    mapping,
    network,
    analysis,
    selection,
    reading,
    days,
    answer,
    previewError: error,
    result,
    choose,
    cancel: () => {
      work.current?.abort();
      setTable(null);
      setAnalysis(null);
      setStep({ kind: 'upload', refusal: null });
    },
    setMapping,
    setNetwork,
    confirmMapping: () => {
      if (table === null || !hasRequired(mapping)) return;
      rememberMapping(storage(), table.headers, mapping);
      toReview(table, mapping, analysis === null ? null : selection);
    },
    openMatch: () => setStep({ kind: 'match' }),
    backFromMatch: () => setStep(analysis === null ? { kind: 'upload', refusal: null } : { kind: 'review' }),
    setSelection,
    setCurrency: setAsked,
    tick: ({ day, on }) => setTicks((t) => ({ ...t, [day]: on })),
    correct: (index, text) => setEdits((e) => ({ ...e, [index]: text })),
    remember: () => {
      if (target.id !== null) rememberSelection(storage(), target.id, selection);
    },
  };
}
