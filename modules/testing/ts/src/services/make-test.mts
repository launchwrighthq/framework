// `lw make:test <source> [--tier]`: the test file of a source file at its
// mirror path, rendered from the template of the tier.
import { existsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { addImports, camel, type GeneratedFile, makeError, pascal, readManifest, readSource, snake, upper } from './generated.mts';
import { fill, type LanguageTemplate, TEMPLATES, TEST_APP } from './templates/index.mts';
import type { Tier } from './tiers.mts';

/** The longest Python line that ruff accepts in the framework (`line-length`). */
const PY_LINE = 100;
/** Kind suffixes of project files that a test name leaves out. */
const KIND_SUFFIX = /\.(page|job|command|feature|card|provider)$/;

interface Export {
  name: string;
  /** True for a default export: `import name from`. */
  isDefault: boolean;
  isClass: boolean;
}

const TS_DECL = /^export\s+(default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|const|let|var|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
const TS_LIST = /^export\s*\{([^}]*)\}/gm;

/** The value exports of a TS source, in source order. Types, interfaces and `export *` are left out. */
export function tsExports(text: string): Export[] {
  const found: Array<Export & { at: number }> = [];
  for (const m of text.matchAll(TS_DECL)) {
    found.push({ name: m[3] as string, isDefault: m[1] !== undefined, isClass: m[2] === 'class', at: m.index });
  }
  for (const m of text.matchAll(TS_LIST)) {
    for (const part of (m[1] as string).split(',')) {
      const item = part.trim();
      if (item === '' || item.startsWith('type ')) continue;
      const name = (item.split(/\s+as\s+/)[1] ?? item).trim();
      if (name !== 'default') found.push({ name, isDefault: false, isClass: /^[A-Z]/.test(name) && !/^[A-Z0-9_]+$/.test(name), at: m.index });
    }
  }
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.at - b.at)
    .filter((e) => !seen.has(e.name) && seen.add(e.name))
    .map(({ name, isDefault, isClass }) => ({ name, isDefault, isClass }));
}

const PY_DEF = /^(?:async\s+def|def|class)\s+([A-Za-z]\w*)|^([A-Z][A-Z0-9_]*)\s*(?::[^=\n]+)?=/gm;

