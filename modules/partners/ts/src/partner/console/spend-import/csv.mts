// The CSV and TSV reader: bytes to text, then text to cells. No dependency.
import { SpendImportError } from './errors.mts';

const DELIMITERS = ['\t', ';', ','] as const;
const SNIFF_LINES = 10;

function swapPairs(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length - (bytes.length % 2));
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out[i] = bytes[i + 1] ?? 0;
    out[i + 1] = bytes[i] ?? 0;
  }
  return out;
}

/** Google Ads writes UTF-16 LE without a BOM: ASCII text then has a zero in every odd byte. */
function looksUtf16Le(bytes: Uint8Array): boolean {
  const pairs = Math.min(bytes.length, 1000) >> 1;
  if (pairs === 0) return false;
  let oddZeros = 0;
  let evenZeros = 0;
  for (let i = 0; i < pairs * 2; i += 2) {
    if (bytes[i] === 0) evenZeros++;
    if (bytes[i + 1] === 0) oddZeros++;
  }
  return oddZeros > pairs / 2 && evenZeros < pairs / 10;
}

export function decodeText(bytes: Uint8Array): string {
  const [b0, b1, b2] = bytes;
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (b0 === 0xff && b1 === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (b0 === 0xfe && b1 === 0xff) return new TextDecoder('utf-16le').decode(swapPairs(bytes.subarray(2)));
  if (looksUtf16Le(bytes)) return new TextDecoder('utf-16le').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/** How many lines share the most common non-zero count of a delimiter, and that count. */
function consistency(perLine: number[]): [lines: number, count: number] {
  const tally = new Map<number, number>();
  for (const n of perLine) if (n > 0) tally.set(n, (tally.get(n) ?? 0) + 1);
  let best: [number, number] = [0, 0];
  for (const [count, lines] of tally) {
    if (lines > best[0] || (lines === best[0] && count > best[1])) best = [lines, count];
  }
  return best;
}

/**
 * The delimiter found the same number of times on the most of the first lines. A comma in a title
 * line, or a decimal comma, appears on too few lines or too unevenly to win.
 */
function sniffDelimiter(text: string): string {
  const perLine = DELIMITERS.map((): number[] => [0]);
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '\n') {
      if (perLine[0]?.length === SNIFF_LINES) break;
      for (const counts of perLine) counts.push(0);
    } else {
      const counts = perLine[DELIMITERS.indexOf(ch as (typeof DELIMITERS)[number])];
      if (counts !== undefined) counts[counts.length - 1] = (counts.at(-1) ?? 0) + 1;
    }
  }
  let best = 2;
  let bestScore: [number, number] = [0, 0];
  perLine.forEach((counts, i) => {
    const score = consistency(counts);
    if (score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) {
      best = i;
      bestScore = score;
    }
  });
  return DELIMITERS[best] ?? ',';
}

/** The rows of the text. A quoted cell that never closes refuses the file with the row it opens on. */
export function parseCsv(text: string): string[][] {
  const delimiter = sniffDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quotedFrom: number | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quotedFrom !== null) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quotedFrom = null;
      else cell += ch;
    } else if (ch === '"' && cell === '') quotedFrom = rows.length + 1;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (quotedFrom !== null) throw new SpendImportError('malformed', { row: quotedFrom, what: 'a quoted cell does not close' });
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
