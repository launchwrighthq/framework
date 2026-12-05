// The llm service gets its keys from an injected key reader. The `lw llm` command runs in the CLI
// process, so it may read the environment there.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', '..', 'src');
const CLI_ONLY = /^store\/commands\//;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.mts') ? [join(dir, e.name)] : []));
}

describe('the llm sources', () => {
  it('read no process environment outside the lw llm command', () => {
    const files = sources(SRC).filter((f) => !CLI_ONLY.test(relative(SRC, f)));
    expect(files.map((f) => relative(SRC, f))).toContain('services/manager.mts');
    const readers = files.filter((f) => /\bprocess\.env\b/.test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f));
    expect(readers).toEqual([]);
  });
});