/** The public names of a Python module: `__all__` when it has one, else its top-level defs, classes and constants. */
export function pyExports(text: string): Export[] {
  const all = /^__all__\s*=\s*[[(]([^\])]*)[\])]/m.exec(text);
  const names = all
    ? [...(all[1] as string).matchAll(/['"](\w+)['"]/g)].map((m) => m[1] as string)
    : [...text.matchAll(PY_DEF)].map((m) => (m[1] ?? m[2]) as string);
  return [...new Set(names)].filter((n) => !n.startsWith('_')).map((name) => ({ name, isDefault: false, isClass: /^[A-Z][a-z]/.test(name) }));
}

/** Ruff's `order-by-type`: constants, then classes, then the rest, each in ASCII order. */
function pyNameOrder(a: string, b: string): number {
  const rank = (n: string): number => (/^[A-Z0-9_]+$/.test(n) ? 0 : /^[A-Z]/.test(n) ? 1 : 2);
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** A source file, split into the parts that a test path and its imports need. */
export interface SourcePath {
  /** The source path from the root. */
  file: string;
  language: 'ts' | 'py';
  /** The package folder: the part before `src/`, for example `modules/cache/ts` or `apps/api`. */
  pkg: string;
  /** The path under `src/` that the test mirrors, without the Python package folders. */
  mirrorParts: string[];
  /** The Python module, for example `launchwright.gpu.services.placement`. Empty for TS. */
  pyModule: string;
  /** The Python package of the source, for example `launchwright.gpu`. Empty for TS. */
  pyPackage: string;
  /** The module folder when the source is in `modules/<m>/`, else null. */
  moduleDir: string | null;
}

/** Splits a source path from the root. Throws `testing.make` for a path outside a `src/` folder. */
export function sourcePath(root: string, file: string): SourcePath {
  if (!existsSync(join(root, file)) || !statSync(join(root, file)).isFile()) throw makeError(`${file} does not exist`, { file });
  const parts = file.split('/');
  const at = parts.indexOf('src');
  // A TS file of a project outside every src/ folder gets its test in tests/<tier>/ at the project root.
  if (at < 0 && existsSync(join(root, 'launchwright.config.ts')) && /\.[cm]?tsx?$/.test(file)) {
    return { file, language: 'ts', pkg: '', mirrorParts: parts, pyModule: '', pyPackage: '', moduleDir: null };
  }
  if (at < 0 || at === parts.length - 1) {
    throw makeError(`${file} is not under a src/ folder; name a source file such as modules/<m>/ts/src/services/<name>.mts`, { file });
  }
  const name = parts[parts.length - 1] as string;
  const language = name.endsWith('.py') ? 'py' : /\.[cm]?tsx?$/.test(name) ? 'ts' : null;
  if (language === null) throw makeError(`${file} is no TS or Python source; name a .mts, .ts, .tsx or .py file`, { file });
  const inner = parts.slice(at + 1);
  const strip = language === 'py' ? (inner[0] === 'launchwright' ? 2 : 1) : 0;
  return {
    file,
    language,
    pkg: parts.slice(0, at).join('/'),
    mirrorParts: inner.slice(strip),
    pyModule: language === 'py' ? inner.join('.').replace(/\.py$/, '') : '',
    pyPackage: language === 'py' ? inner.slice(0, strip).join('.') : '',
    moduleDir: parts[0] === 'modules' && parts[1] ? `modules/${parts[1]}` : null,
  };
}

/** The relative import path of `target` from the folder of `from`, both from the root. */
function relativeImport(from: string, target: string): string {
  const rel = posix.relative(posix.dirname(from), target);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/**
 * The providers that `[contributes] providers` names, with the file that exports each: the
 * `provider.mts` of `ts/src/` or of a default submodule folder, else `ts/src/index.mts`.
 */
function moduleProviders(root: string, moduleDir: string): Array<{ name: string; file: string }> {
  const manifest = readManifest(join(root, moduleDir)) as { contributes?: { providers?: unknown }; submodules?: Record<string, { default?: boolean }> };
  const listed = manifest.contributes?.providers;
  const names = Array.isArray(listed) ? listed.filter((n): n is string => typeof n === 'string') : [];
  const subs = Object.entries(manifest.submodules ?? {}).filter(([, sub]) => sub?.default === true);
  const files = [`${moduleDir}/ts/src/provider.mts`, ...subs.map(([sub]) => `${moduleDir}/ts/src/${sub}/provider.mts`)].filter((f) => existsSync(join(root, f)));
  const texts = files.map((file) => ({ file, text: readSource(join(root, file)) }));
  return names.map((name) => ({ name, file: texts.find((t) => new RegExp(`export\\s+const\\s+${name}\\b`).test(t.text))?.file ?? `${moduleDir}/ts/src/index.mts` }));
}

/** The bindings that a test imports from one relative path. */
interface Bindings {
  names: Set<string>;
  defaultName?: string;
  namespace?: string;
}

/** Import lines of TS: the package imports sorted by module, then the relative imports sorted by path. */
function tsImportLines(packages: string[], relative: Map<string, Bindings>): string[] {
  const rel = [...relative.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, { names, defaultName, namespace }]) => {
      if (namespace !== undefined) return `import * as ${namespace} from '${path}';`;
      const list = [...names].sort();
      const named = list.length > 0 ? `{ ${list.join(', ')} }` : '';
      const head = [defaultName, named].filter(Boolean).join(', ');
      return `import ${head} from '${path}';`;
    });
  const from = (line: string): string => /from\s+'([^']+)'/.exec(line)?.[1] ?? line;
  return [...[...new Set(packages)].sort((a, b) => (from(a) < from(b) ? -1 : 1)), ...rel];
}

/** One Python `from` import, wrapped in parentheses when the line is too long. */
function pyImportLine(module: string, names: string[]): string {
  const list = [...new Set(names)].sort(pyNameOrder);
  const line = `from ${module} import ${list.join(', ')}`;
  if (line.length <= PY_LINE) return line;
  return [`from ${module} import (`, ...list.map((n) => `    ${n},`), ')'].join('\n');
}

/** Wraps a rendered `assert {...} == {...}` line that is longer than ruff allows. */
function wrapPyAsserts(block: string): string {
  return block
    .split('\n')
    .map((line) => {
      const m = /^(\s*)assert (.+) == \{(.+)\}$/.exec(line);
      if (line.length <= PY_LINE || m === null) return line;
      const indent = m[1] as string;
      return `${indent}assert ${m[2] as string} == {\n${indent}    ${m[3] as string}\n${indent}}`;
    })
    .join('\n');
}

