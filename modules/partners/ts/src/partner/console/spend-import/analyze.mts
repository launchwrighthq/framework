// What the review step shows: the campaigns of the file, the default choice, and the chosen rows
// per day. Amounts stay in the currency of the file, as exact decimals.
import { headerWords } from './aliases.mts';
import { decimalMarkOf, type DecimalMark, parseAmount } from './amount.mts';
import { columnCell, detectNetwork } from './columns.mts';
import { type DayOrder, dayOrderOf, parseDay } from './days.mts';
import type { ColumnMapping, ReportAnalysis, ReportCampaign, ReportDay, ReportDayRow, ReportName, ReportSelection, ReportTable } from './types.mts';

/** An OCR confidence under this marks the day for a check. */
export const LOW_CONFIDENCE = 70;

interface ReadRow {
  index: number;
  /** '' in a report that has no days. */
  day: string;
  /** Null when the amount does not read: the row stays, to be filled in on review. */
  amount: string | null;
  cell: string;
  campaign: string;
  adSet: string;
}

const AD_WORDS: ReadonlySet<string> = new Set(['ad', 'ads', 'объявление', 'объявления', 'anuncio', 'anuncios', 'anzeige', 'annonce', 'reklam']);

/** The rows are ads when the header of the name column says so, else campaigns. */
export const rowsAreAds = (table: ReportTable, mapping: ColumnMapping): boolean =>
  mapping.campaign !== undefined && headerWords(table.headers[mapping.campaign] ?? '').some((word) => AD_WORDS.has(word));

/** The decimal mark of the Spend column, decided from all its values. */
export const spendMark = (table: ReportTable, mapping: ColumnMapping): DecimalMark | null =>
  decimalMarkOf(table.rows.map((row) => columnCell(row, mapping.spend)));

/** Each row whose day reads, and the rows whose day does not. Without a Day column every row reads, day ''. */
function readRows(table: ReportTable, mapping: ColumnMapping): { rows: ReadRow[]; unread: number[] } {
  const { day: dayColumn, spend } = mapping;
  if (spend === undefined) return { rows: [], unread: table.rows.map((_, index) => index) };
  const order: DayOrder = dayOrderOf(table.rows.map((row) => columnCell(row, dayColumn)));
  const mark = spendMark(table, mapping);
  const rows: ReadRow[] = [];
  const unread: number[] = [];
  table.rows.forEach((row, index) => {
    const day = dayColumn === undefined ? '' : parseDay(columnCell(row, dayColumn), order);
    if (day === null) {
      unread.push(index);
      return;
    }
    const cell = columnCell(row, spend);
    const amount = parseAmount(cell, mark)?.amount ?? null;
    rows.push({ index, day, amount, cell, campaign: columnCell(row, mapping.campaign), adSet: columnCell(row, mapping.adSet) });
  });
  return { rows, unread };
}

export function analyzeTable(table: ReportTable, mapping: ColumnMapping): ReportAnalysis {
  const { rows, unread } = readRows(table, mapping);
  const byName = new Map<string, ReportCampaign>();
  for (const row of rows) {
    const campaign = byName.get(row.campaign) ?? { name: row.campaign, adSets: [] };
    byName.set(row.campaign, campaign);
    if (row.adSet !== '' && !campaign.adSets.includes(row.adSet)) campaign.adSets.push(row.adSet);
  }
  return {
    network: detectNetwork(table.headers),
    mapping,
    rowCount: table.rows.length,
    campaigns: [...byName.values()],
    unreadRows: unread.map((index) => table.rowNumbers[index] ?? index + 1),
  };
}

/** Case, spaces and punctuation ignored. */
export function normaliseName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** A remembered choice cut to the campaigns and ad sets of this file. Null when none of it is here. */
export function selectionInFile(analysis: ReportAnalysis, remembered: ReportSelection | null): ReportSelection | null {
  if (remembered === null) return null;
  const here = new Map(analysis.campaigns.map((campaign) => [campaign.name, campaign.adSets]));
  const campaigns = remembered.campaigns.filter((name) => here.has(name));
  if (campaigns.length === 0) return null;
  const adSetsOf = (name: string): string[] => {
    const sets = here.get(name) ?? [];
    const saved = remembered.adSets[name];
    if (saved === undefined) return [...sets];
    const kept = saved.filter((adSet) => sets.includes(adSet));
    // An emptied choice was the partner's. A choice of ad sets that this file lacks falls back to all.
    return kept.length > 0 || saved.length === 0 ? kept : [...sets];
  };
  return { campaigns, adSets: Object.fromEntries(campaigns.map((name) => [name, adSetsOf(name)])) };
}

/**
 * The one campaign of the file, else the campaign named like ours, else none, each with all its ad
 * sets. A file with no Campaign column is chosen whole.
 */
export function defaultSelection(analysis: ReportAnalysis, campaignName: string): ReportSelection {
  if (analysis.mapping.campaign === undefined) {
    return { campaigns: [''], adSets: { '': [...(analysis.campaigns[0]?.adSets ?? [])] } };
  }
  const wanted = normaliseName(campaignName);
  const ticked =
    analysis.campaigns.length === 1
      ? analysis.campaigns
      : analysis.campaigns.filter((campaign) => wanted !== '' && normaliseName(campaign.name) === wanted);
  return {
    campaigns: ticked.map((campaign) => campaign.name),
    adSets: Object.fromEntries(ticked.map((campaign) => [campaign.name, [...campaign.adSets]])),
  };
}

/**
 * The chosen rows grouped by `keyOf`, in file order. A campaign absent from `adSets` keeps every ad
 * set, and a row with a blank ad set follows the choice of its campaign.
 */
function groupChosen(table: ReportTable, mapping: ColumnMapping, selection: ReportSelection, keyOf: (row: ReadRow) => string): Map<string, ReportDayRow[]> {
  const ticked = new Set(selection.campaigns);
  const groups = new Map<string, ReportDayRow[]>();
  for (const row of readRows(table, mapping).rows) {
    if (!ticked.has(row.campaign)) continue;
    const adSets = selection.adSets[row.campaign];
    if (row.adSet !== '' && adSets !== undefined && !adSets.includes(row.adSet)) continue;
    const confidence = mapping.spend === undefined ? undefined : table.confidence?.[row.index]?.[mapping.spend];
    const key = keyOf(row);
    const rows = groups.get(key) ?? [];
    rows.push({
      index: row.index,
      row: table.rowNumbers[row.index] ?? row.index + 1,
      amount: row.amount,
      cell: row.cell,
      lowConfidence: confidence !== undefined && confidence < LOW_CONFIDENCE,
    });
    groups.set(key, rows);
  }
  return groups;
}

/** The chosen rows per day, oldest first. */
export function sumDays(table: ReportTable, mapping: ColumnMapping, selection: ReportSelection): ReportDay[] {
  return [...groupChosen(table, mapping, selection, (row) => row.day)]
    .map(([day, rows]) => ({ day, rows }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** A report that has no days: its chosen rows per name, in file order. */
export function sumNames(table: ReportTable, mapping: ColumnMapping, selection: ReportSelection): ReportName[] {
  return [...groupChosen(table, mapping, selection, (row) => row.campaign)].map(([name, rows]) => ({ name, rows }));
}
