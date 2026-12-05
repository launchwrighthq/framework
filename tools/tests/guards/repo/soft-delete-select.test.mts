// A raw select on a soft-delete table reads the deleted rows too. Outside the `db` helpers, such a
// line must call `withDeleted()`, so the read of deleted rows is a choice the reader sees.
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const SKIP = new Set(['node_modules', 'dist', '.lw', 'tests']);
const SOURCE = /\.(?:mts|ts|tsx)$/;
/** The `db` module itself: its helpers are the reads that hide deleted rows. */
const HELPERS = join('modules', 'db', 'ts', 'src');
const TABLE = /export const (\w+) = (?:table|extend)\(/g;

function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) sourceFiles(path, out);
    } else if (SOURCE.test(entry.name)) out.push(path);
  }
  return out;
}

/** The exported names of the soft-delete tables in `files`: a `table(` call with `softDelete: true`, or an `extend(` of one. */
function softDeleteNames(texts: Map<string, string>): Set<string> {
  const names = new Set<string>();
  const extensions: Array<[string, string]> = [];
  for (const text of texts.values()) {
    const starts = [...text.matchAll(TABLE)];
    starts.forEach((m, i) => {
      const body = text.slice(m.index, starts[i + 1]?.index ?? text.length);
      if (/softDelete:\s*true/.test(body)) names.add(m[1] as string);
      const base = /extend\(\s*(\w+)/.exec(body)?.[1];
      if (base) extensions.push([m[1] as string, base]);
    });
  }
  for (const [name, base] of extensions) if (names.has(base)) names.add(name);
  return names;
}

/** Each `<file>:<line>` with a raw select from a soft-delete table and no `withDeleted(` call. */
function rawSoftDeleteSelects(root: string): string[] {
  const files = ['modules', 'playground'].flatMap((d) => sourceFiles(join(root, d))).filter((f) => !relative(root, f).startsWith(HELPERS));
  const texts = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
  const names = softDeleteNames(texts);
  if (names.size === 0) return [];
  const from = new RegExp(`\\.from\\(\\s*(?:${[...names].join('|')})\\b`);
  const out: string[] = [];
  for (const [file, text] of texts) {
    text.split('\n').forEach((line, i) => {
      if (from.test(line) && !line.includes('withDeleted(')) out.push(`${relative(root, file)}:${i + 1}`);
    });
  }
  return out.sort();
}

describe('rawSoftDeleteSelects', () => {
  it('finds no raw select of a soft-delete table without withDeleted', () => {
    expect(rawSoftDeleteSelects(ROOT)).toEqual([]);
  });

  it('reports a planted raw select and passes the line that calls withDeleted', async () => {
    const root = await tmpDir();
    const dir = join(root, 'modules', 'shop', 'ts', 'src');
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, 'schema.mts'),
      ["export const members = table('shop', 'members', { id: col.id() }, { softDelete: true });", "export const plain = table('shop', 'plain', { id: col.id() });", 'export const wide = extend(members, {});', ''].join('\n'),
    );
    await writeFile(
      join(dir, 'reads.mts'),
      ['await db.select().from(members);', 'await db.select().from(withDeleted(members));', 'await db.select().from(plain);', 'await db.select().from(wide).limit(1);', ''].join('\n'),
    );
    expect(rawSoftDeleteSelects(root)).toEqual(['modules/shop/ts/src/reads.mts:1', 'modules/shop/ts/src/reads.mts:4']);
  });
});
