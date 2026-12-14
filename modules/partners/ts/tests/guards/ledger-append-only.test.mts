// The partner ledger is append-only: no source file of the module updates or deletes a line.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.(mts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []));
}

describe('the partner ledger', () => {
  it('has no update or delete of a line in any source file', () => {
    const writes = sources(SRC).filter((file) => /\.(update|delete)\(\s*ledger\s*\)/.test(readFileSync(file, 'utf8')));
    expect(writes).toEqual([]);
  });
});
