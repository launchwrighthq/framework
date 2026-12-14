// From cells to a report: the header row, the column mapping and the ad network.
import { aliasOf, COUNT_WORDS, headerWords, ID_WORDS, namesSpend, normaliseHeader } from './aliases.mts';
import { decimalMarkOf, parseAmount } from './amount.mts';
import { dayOrderOf, parseDay, periodEndOf } from './days.mts';
import { SpendImportError } from './errors.mts';
import type { ColumnMapping, ReportNetwork, ReportTable, SpendField } from './types.mts';

export const MAX_ROWS = 20_000;

export const SPEND_FIELDS: readonly SpendField[] = ['day', 'spend', 'campaign', 'adSet', 'currency'];

/** `field` set to `column`, or to none. A column serves one field, so it leaves any other field. */
export function withField(mapping: ColumnMapping, field: SpendField, column: number | null): ColumnMapping {
  const next: ColumnMapping = {};
  for (const key of SPEND_FIELDS) {
    const at = mapping[key];
    if (at !== undefined && key !== field && at !== column) next[key] = at;
  }
  if (column !== null) next[field] = column;
  return next;
}

const TOTAL_WORDS = ['total', 'totals', 'итого', 'всего', 'gesamt', 'total général', 'toplam', 'totale', '合计', '总计'];

/** The trimmed cell of `column`, or '' when the column is not mapped. */
export const columnCell = (row: readonly string[], column: number | undefined): string => (column === undefined ? '' : (row[column] ?? '').trim());

const isBlank = (row: readonly string[]): boolean => row.every((cell) => cell === '');

function recognisedFields(row: readonly string[]): number {
  return new Set(row.map((cell) => aliasOf(cell)?.field).filter((field) => field !== undefined)).size;
}

/** "Total", "Итого:" or the "Total: Account" of Google in the first cell that is not empty. */
function isTotalRow(row: readonly string[]): boolean {
  const first = (row.find((cell) => cell !== '') ?? '').toLowerCase();
  return TOTAL_WORDS.some((word) => first === word || first.startsWith(`${word}:`) || first.startsWith(`${word} `));
}

function fit<T>(row: readonly T[], width: number, pad: T): T[] {
  return Array.from({ length: width }, (_, i) => row[i] ?? pad);
}

export interface TableSource {
  /** The OCR confidence of each cell, in the shape of the cells. */
  confidence?: number[][];
  /** The 1-based row of the file that `cells[0]` came from. */
  firstRow?: number;
}

export function toReportTable(cells: string[][], source: TableSource = {}): ReportTable {
  const firstRow = source.firstRow ?? 1;
  const trimmed = cells.map((row) => row.map((cell) => cell.trim()));
  let headerAt = trimmed.findIndex((row) => recognisedFields(row) >= 2);
  if (headerAt < 0) headerAt = trimmed.findIndex((row) => !isBlank(row));
  if (headerAt < 0) throw new SpendImportError('no_columns');

  const headers = trimmed[headerAt] ?? [];
  const width = headers.length;
  const kept: number[] = [];
  const named = trimmed.slice(0, headerAt + 1);
  for (let i = headerAt + 1; i < trimmed.length; i++) {
    const row = trimmed[i] ?? [];
    if (isTotalRow(row)) named.push(row);
    if (isBlank(row) || isTotalRow(row)) continue;
    kept.push(i);
    if (kept.length > MAX_ROWS) throw new SpendImportError('too_many_rows', { row: i + firstRow });
  }
  const table: ReportTable = {
    headers,
    rows: kept.map((i) => fit(trimmed[i] ?? [], width, '')),
    rowNumbers: kept.map((i) => i + firstRow),
  };
  const periodEnd = periodEndOf(named.map((row) => row.join(' ')));
  if (periodEnd !== null) table.periodEnd = periodEnd;
  const { confidence } = source;
  if (confidence !== undefined) table.confidence = kept.map((i) => fit(confidence[i] ?? [], width, 0));
  return table;
}

