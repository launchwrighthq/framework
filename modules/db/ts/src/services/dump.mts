// The normal form of a `pg_dump --schema-only` text, so two dumps of one schema compare equal
// whatever the order of the objects and of the columns.
import { sha256 } from '@launchwrighthq/kernel/fs';

/** The most differing lines that `dumpDiff` gives. */
export const DIFF_LINES = 50;

/** Lines that carry no schema: comments, blank lines and psql meta commands such as `\restrict <key>`. */
const NOISE = /^(--|\\)|^\s*$/;

/** Statements that set the session of the restore, not the schema. */
const SESSION = /^(SET |SELECT pg_catalog\.set_config\()/;

/**
 * Column options that carry no schema. pg_dump 17 prints
 * `SET (pg_attver=<counter>)` for each column, and the counter differs between two databases of one schema.
 */
const VOLATILE_COLUMN_OPTIONS = new Set(['pg_attver']);

/** `ALTER TABLE ... ALTER COLUMN ... SET (<options>);`: group 1 is the text up to `(`, group 2 the options. */
const COLUMN_OPTIONS = /^(ALTER TABLE .+ ALTER COLUMN .+ SET \()([^()]*)\);$/;

/** The number of dollar quote marks (`$$`, `$body$`) in a line. An odd number opens or closes a body. */
function dollarMarks(line: string): number {
  return line.match(/\$[A-Za-z_]*\$/g)?.length ?? 0;
}

/** The statements of a dump: each one its trimmed lines. A `;` at a line end inside a function body does not end one. */
function statements(text: string): string[][] {
  const out: string[][] = [];
  let current: string[] = [];
  let inBody = false;
  for (const raw of text.split('\n')) {
    if (!inBody && NOISE.test(raw)) continue;
    const line = raw.trim();
    current.push(line);
    if (dollarMarks(line) % 2 === 1) inBody = !inBody;
    if (!inBody && line.endsWith(';')) {
      out.push(current);
      current = [];
    }
  }
  if (current.length > 0) out.push(current);
  return out;
}

/**
 * The items of one statement. A `CREATE TABLE` gives one item per column or constraint line,
 * `<head>: <line>` without the trailing comma, so the column order does not count and a changed
 * column differs in one item. Any other statement is one item, its lines joined by `\n`.
 */
function items(lines: string[]): string[] {
  const [head, ...rest] = lines;
  if (head === undefined || !/^CREATE (UNLOGGED )?TABLE .*\($/.test(head)) return [lines.join('\n')];
  const name = head.slice(0, -1).trim();
  return [head, ...rest.map((l) => `${name}: ${l.replace(/,$/, '')}`)];
}

/**
 * A column option statement without its volatile options: the other options stay, and a statement
 * with only volatile options gives none. Any other statement stays as it is.
 */
function withoutVolatileOptions(lines: string[]): string[][] {
  const match = COLUMN_OPTIONS.exec(lines.join(' '));
  if (!match) return [lines];
  const options = (match[2] as string).split(',').map((o) => o.trim());
  const kept = options.filter((o) => !VOLATILE_COLUMN_OPTIONS.has((o.split('=')[0] as string).trim().toLowerCase()));
  if (kept.length === options.length) return [lines];
  return kept.length === 0 ? [] : [[`${match[1]}${kept.join(', ')});`]];
}

/** The schema items of a dump, normalized and sorted by name (see `items`). */
export function normalizeDump(text: string): string[] {
  return statements(text)
    .filter((s) => !SESSION.test(s[0] ?? ''))
    .flatMap(withoutVolatileOptions)
    .flatMap(items)
    .sort();
}

/** The sha256 of a normalized dump. */
export function dumpFingerprint(normal: string[]): string {
  return sha256(normal.join('\n'));
}

/**
 * The lines of the items that only one normalized dump holds, in sort order: `- ` for a line of
 * `a` only, `+ ` for a line of `b` only. `total` counts every such line; `lines` holds the first 50.
 */
export function dumpDiff(a: string[], b: string[]): { lines: string[]; total: number } {
  const count = (list: string[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of list) m.set(s, (m.get(s) ?? 0) + 1);
    return m;
  };
  const inA = count(a);
  const inB = count(b);
  const only: Array<[string, string]> = [];
  for (const [list, own, other, mark] of [
    [a, inA, inB, '- '],
    [b, inB, inA, '+ '],
  ] as const) {
    for (const s of new Set(list)) {
      const extra = (own.get(s) ?? 0) - (other.get(s) ?? 0);
      for (let i = 0; i < extra; i++) only.push([s, mark]);
    }
  }
  // A table line or a column statement sorts by its table and column name, so a changed column shows `-` then `+`.
  const group = /^CREATE (UNLOGGED )?TABLE [^:]+: \S+|^ALTER TABLE .+ ALTER COLUMN \S+/;
  const key = (s: string, mark: string): string => `${group.exec(s)?.[0] ?? s}\u0000${mark === '- ' ? 0 : 1}\u0000${s}`;
  only.sort(([x, mx], [y, my]) => (key(x, mx) < key(y, my) ? -1 : 1));
  const all = only.flatMap(([s, mark]) => s.split('\n').map((l) => `${mark}${l}`));
  return { lines: all.slice(0, DIFF_LINES), total: all.length };
}
