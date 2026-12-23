// The partner ledger is append-only: no source file of the module deletes a line, and only the
// account fold updates one, where it moves the user of the line and nothing else.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const FOLD = 'services/account-fold.mts';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.(mts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));
}

/** The files that match, by their path in `src`. */
const filesWith = (pattern: RegExp): string[] => sources(SRC).filter((file) => pattern.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file));

describe('the partner ledger', () => {
  it('has no delete of a line, and an update in the account fold only', () => {
    expect(filesWith(/\.delete\(\s*ledger\s*\)/)).toEqual([]);
    expect(filesWith(/\.update\(\s*ledger\s*\)/)).toEqual([FOLD]);
  });

  it('changes only the user of a line in the account fold', () => {
    const updates = readFileSync(join(SRC, FOLD), 'utf8').split(/\.update\(\s*ledger\s*\)/).slice(1);
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.filter((u) => !/^\s*\.set\(\{ userId: [\w.]+ \}\)/.test(u))).toEqual([]);
  });
});