/** Each field mapped to the column whose header is its best-ranked alias. */
export function autoMapping(headers: readonly string[]): ColumnMapping {
  const best = new Map<SpendField, { column: number; rank: number }>();
  headers.forEach((header, column) => {
    const alias = aliasOf(header);
    if (alias === null) return;
    const held = best.get(alias.field);
    if (held === undefined || alias.rank < held.rank) best.set(alias.field, { column, rank: alias.rank });
  });
  const mapping: ColumnMapping = {};
  for (const [field, { column }] of best) mapping[field] = column;
  return mapping;
}

/** The share of the cells of a column, not empty, that must read as days or as amounts. */
export const CONTENT_SHARE = 0.8;

interface ColumnReading {
  at: number;
  days: number;
  amounts: number;
  /** A count or an id is never Day or Spend. */
  excluded: boolean;
}

function readColumn(table: ReportTable, at: number): ColumnReading {
  const cells = table.rows.map((row) => (row[at] ?? '').trim()).filter((cell) => cell !== '');
  const share = (reads: (cell: string) => boolean): number => (cells.length === 0 ? 0 : cells.filter(reads).length / cells.length);
  const order = dayOrderOf(cells);
  const mark = decimalMarkOf(cells);
  const words = headerWords(table.headers[at] ?? '');
  const whole = cells.every((cell) => /^[\d\s\u00a0,.']+$/.test(cell) && decimalMarkOf([cell]) === null);
  return {
    at,
    days: share((cell) => parseDay(cell, order) !== null),
    amounts: share((cell) => parseAmount(cell, mark) !== null),
    excluded: (whole && words.some((word) => COUNT_WORDS.has(word))) || words.some((word) => ID_WORDS.has(word)),
  };
}

/** The readings with the highest `share`, at least CONTENT_SHARE. */
function best(readings: readonly ColumnReading[], share: (r: ColumnReading) => number): ColumnReading[] {
  const top = Math.max(CONTENT_SHARE, ...readings.map(share));
  return readings.filter((r) => share(r) >= top);
}

/**
 * Day and Spend found by what their cells hold, their headers breaking a tie. Campaign, Ad set and
 * Currency come from their headers. Spend is absent when no column decides it. Day falls back to
 * its header, so only a file that names no day at all reads as a report with no days.
 */
export function contentMapping(table: ReportTable): ColumnMapping {
  const byHeader = autoMapping(table.headers);
  const readings = table.headers.map((_, at) => readColumn(table, at));
  const days = best(
    readings.filter((r) => !r.excluded),
    (r) => r.days,
  );
  const day = (days.find((r) => aliasOf(table.headers[r.at] ?? '')?.field === 'day') ?? days[0])?.at ?? byHeader.day;
  const named = new Set([byHeader.campaign, byHeader.adSet, byHeader.currency, day]);
  const tied = best(
    readings.filter((r) => !r.excluded && !named.has(r.at)),
    (r) => r.amounts,
  );
  const worded = tied.length > 1 ? tied.filter((r) => namesSpend(table.headers[r.at] ?? '')) : tied;
  const spend = worded.find((r) => r.at === byHeader.spend)?.at ?? (worded.length === 1 ? worded[0]?.at : undefined);
  const mapping: ColumnMapping = {};
  if (day !== undefined) mapping.day = day;
  if (spend !== undefined) mapping.spend = spend;
  for (const field of ['campaign', 'adSet', 'currency'] as const) {
    const at = byHeader[field];
    if (at !== undefined && at !== day && at !== spend) mapping[field] = at;
  }
  return mapping;
}

/** The network that the signature columns name. They only name the export; the aliases map it. */
export function detectNetwork(headers: readonly string[]): ReportNetwork {
  const names = new Set(headers.map(normaliseHeader));
  const has = (...any: string[]): boolean => any.some((name) => names.has(name));
  if (has('reporting starts', 'начало отчетности') || headers.some((h) => /^amount spent\s*\(/i.test(h.trim()))) return 'meta';
  if (has('swipe ups', 'ad squad name')) return 'snapchat';
  if (has('cost') && has('campaign name') && has('ad group name')) return 'tiktok';
  if (has('cost') && has('currency code')) return 'google';
  if (has('campaign id') && has('cost')) return 'exoclick';
  if (has('campaign id') && has('spent')) return 'propellerads';
  return 'unknown';
}

/** The key under which a mapping is remembered for a set of headers. */
export function headerKey(headers: readonly string[]): string {
  return headers.map(normaliseHeader).join('|');
}
