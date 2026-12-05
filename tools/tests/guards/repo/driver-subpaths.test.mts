// A consumer of the `.` export of a module loads no heavy provider SDK. Each fixture program is one
// file that imports a module by its package name. The guard lists the files of that program.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { CompilerHost, CompilerOptions, SourceFile } from 'typescript';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const ts = createRequire(join(ROOT, 'tools', 'package.json'))('typescript') as typeof import('typescript');

/** The provider SDKs that a driver subpath carries. A file of one of these paths is heavy. */
const HEAVY_SDKS = ['/node_modules/@aws-sdk/', '/node_modules/@smithy/', '/node_modules/@anthropic-ai/sdk/'];
const SDK_IMPORT = /['"](?:@aws-sdk\/|@smithy\/|@anthropic-ai\/sdk)/;

const OPTIONS: CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ES2023,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  jsx: ts.JsxEmit.Preserve,
  noEmit: true,
  skipLibCheck: true,
  types: [],
};

/** The TS package folder and npm name of every module. */
function modules(): Array<{ name: string; dir: string }> {
  return readdirSync(join(ROOT, 'modules'))
    .filter((m) => existsSync(join(ROOT, 'modules', m, 'ts', 'package.json')))
    .sort()
    .map((m) => {
      const dir = join(ROOT, 'modules', m, 'ts');
      return { name: (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string }).name, dir };
    });
}

const heavy = (file: SourceFile): boolean => HEAVY_SDKS.some((sdk) => file.fileName.includes(sdk));

/** A compiler host that serves the fixture files and parses every other file once for all programs. */
function cachedHost(fixtures: Map<string, string>): CompilerHost {
  const host = ts.createCompilerHost(OPTIONS);
  const parsed = new Map<string, SourceFile | undefined>();
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (file) => fixtures.get(file) ?? read(file);
  host.fileExists = (file) => fixtures.has(file) || exists(file);
  host.getSourceFile = (file, version, onError) => {
    const text = fixtures.get(file);
    if (text !== undefined) return ts.createSourceFile(file, text, version);
    if (!parsed.has(file)) parsed.set(file, getSourceFile(file, version, onError));
    return parsed.get(file);
  };
  return host;
}

/** The files of a fixture program in `dir` that imports `specifier`, by specifier. */
function fixturePrograms(imports: Array<{ dir: string; specifier: string }>): Map<string, readonly SourceFile[]> {
  const files = new Map(imports.map(({ dir, specifier }, i) => [join(dir, `consumer-${i}.fixture.mts`), specifier]));
  const texts = new Map([...files].map(([file, specifier]) => [file, `import * as root from '${specifier}';\nexport const used = root;\n`]));
  const host = cachedHost(texts);
  return new Map([...files].map(([file, specifier]) => [specifier, ts.createProgram([file], OPTIONS, host).getSourceFiles()]));
}

/** The first file outside node_modules that imports a heavy SDK, for the message. */
function importer(files: readonly SourceFile[]): string {
  const own = files.find((f) => !f.fileName.includes('/node_modules/') && SDK_IMPORT.test(f.text));
  return own ? own.fileName.slice(ROOT.length + 1) : 'a dependency';
}

describe('driver subpaths', () => {
  it('loads no heavy provider SDK file in a program that imports the root export of a module', () => {
    const found: string[] = [];
    for (const [name, files] of fixturePrograms(modules().map((m) => ({ dir: m.dir, specifier: m.name })))) {
      const sdk = files.filter(heavy);
      if (sdk.length > 0) found.push(`${name}: ${sdk.length} SDK files, imported by ${importer(files)}; move that driver to a subpath export`);
    }
    expect(found).toEqual([]);
  });

  it('finds the SDK files in a program that imports a driver subpath', () => {
    const dir = join(ROOT, 'modules', 'storage', 'ts');
    const files = fixturePrograms([{ dir, specifier: '@launchwrighthq/storage/s3' }]).get('@launchwrighthq/storage/s3') ?? [];
    expect(files.some(heavy)).toBe(true);
  });
});
