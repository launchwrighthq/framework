// The shapes of the spend import: a report as cells, the column mapping, the campaigns found and
// the rows per day. Browser-safe: no import runs at load time.

/** A field that a column of the file can hold. Day and Spend are required. */
export type SpendField = 'day' | 'campaign' | 'adSet' | 'spend' | 'currency';

/** A report as cells: the header row found, title and total rows dropped. */
export interface ReportTable {
  headers: string[];
  rows: string[][];
  /** The 1-based row of the file or the sheet that each kept row came from. */
  rowNumbers: number[];
  /** The last day of the period that a title or a total line names, such as the last day of the month for `Total in Oct 2026`. */
  periodEnd?: string;
  /** Screenshots only: the OCR confidence of each cell, 0 to 100, in the shape of `rows`. */
  confidence?: number[][];
}

/** The column index of each field, or absent. */
export type ColumnMapping = Partial<Record<SpendField, number>>;

/** The ad network that the signature columns name. `unknown` is an export that none matches. */
export type ReportNetwork = 'meta' | 'tiktok' | 'snapchat' | 'google' | 'exoclick' | 'propellerads' | 'unknown';

export const REPORT_NETWORKS: readonly Exclude<ReportNetwork, 'unknown'>[] = ['meta', 'tiktok', 'snapchat', 'google', 'exoclick', 'propellerads'];

/** Where the currency came from: the Currency column, a code in the Spend header, or a symbol on the amounts. */
export type CurrencySource = 'column' | 'header' | 'symbol';

/** One campaign of the file, with its ad sets when the file has that column. */
export interface ReportCampaign {
  name: string;
  adSets: string[];
}

/** One chosen row behind a day, so that a correction stays with its row. */
export interface ReportDayRow {
  /** The index into `ReportTable.rows`. */
  index: number;
  /** The 1-based row of the file. */
  row: number;
  /** An exact decimal in the currency of the file, or null when the amount does not read. */
  amount: string | null;
  /** The Spend cell as the file holds it. */
  cell: string;
  /** The OCR read the Spend cell with low confidence. */
  lowConfidence: boolean;
}

export interface ReportDay {
  day: string;
  rows: ReportDayRow[];
}

/** One name of a report that has no days, and the chosen rows behind it. */
export interface ReportName {
  name: string;
  rows: ReportDayRow[];
}

/** What the review step shows before the server converts anything. */
export interface ReportAnalysis {
  network: ReportNetwork;
  mapping: ColumnMapping;
  rowCount: number;
  campaigns: ReportCampaign[];
  /** The 1-based rows of the file whose day does not read. The import leaves them out. */
  unreadRows: number[];
}

/** The currencies that the first source to name any names, sorted. More than one holds Save. */
export interface DetectedCurrency {
  currencies: string[];
  source: CurrencySource | null;
  /** A word where the Spend header names its currency that is no known code ("Gram"). */
  word: string | null;
}

/** The chosen campaign names, and for each one the ad sets left chosen. */
export interface ReportSelection {
  campaigns: string[];
  adSets: Record<string, string[]>;
}

/** The stages of reading a file. `ocr` carries the engine's own percent. */
export type AnalyzeStage = 'read' | 'ocr' | 'columns' | 'group' | 'convert';
