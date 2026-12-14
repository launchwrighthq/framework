// What the browser remembers between imports: the column mapping per set of headers, and the chosen
// campaigns and ad sets per campaign. Browser storage only; a garbled entry reads as nothing.
import { headerKey, SPEND_FIELDS } from './columns.mts';
import type { ColumnMapping, ReportSelection } from './types.mts';

/** The `getItem` and `setItem` of a Web Storage object, which the page passes. */
export interface ImportStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const MAPPING_PREFIX = 'partners.spendImport.mapping.';
const SELECTION_PREFIX = 'partners.spendImport.selection.';

function read(storage: ImportStorage, key: string): unknown {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch (e) {
    // A hand-edited entry that is not JSON: the import starts from the automatic mapping.
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

export function recallMapping(storage: ImportStorage, headers: readonly string[]): ColumnMapping | null {
  const stored = read(storage, MAPPING_PREFIX + headerKey(headers));
  if (!isRecord(stored)) return null;
  const mapping: ColumnMapping = {};
  for (const field of SPEND_FIELDS) {
    const column = stored[field];
    if (column === undefined) continue;
    if (typeof column !== 'number' || !Number.isInteger(column) || column < 0 || column >= headers.length) return null;
    mapping[field] = column;
  }
  return mapping;
}

export function rememberMapping(storage: ImportStorage, headers: readonly string[], mapping: ColumnMapping): void {
  storage.setItem(MAPPING_PREFIX + headerKey(headers), JSON.stringify(mapping));
}

export function recallSelection(storage: ImportStorage, campaignId: string): ReportSelection | null {
  const stored = read(storage, SELECTION_PREFIX + campaignId);
  if (!isRecord(stored) || !isStrings(stored.campaigns) || !isRecord(stored.adSets)) return null;
  const adSets: Record<string, string[]> = {};
  for (const [name, list] of Object.entries(stored.adSets)) {
    if (!isStrings(list)) return null;
    adSets[name] = list;
  }
  return { campaigns: stored.campaigns, adSets };
}

export function rememberSelection(storage: ImportStorage, campaignId: string, selection: ReportSelection): void {
  storage.setItem(SELECTION_PREFIX + campaignId, JSON.stringify(selection));
}