/** The driver kind of a source under `drivers/<kind>/`, else the stem. */
function kindOf(mirrorParts: string[], stem: string): string {
  const at = mirrorParts.indexOf('drivers');
  return at >= 0 && mirrorParts[at + 2] !== undefined ? (mirrorParts[at + 1] as string) : stem;
}

/**
 * The test file of `file` (a path from `root`) in `tier`: its mirror path, the imports, a block per
 * export that fails until filled, the test app of a module with providers, and the factories of the
 * package in a comment. It never writes.
 */
export function testFileFor(root: string, file: string, tier: Tier = 'unit'): GeneratedFile {
  const src = sourcePath(root, file);
  const template: LanguageTemplate | null = TEMPLATES[tier][src.language];
  if (template === null) throw makeError(`the ${tier} tier has no ${src.language === 'py' ? 'Python' : 'TS'} template; ${tier} tests are Playwright (TS)`, { file, tier });
  const name = src.mirrorParts[src.mirrorParts.length - 1] as string;
  const stem = src.language === 'py' ? name.replace(/\.py$/, '') : name.replace(/\.[cm]?tsx?$/, '').replace(KIND_SUFFIX, '');
  const dirs = src.mirrorParts.slice(0, -1);
  const kind = kindOf(src.mirrorParts, stem);
  const values: Record<string, string> = {
    mirror: [...dirs, stem].join('/'),
    mirrorDir: dirs.length > 0 ? `${dirs.join('/')}/` : '',
    suffix: /\.tsx$/.test(name) ? '.dom.test.tsx' : '.test.mts',
    stem,
    kind,
    provider: stem,
    providerSnake: snake(stem),
    module: src.pyModule,
  };
  const testPath = posix.join(src.pkg, fill(template.path, values));
  const text = readSource(join(root, file));
  const exports = src.language === 'ts' ? tsExports(text) : pyExports(text);
  const out = src.language === 'ts' ? renderTs(root, src, tier, template, values, testPath, stem, kind, exports) : renderPy(root, src, tier, template, values, stem, kind, exports);
  if (tier !== 'contract') return { path: testPath, text: out.text };
  // Every driver of a kind runs in the one contract file of the kind: a new driver joins it.
  return {
    path: testPath,
    text: out.text,
    existing: (current) => {
      const missing = out.blocks.filter((b) => !current.includes(b));
      if (missing.length === 0) return null;
      // The Python docstring names every driver of the file: `Drivers: A, B.`
      const named = current.replace(/^Drivers: (.+)\.$/m, (line, list: string) => (out.driver === null || list.split(', ').includes(out.driver) ? line : `Drivers: ${list}, ${out.driver}.`));
      return `${addImports(named, out.imports, src.language).trimEnd()}\n${missing.join('\n')}\n`;
    },
  };
}

/** A rendered test file, with its import lines and blocks for a merge into an existing file. */
interface Rendered {
  text: string;
  imports: string[];
  blocks: string[];
  /** The driver class of a contract test, else null. */
  driver: string | null;
}

function renderTs(root: string, src: SourcePath, tier: Tier, template: LanguageTemplate, values: Record<string, string>, testPath: string, stem: string, kind: string, exports: Export[]): Rendered {
  const packages = [...template.imports];
  const relative = new Map<string, Bindings>();
  const use = (target: string, exp: Export): void => {
    const path = relativeImport(testPath, target);
    const entry: Bindings = relative.get(path) ?? { names: new Set<string>() };
    if (exp.isDefault) entry.defaultName = exp.name;
    else entry.names.add(exp.name);
    relative.set(path, entry);
  };
  const heads: string[] = [];
  const blocks: string[] = [];
  let contractDriver: string | null = null;

  if (tier === 'contract') {
    const driver = exports.find((e) => e.isClass) ?? { name: `Fake${pascal(kind)}Driver`, isDefault: false, isClass: true };
    contractDriver = driver.name;
    const suite = `${camel(kind)}Contract`;
    use(src.file, driver);
    use(`${src.pkg}/src/testing/contract.mts`, { name: suite, isDefault: false, isClass: false });
    blocks.push(fill(template.block, { ...values, suite, driver: driver.name }));
  } else if (template.once) {
    blocks.push(fill(template.block, { ...values, source: relativeImport(testPath, src.file) }));
  } else {
    const providers = (tier === 'unit' || tier === 'integration') && src.moduleDir !== null ? moduleProviders(root, src.moduleDir) : [];
    if (providers.length > 0) {
      packages.push(...TEST_APP.imports);
      for (const p of providers) use(p.file, { name: p.name, isDefault: false, isClass: false });
      heads.push(fill(TEST_APP.head, { providers: providers.map((p) => p.name).join(', ') }));
    }
    const subjects = exports.length > 0 ? exports : [{ name: camel(stem), isDefault: false, isClass: false }];
    if (exports.length === 0) relative.set(relativeImport(testPath, src.file), { names: new Set(), namespace: camel(stem) });
    for (const exp of subjects) {
      if (exports.length > 0) use(src.file, exp);
      const arrange = providers.length > 0 ? TEST_APP.arrange : '';
      const actual = providers.length > 0 ? `{ app, ${exp.name} }` : `{ ${exp.name} }`;
      blocks.push(fill(template.block, { ...values, subject: exp.name, snake: snake(exp.name), arrange, actual }));
    }
  }
  const factories = `${src.pkg}/src/testing/factories.mts`;
  if (existsSync(join(root, factories))) {
    const names = tsExports(readSource(join(root, factories))).map((e) => e.name);
    heads.push(`// The factories of this package: ${names.join(', ') || 'none yet'} in ${relativeImport(testPath, factories)}.`);
  }
  if (template.head !== '') heads.push(fill(template.head, { ...values, source: relativeImport(testPath, src.file) }));
  const body = [...heads, ...blocks].join('\n\n');
  const imports = tsImportLines(packages, relative);
  return { text: `${imports.join('\n')}\n\n${body}\n`, imports, blocks, driver: contractDriver };
}

