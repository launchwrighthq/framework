// A browser bundle loads the root entries of `client` and `i18n` and the UI adapters of `client`.
// No file that one of them loads imports a Node module or the Node server of Hono, so a browser
// build does not depend on tree shaking. The guard follows each import that stays at run time:
// `import type` leaves none, and `import { type A }` leaves one under `verbatimModuleSyntax`.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Node } from 'typescript';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const ts = createRequire(join(ROOT, 'tools', 'package.json'))('typescript') as typeof import('typescript');

const PLANTED = join(ROOT, 'tools', 'fixtures', 'browser-entries', 'planted');
const BROWSER_ENTRIES = ['@launchwrighthq/client', '@launchwrighthq/client/react', '@launchwrighthq/client/solid', '@launchwrighthq/i18n'];
const NODE_SERVER = '@hono/node-server';
const SOURCE = /\.(?:mts|ts|tsx)$/;

interface Package {
  dir: string;
  exports: Record<string, unknown>;
}

interface Edge {
  specifier: string;
  typeOnly: boolean;
}

interface Graph {
  /** Each import of a specifier outside the workspace, as `<specifier> in <file>`. */
  outside: string[];
  /** Each import of a workspace package, as `<specifier> in <file>`. */
  inside: string[];
}

/** The TS package of every module of `root`, by npm name. */
function packages(root: string): Map<string, Package> {
  const out = new Map<string, Package>();
  for (const module of readdirSync(join(root, 'modules')).sort()) {
    const dir = join(root, 'modules', module, 'ts');
    if (!existsSync(join(dir, 'package.json'))) continue;
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; exports?: Record<string, unknown> };
    out.set(pkg.name, { dir, exports: pkg.exports ?? {} });
  }
  return out;
}

/** The imports of one source file: static imports, re-exports and `import()` of a literal. */
function edges(file: string): Edge[] {
  const out: Edge[] = [];
  const visit = (node: Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push({ specifier: node.moduleSpecifier.text, typeOnly: node.importClause?.isTypeOnly === true });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push({ specifier: node.moduleSpecifier.text, typeOnly: node.isTypeOnly });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteralLike(first)) out.push({ specifier: first.text, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2023, false));
  return out;
}

/** The file that `specifier` names for an import in `from`: a relative file, or an export of a workspace package. Null outside the workspace. */
function resolve(known: Map<string, Package>, from: string, specifier: string): string | null {
  if (specifier.startsWith('.')) return join(dirname(from), specifier);
  const parts = specifier.split('/');
  const pkg = known.get(parts.slice(0, 2).join('/'));
  if (pkg === undefined) return null;
  const target = pkg.exports[['.', ...parts.slice(2)].join('/')];
  if (typeof target !== 'string') throw new Error(`${from}: ${specifier} is not a path in the exports of its package`);
  return join(pkg.dir, target);
}

/** The imports of every file that the entry `specifier` loads in `root`. `types` follows the type imports too. */
function graph(root: string, specifier: string, { types }: { types: boolean }): Graph {
  const known = packages(root);
  const entry = resolve(known, join(root, 'entry.mts'), specifier);
  if (entry === null) throw new Error(`${specifier} is not a package of ${root}`);
  const seen = new Set([entry]);
  const queue = [entry];
  const found: Graph = { outside: [], inside: [] };
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!SOURCE.test(file)) continue;
    for (const edge of edges(file)) {
      if (edge.typeOnly && !types) continue;
      const target = resolve(known, file, edge.specifier);
      const line = `${edge.specifier} in ${file.slice(root.length + 1)}`;
      if (target === null) found.outside.push(line);
      else if (!edge.specifier.startsWith('.')) found.inside.push(line);
      if (target !== null && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return found;
}

const isNode = (specifier: string): boolean =>
  specifier.startsWith('node:') || builtinModules.includes(specifier) || specifier === NODE_SERVER || specifier.startsWith(`${NODE_SERVER}/`);

/** The imports that a browser cannot load, in the files that the entry `specifier` loads at run time. */
function nodeImports(root: string, specifier: string): string[] {
  return graph(root, specifier, { types: false })
    .outside.filter((line) => isNode(line.slice(0, line.indexOf(' in '))))
    .sort();
}

describe('browser entries', () => {
  it('finds each planted import of a Node module and of the Node server, through a second package', () => {
    expect(nodeImports(PLANTED, '@launchwrighthq/page')).toEqual([
      '@hono/node-server in modules/base/ts/src/services/serve.mts',
      'node:crypto in modules/page/ts/src/services/load.mts',
      'node:fs in modules/page/ts/src/services/load.mts',
      'node:path in modules/page/ts/src/services/load.mts',
      'os in modules/base/ts/src/services/serve.mts',
    ]);
  });

  it('finds nothing behind a type import and a clean entry of a second package', () => {
    expect(nodeImports(PLANTED, '@launchwrighthq/page/clean')).toEqual([]);
  });

  it.each(BROWSER_ENTRIES)('loads no Node module and no Node server from %s', (specifier) => {
    expect(nodeImports(ROOT, specifier).map((line) => `${line}: move the importer to a /server entry, or import a browser-safe subpath`)).toEqual([]);
  });

  it('finds the Node modules of the server entries, which hold what the roots leave out', () => {
    expect(nodeImports(ROOT, '@launchwrighthq/client/server')).toContain('node:async_hooks in modules/client/ts/src/services/request-scope.mts');
    expect(nodeImports(ROOT, '@launchwrighthq/client/react/server')).toContain('node:stream in modules/client/ts/src/react/services/renderer.mts');
    expect(nodeImports(ROOT, '@launchwrighthq/i18n/server')).toContain('node:fs/promises in modules/i18n/ts/src/services/files.mts');
  });

  it('names the llm module in no file that the i18n root loads, type imports included', () => {
    const named = graph(ROOT, '@launchwrighthq/i18n', { types: true }).inside.filter((line) => line.startsWith('@launchwrighthq/llm'));
    expect(named).toEqual([]);
  });
});
