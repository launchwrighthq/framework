// The report of one set: a line per path, one summary line, the count to move and the problems.

/** What a command did, or would do, with one set. */
export interface SetReport {
  set: string;
  lines: string[];
  summary: string;
  /** The files that move, or would move without `--apply`. */
  moves: number;
  bytes: number;
  /** Conflicts, refused keys, failed transfers, missing blobs and files that differ. Any makes the exit code 1. */
  problems: number;
}

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'];

/** A byte count for a person: `512 B`, `1.5 kB`, `2.1 GB`. */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${UNITS[unit]}`;
}

/** One indented line: a word of 9 characters, the path, and an optional detail. */
export function pathLine(word: string, path: string, detail?: string): string {
  return `  ${word.padEnd(9)} ${path}${detail === undefined ? '' : `  ${detail}`}`;
}

/** `1 file` or `3 files`. */
export function files(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`;
}

/** The last line of a run of push or pull. */
export function totalLine(reports: readonly SetReport[], opts: { apply: boolean }): string {
  const moves = reports.reduce((n, r) => n + r.moves, 0);
  const bytes = formatBytes(reports.reduce((n, r) => n + r.bytes, 0));
  if (opts.apply) return `moved ${files(moves)} (${bytes})`;
  return moves === 0 ? 'dry run: nothing to move' : `dry run: ${files(moves)} to move (${bytes}); add --apply to move them`;
}