function renderPy(root: string, src: SourcePath, tier: Tier, template: LanguageTemplate, values: Record<string, string>, stem: string, kind: string, exports: Export[]): Rendered {
  const imports = new Map<string, string[]>();
  for (const line of template.imports) {
    const m = /^from\s+([\w.]+)\s+import\s+(.+)$/.exec(line);
    if (m) imports.set(m[1] as string, [...(imports.get(m[1] as string) ?? []), ...(m[2] as string).split(/,\s*/)]);
  }
  const add = (module: string, name: string): void => {
    imports.set(module, [...(imports.get(module) ?? []), name]);
  };
  const blocks: string[] = [];
  const heads: string[] = [];
  const pkgDir = src.pkg;
  const header: Record<string, string> = { ...values };
  let contractDriver: string | null = null;

  if (tier === 'contract') {
    const driver = exports.find((e) => e.isClass)?.name ?? `Fake${pascal(kind)}Driver`;
    contractDriver = driver;
    const suite = `${upper(kind)}_CONTRACT`;
    add(src.pyModule, driver);
    add(`${src.pyPackage}.testing.contract`, suite);
    Object.assign(header, { driver, suite });
    blocks.push(fill(template.block, { ...values, suite, driver, snake: snake(stem) }));
  } else if (template.once) {
    blocks.push(fill(template.block, { ...values, source: src.file.slice(pkgDir.length + 1) }));
  } else {
    const subjects = exports.length > 0 ? exports.map((e) => e.name) : [stem];
    if (exports.length > 0) for (const n of subjects) add(src.pyModule, n);
    else add(src.pyModule.split('.').slice(0, -1).join('.'), stem);
    const used = new Set<string>();
    for (const subject of subjects) {
      let fn = snake(subject);
      for (let i = 2; used.has(fn); i++) fn = `${snake(subject)}_${i}`;
      used.add(fn);
      blocks.push(wrapPyAsserts(fill(template.block, { ...values, subject, snake: fn })));
    }
  }
  const factories = `${pkgDir}/src/${src.pyPackage.replace(/\./g, '/')}/testing/factories.py`;
  if (existsSync(join(root, factories))) {
    const names = pyExports(readSource(join(root, factories))).map((e) => e.name);
    heads.push(`# The factories of this package: ${names.join(', ') || 'none yet'} in ${src.pyPackage}.testing.factories.`);
  }
  if (template.head !== '') heads.push(fill(template.head, { ...values, source: src.file.slice(pkgDir.length + 1) }));
  const lines = [...imports.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([module, names]) => pyImportLine(module, names));
  // Ruff's isort keeps two empty lines after the imports before a def or a class, else one.
  const head = heads.length > 0 ? `${heads.join('\n\n')}\n\n\n` : /^(def|async def|class|@)/.test(blocks[0] ?? '') ? '\n' : '';
  return { text: `${fill(template.header, header)}\n\n${lines.join('\n')}\n\n${head}${blocks.join('\n\n\n')}\n`, imports: lines, blocks, driver: contractDriver };
}
