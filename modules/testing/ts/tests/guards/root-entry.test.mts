import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** The `lw test` runner and the test targets: `@launchwrighthq/testing/commands` exports them. */
const HEAVY = [/^commands\//, /^drivers\/target\//, /^services\/targets(-sync)?\.mts$/];

/** The local files that `file` imports at load time. `import type` and `export type` load nothing. */
function staticImports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const specifiers: string[] = [];
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) specifiers.push((node.moduleSpecifier as ts.StringLiteral).text);
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) specifiers.push((node.moduleSpecifier as ts.StringLiteral).text);
  }
  return specifiers.filter((s) => s.startsWith('.')).map((s) => resolve(dirname(file), s));
}

/** Each file that `entry` loads, with the import chain from `entry` to it. */
function loadGraph(entry: string): Map<string, string[]> {
  const chains = new Map<string, string[]>([[entry, [entry]]]);
  const queue = [entry];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const next of staticImports(file)) {
      if (chains.has(next) || !existsSync(next)) continue;
      chains.set(next, [...(chains.get(file) ?? []), next]);
      queue.push(next);
    }
  }
  return chains;
}

describe('package root entry', () => {
  it('loads no command or test target module at import', () => {
    const reached = [...loadGraph(resolve(SRC, 'index.mts')).values()]
      .map((chain) => chain.map((f) => relative(SRC, f)))
      .filter((chain) => HEAVY.some((rule) => rule.test(chain.at(-1) ?? '')))
      .map((chain) => chain.join(' -> '));
    expect(reached).toEqual([]);
  });
});
