// The currency of the rows that the review sums, in this order: the Currency column, a code in the
// Spend header, a symbol on the amounts. None when nothing names it, and the review asks.
import { HEADER_WORDS, headerWords } from './aliases.mts';
import { parseAmount } from './amount.mts';
import { CURRENCY_CODES } from './currencies.mts';
import type { ColumnMapping, DetectedCurrency, ReportTable } from './types.mts';

const distinct = (codes: Iterable<string | null | undefined>): string[] =>
  [...new Set([...codes].filter((code): code is string => code != null))].sort();

/**
 * What the Spend header names as its currency, as "(EUR)", ", EUR", "in EUR" or " EUR" at the end.
 * A known code is the currency. Any other word ("Spent budget, Gram") is a currency that the import
 * does not know, and the review asks, unless it is a header word such as "Cost (estimated)".
 */
export function headerCurrency(header: string): { code: string } | { word: string } | null {
  const text = header.trim();
  const placed = [/[([]\s*(\p{L}+)\s*[)\]]/u, /,\s*(\p{L}+)\s*$/u, /\bin\s+(\p{L}+)\s*$/iu, /\s(\p{L}+)\s*$/u];
  const words = placed.map((form) => form.exec(text)?.[1]);
  // Three capitals in a bracket, after a comma or after "in" read as an ISO code even off the list ("(RSD)").
  const code = words.find((word, at) => word !== undefined && (CURRENCY_CODES.has(word.toUpperCase()) || (at < 3 && /^[A-Z]{3}$/.test(word))));
  if (code !== undefined) return { code: code.toUpperCase() };
  const word = words.find((found) => found !== undefined && !headerWords(found).some((w) => HEADER_WORDS.has(w)));
  return word === undefined ? null : { word };
}

/** The currency over `rows` (indices into the table, every row by default). */
export function detectCurrency(table: ReportTable, mapping: ColumnMapping, rows: readonly number[] = table.rows.map((_, index) => index)): DetectedCurrency {
  const none: DetectedCurrency = { currencies: [], source: null, word: null };
  const cells = (column: number): string[] => rows.map((index) => (table.rows[index]?.[column] ?? '').trim());
  if (mapping.currency !== undefined) {
    const codes = distinct(cells(mapping.currency).map((cell) => (/^[A-Z]{3}$/i.test(cell) ? cell.toUpperCase() : null)));
    if (codes.length > 0) return { ...none, currencies: codes, source: 'column' };
  }
  if (mapping.spend === undefined) return none;
  const named = headerCurrency(table.headers[mapping.spend] ?? '');
  if (named !== null && 'code' in named) return { ...none, currencies: [named.code], source: 'header' };
  const symbols = distinct(cells(mapping.spend).map((cell) => parseAmount(cell)?.symbolCurrency));
  if (symbols.length > 0) return { ...none, currencies: symbols, source: 'symbol' };
  return named === null ? none : { ...none, word: named.word };
}
