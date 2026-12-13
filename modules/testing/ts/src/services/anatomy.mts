// The test anatomy checks of `lw module check` and `lw check`.
// They read files as text and run no module code.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKindSync } from '@launchwrighthq/kernel/fs';
import { parse } from 'smol-toml';
import { workspacePackages } from '../vitest/services/projects.mts';
import { gitFiles } from './git-files.mts';
import { outsideFolders } from './plan.mts';
import { pythonMembers } from './repo.mts';
import { TIERS } from './tiers.mts';

/** One finding of a test anatomy check. `file` is relative to the checked root, with `/` separators. */
export interface Finding {
  file: string;
  rule: string;
  message: string;
  level: 'error' | 'warning';
}

const SKIP = new Set(['node_modules', '__pycache__', 'dist', '.venv', 'vendor', '.lw', '.git', '.pytest_cache']);
/** Outside git, no `.gitignore` names a virtualenv folder, so the project walk skips `venv` too. */
const SKIP_OUTSIDE_GIT = new Set([...SKIP, 'venv']);
const TS_TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;
const PLAYWRIGHT_SPEC = /\.spec\.m?ts$/;
const PLAYWRIGHT_IMPORT = /\bfrom\s+['"]@playwright\/test['"]|\brequire\(\s*['"]@playwright\/test['"]\s*\)/;
const TS_TIER_TEST = /(?<!\.dom)\.test\.mts$|\.dom\.test\.tsx$/;
const E2E_TEST = /\.e2e\.mts$/;
const PY_TEST = /^test_.*\.py$|_test\.py$/;
const CODE = /\.([cm]?[jt]sx?|py)$/;
/** Files that may sit directly in a `tests/` folder. */
const TESTS_ROOT_FILES = new Set(['conftest.py', '__init__.py', 'vitest.plugins.mts', 'tsconfig.json', '.gitkeep']);
const TIER_EXTRA_FILES = new Set(['conftest.py', '__init__.py', '.gitkeep']);
const isTier = (name: string | undefined): boolean => (TIERS as readonly string[]).includes(name ?? '');

/**
 * Python distributions that open sockets in C, so the network guard of the pytest plugin cannot
 * see them. `psycopg` is absent: the plugin wraps `psycopg.connect` itself.
 */
export const C_NETWORK_CLIENTS = ['confluent-kafka', 'grpcio', 'librabbitmq', 'mysqlclient', 'psycopg2', 'psycopg2-binary', 'pycurl', 'pylibmc', 'pymssql', 'python-ldap'];

/** True for the name of a test file: `*.test.*`, `*.spec.*`, `*.e2e.mts`, `test_*.py`, `*_test.py`. */
export function isTestFile(name: string): boolean {
  return TS_TEST.test(name) || E2E_TEST.test(name) || PY_TEST.test(name);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

interface Entry {
  name: string;
  dir: boolean;
}

const byName = (a: Entry, b: Entry): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function entries(dir: string, skip: Set<string>): Entry[] {
  if (pathKindSync(dir) !== 'dir') return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => !skip.has(e.name) && !(e.isDirectory() && e.name.startsWith('.')))
    .map((e) => ({ name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && pathKindSync(join(dir, e.name)) === 'dir') }))
    .sort(byName);
}

/** Every file under `root/rel`, as paths from `root` with `/` separators, sorted. */
function walk(root: string, rel: string, skip: Set<string> = SKIP): string[] {
  const out: string[] = [];
  for (const e of entries(join(root, rel), skip)) {
    const path = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.dir) out.push(...walk(root, path, skip));
    else out.push(path);
  }
  return out;
}

/** The file list of a check: every file under the checked root, as paths from it with `/` separators. */
type Files = readonly string[];

/** The files of `files` under the folder `rel`. */
function below(files: Files, rel: string): string[] {
  return files.filter((f) => f.startsWith(`${rel}/`));
}

/** The files and folders directly in the folder `rel` (`''` is the root), sorted by name. */
function children(files: Files, rel: string): Entry[] {
  const prefix = rel === '' ? '' : `${rel}/`;
  const found = new Map<string, boolean>();
  for (const file of files) {
    if (!file.startsWith(prefix)) continue;
    const rest = file.slice(prefix.length);
    const cut = rest.indexOf('/');
    const name = cut === -1 ? rest : rest.slice(0, cut);
    found.set(name, found.get(name) === true || cut !== -1);
  }
  return [...found].map(([name, dir]) => ({ name, dir })).sort(byName);
}

/** True for a path that the fixed skip set leaves out: a skipped name, or a dot folder on the way. */
function skipped(path: string): boolean {
  const parts = path.split('/');
  return parts.some((p, i) => SKIP.has(p) || (i < parts.length - 1 && p.startsWith('.')));
}

/**
 * The files of a project: in a git checkout, the files that git lists, less the
 * fixed skip set. Outside git, the folder walk, which also skips `venv`.
 */
function projectFiles(root: string): string[] {
  return gitFiles(root)?.filter((f) => !skipped(f)) ?? walk(root, '', SKIP_OUTSIDE_GIT);
}

/** The e2e name of a Playwright file: `checkout.spec.ts` that imports `@playwright/test` gives `checkout.e2e.mts`. */
function playwrightName(root: string, file: string): string | null {
  const name = baseName(file);
  if (!PLAYWRIGHT_SPEC.test(name) || !PLAYWRIGHT_IMPORT.test(readText(join(root, file)))) return null;
  return name.replace(PLAYWRIGHT_SPEC, '.e2e.mts');
}

/** The name that a test file has in `tests/e2e/`, or null when it is no e2e test. */
function e2eName(root: string, file: string): string | null {
  const name = baseName(file);
  return E2E_TEST.test(name) ? name : playwrightName(root, file);
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (cause) {
    throw new LaunchwrightError('testing.anatomy', `Cannot read ${path}.`, { cause, context: { path } });
  }
}

function error(file: string, rule: string, message: string): Finding {
  return { file, rule, message, level: 'error' };
}

/** One `tests/` folder of a package and the source folders that its test paths mirror. */
interface TestsBase {
  /** The tests folder from the root, for example `ts/tests` or `apps/api/tests`. */
  base: string;
  /** TS source folder, for example `ts/src` or `apps/api/src`. */
  ts: string;
  /** Python source folder whose sub-paths a test mirrors, for example `py/src/launchwright/gpu`. Null when there is none. */
  py: string | null;
}

/** The TS test name of a path: `services/keys.mts` gives `services/keys.test.mts`; a `.dom.test.*` or `.tsx` gives `.dom.test.tsx`. */
function tsTestName(path: string): string {
  if (/\.dom\.test\.tsx$/.test(path) || TS_TIER_TEST.test(path) || E2E_TEST.test(path)) return path;
  const dom = /\.dom\.(test|spec)\.[cm]?[jt]sx?$/.test(path) || /\.tsx$/.test(path);
  const stem = path.replace(/(\.dom)?\.(test|spec)\.[cm]?[jt]sx?$/, '').replace(/\.[cm]?[jt]sx?$/, '');
  return dom ? `${stem}.dom.test.tsx` : `${stem}.test.mts`;
}

/** The checked root and its file list. */
interface Scan {
  root: string;
  files: Files;
}

/** The unique source file under `srcDir` whose name without extension is `stem`, as a path from `srcDir`. */
function findSource(s: Scan, srcDir: string, stem: string, ext: RegExp): string | null {
  const hits = below(s.files, srcDir).filter((f) => {
    const name = baseName(f);
    return ext.test(name) && name.replace(ext, '') === stem;
  });
  return hits.length === 1 ? (hits[0] as string).slice(srcDir.length + 1) : null;
}

/**
 * The place of the test file `file` outside a tier folder of `t`. `rest` is its path under `t.base`
 * (a folder path keeps its folders), or only its name for a file found elsewhere: the source with
 * the same stem then gives the mirror folder.
 */
function expectedPath(s: Scan, t: TestsBase, rest: string, file: string): string {
  const parts = rest.split('/');
  const name = parts[parts.length - 1] as string;
  const e2e = e2eName(s.root, file);
  if (e2e !== null) return `${t.base}/e2e/${e2e}`;
  if (name.endsWith('.py')) {
    if (parts.length === 1 && t.py !== null) {
      const stem = name.replace(/^test_/, '').replace(/_test\.py$/, '').replace(/\.py$/, '');
      const hit = findSource(s, t.py, stem, /\.py$/);
      if (hit !== null) return `${t.base}/unit/${dirname(hit) === '.' ? '' : `${dirname(hit)}/`}test_${stem}.py`;
    }
    return `${t.base}/unit/${rest}`;
  }
  if (parts.length === 1) {
    const stem = name.replace(/(\.dom)?\.(test|spec)\.[cm]?[jt]sx?$/, '');
    const hit = findSource(s, t.ts, stem, /\.[cm]?[jt]sx?$/);
    if (hit !== null) return `${t.base}/unit/${tsTestName(/\.dom\./.test(name) ? hit.replace(/\.[cm]?[jt]sx?$/, '.tsx') : hit)}`;
  }
  return `${t.base}/unit/${tsTestName(rest)}`;
}

/**
 * The non-test files of one `tests/` folder: helpers outside `support/`,
 * helper folders, and files in a tier folder. `scanTestFiles` reports the test files outside tiers.
 */
function checkTestsFolder(s: Scan, base: string, findings: Finding[]): void {
  for (const top of children(s.files, base)) {
    const path = `${base}/${top.name}`;
    if (!top.dir) {
      if (TESTS_ROOT_FILES.has(top.name) || isTestFile(top.name)) continue;
      findings.push(error(path, 'tests.helper', `a tests/ folder holds tier folders and support/ only; move this helper to ${base}/support/${top.name} (spec 2.4 rule 5)`));
      continue;
    }
    if (top.name === 'support') continue;
    const files = below(s.files, path);
    if (isTier(top.name)) {
      for (const file of files) checkTierFile(s, file, base, top.name, findings);
      continue;
    }
    if (files.some((f) => !isTestFile(baseName(f)))) {
      const fix = top.name === 'fixtures' ? 'data files go in fixtures/ beside ts/ and py/ (spec 2.4 rule 6)' : 'support/ is the only helper folder name (spec 2.4 rule 5)';
      findings.push(error(path, 'tests.helper-folder', `folder ${top.name}/ is no tier folder; ${fix}`));
    }
  }
}

/** One file in a tier folder: a test file with the suffix of the tier, or a conftest. */
function checkTierFile(s: Scan, file: string, base: string, tier: string, findings: Finding[]): void {
  const name = baseName(file);
  if (TIER_EXTRA_FILES.has(name)) return;
  if (name.endsWith('.py')) {
    if (!PY_TEST.test(name)) findings.push(error(file, 'tests.helper', `a tier folder holds test files only; move this helper to ${base}/support/${name} (spec 2.4 rule 5)`));
    else if (!name.startsWith('test_')) {
      const renamed = `${file.slice(0, file.length - name.length)}test_${name.replace(/_test\.py$/, '.py')}`;
      findings.push(error(file, 'tests.suffix', `a Python test file is named test_<module>.py; rename it to ${renamed} (spec 2.6)`));
    }
    return;
  }
  if (E2E_TEST.test(name)) {
    if (tier !== 'e2e') findings.push(error(file, 'tests.misplaced', `e2e tests live in tests/e2e/; move it to ${base}/e2e/${name} (spec 2.6)`));
    return;
  }
  if (TS_TIER_TEST.test(name)) return;
  const playwright = playwrightName(s.root, file);
  if (playwright !== null) {
    findings.push(error(file, 'tests.suffix', `a Playwright test is a user flow named <flow>.e2e.mts in tests/e2e/; move it to ${base}/e2e/${playwright} (spec 2.6)`));
  } else if (TS_TEST.test(name)) {
    findings.push(error(file, 'tests.suffix', `a TS test file ends in .test.mts, or .dom.test.tsx for jsdom; rename it to ${tsTestName(file)} (spec 2.6)`));
  } else if (CODE.test(name)) {
    findings.push(error(file, 'tests.helper', `a tier folder holds test files only; move this helper to ${base}/support/${name} (spec 2.4 rule 5)`));
  } else {
    findings.push(error(file, 'tests.data', `a tier folder holds test files only; move this data file to fixtures/ beside ts/ and py/ (spec 2.4 rule 6)`));
  }
}

/**
 * Every test file of the tree outside a tier folder gets one finding with its expected path:
 * `tests.beside-source` under a `src/` folder, else `tests.misplaced`. A file under a `fixtures/`
 * folder is data. A test file under `support/` is `tests.misplaced`: lw test plans tier folders
 * only, so it never runs. `skip` leaves out paths that the caller reports itself (the old `tests/`
 * at a module root).
 */
function scanTestFiles(s: Scan, bases: TestsBase[], fallback: (file: string) => TestsBase | null, findings: Finding[], skip: (file: string) => boolean): void {
  for (const file of s.files) {
    const name = baseName(file);
    if (!isTestFile(name) || skip(file) || file.split('/').includes('fixtures')) continue;
    const own = bases.find((t) => file.startsWith(`${t.base}/`));
    if (own) {
      const rest = file.slice(own.base.length + 1);
      const [first, ...deeper] = rest.split('/');
      if (deeper.length > 0 && isTier(first)) continue;
      const where = deeper.length > 0 && first === 'support' ? 'in support/, which lw test never runs' : 'outside a tier folder';
      findings.push(error(file, 'tests.misplaced', `this test file is ${where}; move it to ${expectedPath(s, own, first === 'support' ? name : rest, file)} (spec 2.4, 2.6)`));
      continue;
    }
    const inPy = (t: TestsBase): boolean => t.py !== null && file.startsWith(`${t.py}/`);
    const src = bases.find((t) => inPy(t) || file.startsWith(`${t.ts}/`));
    if (src) {
      const srcDir = inPy(src) ? (src.py as string) : src.ts;
      let rest = file.slice(srcDir.length + 1);
      if (!name.endsWith('.py')) rest = tsTestName(rest);
      const e2e = e2eName(s.root, file);
      const target = e2e !== null ? `${src.base}/e2e/${e2e}` : `${src.base}/unit/${rest}`;
      findings.push(error(file, 'tests.beside-source', `tests sit in tests/, never beside the source; move it to ${target} (spec 2.5)`));
      continue;
    }
    const t = fallback(file);
    const where = t === null ? `the tests/<tier>/ folder of the app it tests (spec 2.5)` : `${expectedPath(s, t, name, file)} (spec 2.4, 2.5)`;
    findings.push(error(file, 'tests.misplaced', `this test file is outside a tests/<tier>/ folder; move it to ${where}`));
  }
}

/** `fixtures/` holds data. A `conftest.py` there is pytest code that a run loads. */
function checkFixtures(s: Scan, dir: string, findings: Finding[]): void {
  for (const file of below(s.files, dir).filter((f) => baseName(f) === 'conftest.py')) {
    findings.push(error(file, 'tests.fixtures-code', `fixtures/ holds data only; move the pytest fixtures to the conftest.py of the tests/ folder (spec 2.4 rule 6)`));
  }
}

function readToml(path: string): Record<string, unknown> {
  try {
    return parse(readText(path)) as Record<string, unknown>;
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('testing.anatomy', `${path} is not valid TOML.`, { cause, context: { path } });
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** The distribution name of a requirement: `psycopg2-binary>=2.9` gives `psycopg2-binary`. */
function distName(requirement: string): string {
  return (/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(requirement)?.[1] ?? '').toLowerCase().replace(/[._]/g, '-');
}

/** A Python dependency on a C network client needs a wrapper that the module lists. */
function checkNetworkClients(dir: string, manifest: Record<string, unknown>, pkg: string, findings: Finding[]): void {
  const file = join(dir, 'py', 'pyproject.toml');
  if (!existsSync(file)) return;
  const project = (readToml(file).project ?? {}) as { dependencies?: unknown; 'optional-dependencies'?: Record<string, unknown> };
  const deps = [...strings(project.dependencies), ...Object.values(project['optional-dependencies'] ?? {}).flatMap(strings)].map(distName);
  const testing = (manifest.testing ?? {}) as { wrappers?: Record<string, unknown> };
  const wrappers = testing.wrappers ?? {};
  for (const client of C_NETWORK_CLIENTS.filter((c) => deps.includes(c))) {
    const wrapper = wrappers[client];
    if (typeof wrapper === 'string' && existsSync(join(dir, wrapper))) continue;
    const message =
      typeof wrapper === 'string'
        ? `module.toml [testing] wrappers names ${wrapper} for ${client}, and that file does not exist (spec 2.9.1)`
        : `${client} is a C network client that the network guard cannot see; write a wrapper and list it in module.toml [testing] wrappers = { "${client}" = "py/src/launchwright/${pkg}/testing/network.py" } (spec 2.9.1)`;
    findings.push(error('py/pyproject.toml', 'tests.network-client', message));
  }
}

function sorted(findings: Finding[]): Finding[] {
  return findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
}

function manifestOf(dir: string): Record<string, unknown> {
  const file = join(dir, 'module.toml');
  return existsSync(file) ? readToml(file) : {};
}

function moduleName(dir: string, manifest: Record<string, unknown>): string {
  return typeof manifest.name === 'string' ? manifest.name : dir.slice(dir.lastIndexOf(sep) + 1);
}

/** The old `tests/` at a module root is one error. */
const ROOT_TESTS = 'tests/ at the module root is the old layout; TS tests go in ts/tests/<tier>/, Python tests in py/tests/<tier>/, data in fixtures/ (spec 2.4)';

function checkModuleTests(dir: string): Finding[] {
  const findings: Finding[] = [];
  const manifest = manifestOf(dir);
  const pkg = moduleName(dir, manifest).replaceAll('-', '_');
  const pySrc = `py/src/launchwright/${pkg}`;
  const ts: TestsBase = { base: 'ts/tests', ts: 'ts/src', py: null };
  const py: TestsBase = { base: 'py/tests', ts: 'py/src', py: pathKindSync(join(dir, pySrc)) === 'dir' ? pySrc : null };
  if (pathKindSync(join(dir, 'tests')) === 'dir') findings.push(error('tests', 'tests.root', ROOT_TESTS));
  const scan: Scan = { root: dir, files: walk(dir, '') };
  for (const t of [ts, py]) checkTestsFolder(scan, t.base, findings);
  scanTestFiles(scan, [ts, py], (file) => (file.endsWith('.py') ? py : ts), findings, (file) => file.startsWith('tests/'));
  checkFixtures(scan, 'fixtures', findings);
  checkNetworkClients(dir, manifest, pkg, findings);
  findings.push(...compareContractNames(dir));
  return sorted(findings);
}

/**
 * The package folders of a project: `apps/*`, `packages/*`, the npm or pnpm
 * workspace packages and the uv workspace members. The deepest folder comes first, so the nearest
 * package of a file is the first that holds it.
 */
function projectPackages(s: Scan): string[] {
  const top = ['apps', 'packages'].flatMap((dir) =>
    children(s.files, dir)
      .filter((e) => e.dir)
      .map((e) => `${dir}/${e.name}`),
  );
  const workspace = [...workspacePackages(s.root).map((p) => p.dir), ...pythonMembers(s.root)].map((dir) => relative(s.root, dir).split(sep).join('/'));
  const all = new Set([...top, ...workspace].filter((p) => p !== '' && !p.startsWith('..') && !skipped(`${p}/`)));
  return [...all].sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1));
}

function checkProjectTests(root: string, ignore: readonly string[]): Finding[] {
  const findings: Finding[] = [];
  const kept = outsideFolders(ignore);
  const scan: Scan = { root, files: projectFiles(root).filter(kept) };
  const bases: TestsBase[] = projectPackages(scan).filter(kept).map((pkg) => {
    const pyPackage = children(scan.files, `${pkg}/src`).find((e) => e.dir && below(scan.files, `${pkg}/src/${e.name}`).some((f) => f.endsWith('.py')));
    return { base: `${pkg}/tests`, ts: `${pkg}/src`, py: pyPackage ? `${pkg}/src/${pyPackage.name}` : null };
  });
  for (const t of bases) checkTestsFolder(scan, t.base, findings);
  // The tests of the whole project, such as a round trip across modules, sit in tests/<tier>/ at the root.
  checkTestsFolder(scan, 'tests', findings);
  const inRootTier = (file: string): boolean => {
    const [top, first, ...deeper] = file.split('/');
    return top === 'tests' && deeper.length > 0 && isTier(first);
  };
  // A test file outside every package: the package whose source has the same stem, if only one has it.
  const fallback = (file: string): TestsBase | null => {
    const inside = bases.find((t) => file.startsWith(`${dirname(t.base)}/`));
    if (inside) return inside;
    const stem = baseName(file).replace(/^test_/, '').replace(/(\.dom)?\.(test|spec|e2e)\.[cm]?[jt]sx?$|(_test)?\.py$/, '');
    const hits = bases.filter((t) => findSource(scan, t.ts, stem, /\.([cm]?[jt]sx?|py)$/) !== null);
    return hits.length === 1 ? (hits[0] as TestsBase) : null;
  };
  scanTestFiles(scan, bases, fallback, findings, inRootTier);
  checkFixtures(scan, 'fixtures', findings);
  return sorted(findings);
}

export interface AnatomyOptions {
  /** Project scope: folders and files from the root that the check leaves out (config `check.ignore`). Default none. */
  ignore?: readonly string[];
}

/**
 * Checks the test anatomy. `module`: `root` is a module folder. `project`:
 * `root` is a project root, and the package list of `projectPackages` gives its packages.
 */
export function checkTestAnatomy(root: string, scope: 'module' | 'project', opts: AnatomyOptions = {}): Finding[] {
  return scope === 'module' ? checkModuleTests(root) : checkProjectTests(root, opts.ignore ?? []);
}

export { outsideFolders };

interface CasesInfo {
  file: string;
  names: string[];
  /** The cases without both `input` and `expect`: each language suite has code for them. */
  behaviour: string[];
}

/** A contract suite as `lw module check` reads it from the source text. */
export interface Suite {
  language: 'TS' | 'Python';
  file: string;
  kind: string;
  /** The case names that the suite text spells as plain strings. */
  names: string[];
  /** True when the suite builds names at run time: a template, an f-string, a variable, a spread or a `.map`. */
  computed: boolean;
}

interface Language {
  /** The suite call up to the first character of its third argument (group 3). */
  suite: RegExp;
  /** A case, one element of the cases list, with a name in plain quotes: group 1 is the quote, group 2 the text. */
  name: RegExp;
  /** A case name that the static text cannot read (a template, an f-string, a variable), on a case of the list. */
  computedName: RegExp;
  /** Cases from code, on the top level of the list only: a spread or a comprehension. */
  computedList: RegExp;
  /** A spread of a call, or a call as the whole list: group 1 names a function of the same file. Null: no helper is read. */
  helperCall: RegExp | null;
  /** The quotes of a string literal, longest first, and the start of a line comment. */
  quotes: string[];
  comment: string;
  /** True when a `/` can start a regular expression literal (TS). */
  regex: boolean;
}

const TS: Language = {
  suite: /\bdefineContract\s*(?:<[^()]*?>)?\s*\(\s*(['"`])([^'"`]+)\1\s*,\s*[^,]+,\s*(\S)/g,
  name: /^\{\s*name\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/,
  computedName: /^\{\s*name\s*:\s*(?:`[^`]*\$\{|[A-Za-z_$(])/,
  computedList: /\.\.\./,
  helperCall: /^(?:\.\.\.)?\s*([A-Za-z_$][\w$]*)\s*(?:<[^()]*?>)?\s*\(/,
  quotes: ['`', "'", '"'],
  comment: '//',
  regex: true,
};

const PY: Language = {
  suite: /\bdefine_contract\s*\(\s*(?:kind\s*=\s*)?(['"])([^'"]+)\1\s*,\s*[^,]+,\s*(\S)/g,
  name: /^ContractCase\s*(?:\[[^\]]*\])?\s*\(\s*(?:name\s*=\s*)?(['"])((?:\\.|(?!\1)[^\\])*)\1/,
  // After `ContractCase(`: a `name=` and then an f-string or a variable, or no `name=` and an f-string or a variable.
  computedName: /^ContractCase\s*(?:\[[^\]]*\])?\s*\(\s*(?:name\s*=\s*(?:[fF]['"]|[A-Za-z_])|(?!name\s*=)(?:[fF]['"]|[A-Za-z_]))/,
  computedList: /\*\s*[A-Za-z_[(]|\bfor\b/,
  helperCall: null,
  quotes: ['"""', "'''", '"', "'"],
  comment: '#',
  regex: false,
};

/** The cases list of a suite: its closing index, its top-level text and the start of each element. */
interface CasesList {
  close: number;
  /** The code at depth 1 (directly in the list); strings, comments and nested code are spaces. */
  top: string;
  /** The index in the text where each list element starts. */
  elements: number[];
}

const PAIRS: Record<string, string> = { '[': ']', '(': ')', '{': '}' };

/**
 * Reads the list that opens at `open` up to its matching `]`. Strings, comments and (TS) regular
 * expression literals do not count. Returns null when the list does not close.
 */
function casesList(text: string, open: number, lang: Language): CasesList | null {
  const stack: string[] = [];
  let top = '';
  const elements: number[] = [];
  let expectElement = false;
  let prev = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i] as string;
    const atTop = stack.length === 1;
    const skipTo = (end: number): void => {
      if (atTop) top += ' '.repeat(Math.max(0, end - i + 1));
      i = end;
    };
    const startElement = (): void => {
      if (atTop && expectElement) {
        elements.push(i);
        expectElement = false;
      }
    };
    if (text.startsWith(lang.comment, i) || (lang.regex && text.startsWith('/*', i))) {
      const end = text.startsWith('/*', i) ? text.indexOf('*/', i) + 1 : text.indexOf('\n', i);
      if (end <= 0) return null;
      skipTo(end);
      continue;
    }
    const quote = lang.quotes.find((q) => text.startsWith(q, i));
    if (lang.regex && ch === '/' && /[(,=:[!&|?{};]/.test(prev)) {
      let j = i + 1;
      for (let inClass = false; j < text.length && (inClass || text[j] !== '/'); j += text[j] === '\\' ? 2 : 1) {
        if (text[j] === '[') inClass = true;
        else if (text[j] === ']') inClass = false;
      }
      startElement();
      skipTo(j);
      prev = '/';
      continue;
    }
    if (quote !== undefined) {
      startElement();
      let j = i + quote.length;
      while (j < text.length && !text.startsWith(quote, j)) j += text[j] === '\\' ? 2 : 1;
      skipTo(j + quote.length - 1);
      prev = quote;
      continue;
    }
    if (atTop) top += ch;
    if (!/\s/.test(ch)) {
      if (ch !== ']' && ch !== ',') startElement();
      prev = ch;
    }
    if (ch in PAIRS) {
      stack.push(PAIRS[ch] as string);
      if (stack.length === 1) expectElement = true;
    } else if (ch === stack[stack.length - 1]) {
      stack.pop();
      // `top` holds the list body and its closing `]`.
      if (stack.length === 0) return { close: i, top: top.slice(0, -1), elements };
    } else if (ch === ',' && stack.length === 1) {
      expectElement = true;
    }
  }
  return null;
}

/**
 * The cases list that a TS helper of the same file returns: `function stateCases(...) { return [...] }`.
 * Null when `code` is no call of such a helper, or for Python.
 */
function helperList(text: string, code: string, lang: Language): CasesList | null {
  const name = lang.helperCall?.exec(code)?.[1];
  if (name === undefined) return null;
  const at = new RegExp(`\\bfunction\\s+${name.replace(/\$/g, '\\$')}\\b[^{]*\\{`).exec(text);
  const ret = at === null ? null : /\breturn\s*\[/.exec(text.slice(at.index));
  return at === null || ret === null ? null : casesList(text, at.index + ret.index + ret[0].length - 1, lang);
}

/**
 * The plain names of a cases list, and whether some name is built at run time. A spread of a TS
 * helper of the same file adds the names of the list that the helper returns. Any other spread, a
 * comprehension or a name from a template, an f-string or a variable makes the names computed.
 */
function namesOf(text: string, list: CasesList, lang: Language, depth = 0): { names: string[]; computed: boolean } {
  const names: string[] = [];
  let computed = lang.helperCall === null && lang.computedList.test(list.top);
  for (const element of list.elements.map((at) => text.slice(at, list.close))) {
    if (element.startsWith('...')) {
      const inner = depth < 2 ? helperList(text, element, lang) : null;
      const read = inner === null ? null : namesOf(text, inner, lang, depth + 1);
      if (read === null) computed = true;
      else {
        names.push(...read.names);
        computed ||= read.computed;
      }
      continue;
    }
    const m = lang.name.exec(element);
    if (m !== null) names.push((m[2] as string).replace(/\\(.)/g, '$1'));
    if (lang.computedName.test(element)) computed = true;
  }
  return { names, computed };
}

/**
 * The suites of one source file. Only the cases list of a call (its third argument, up to the
 * matching `]`) counts. A TS third argument that calls a helper of the same file counts as the
 * list that the helper returns. A case function of another suite, or an object spread inside a
 * case, does not count. A third argument that is no list literal and no helper is computed.
 */
function suitesOf(text: string, file: string, language: Suite['language'], lang: Language): Suite[] {
  const calls = [...text.matchAll(lang.suite)];
  return calls.map((call) => {
    const open = call.index + call[0].length - 1;
    const list = call[3] === '[' ? casesList(text, open, lang) : helperList(text, text.slice(open), lang);
    const kind = call[2] as string;
    if (list === null) return { language, file, kind, names: [], computed: true };
    return { language, file, kind, ...namesOf(text, list, lang) };
  });
}

/** The TS suites in `ts/src/testing/` and the Python suites in `testing/` of the Python package of a module. */
export function contractSuites(moduleDir: string): Suite[] {
  const module = moduleName(moduleDir, manifestOf(moduleDir));
  const suites: Suite[] = [];
  for (const file of walk(moduleDir, 'ts/src/testing').filter((f) => /\.[cm]?tsx?$/.test(f))) {
    suites.push(...suitesOf(readText(join(moduleDir, file)), file, 'TS', TS));
  }
  for (const file of walk(moduleDir, `py/src/launchwright/${module.replaceAll('-', '_')}/testing`).filter((f) => f.endsWith('.py'))) {
    suites.push(...suitesOf(readText(join(moduleDir, file)), file, 'Python', PY));
  }
  return suites;
}

/** The cases file name of a kind: the part after the module name (`mail.transport` gives `transport`). */
function shortKind(kind: string, module: string): string {
  return kind.startsWith(`${module}.`) ? kind.slice(module.length + 1) : kind;
}

/**
 * Each language suite of a driver kind names exactly the behaviour cases of
 * `fixtures/contract/<kind>.cases.json`. A case with `input` and `expect` runs as data and needs no
 * code. A suite whose kind has no cases file fails. A suite with a name that the text cannot read
 * fails with `contract.computed`, because the check cannot find a missing name in it.
 */
export function compareContractNames(moduleDir: string): Finding[] {
  const findings: Finding[] = [];
  const manifest = manifestOf(moduleDir);
  const module = moduleName(moduleDir, manifest);
  const cases = new Map<string, CasesInfo>();
  for (const file of walk(moduleDir, 'fixtures/contract').filter((f) => f.endsWith('.cases.json'))) {
    let parsed: { kind?: unknown; cases?: unknown };
    try {
      parsed = JSON.parse(readText(join(moduleDir, file))) as typeof parsed;
    } catch (cause) {
      if (cause instanceof LaunchwrightError) throw cause;
      findings.push(error(file, 'contract.cases-invalid', `${file} is not valid JSON; it holds { kind, specVersion, cases: [{ name }] } (spec 2.12)`));
      continue;
    }
    if (typeof parsed.kind !== 'string' || !Array.isArray(parsed.cases)) {
      findings.push(error(file, 'contract.cases-invalid', `${file} needs a kind and a cases list (spec 2.12)`));
      continue;
    }
    const expected = `fixtures/contract/${shortKind(parsed.kind, module)}.cases.json`;
    if (file !== expected) findings.push(error(file, 'contract.cases-name', `the cases file of kind ${parsed.kind} is ${expected} (spec 2.12)`));
    const list = parsed.cases.filter((c): c is { name: string; input?: unknown; expect?: unknown } => typeof (c as { name?: unknown })?.name === 'string');
    cases.set(parsed.kind, {
      file: expected,
      names: list.map((c) => c.name),
      behaviour: list.filter((c) => c.input === undefined || c.expect === undefined).map((c) => c.name),
    });
  }

  const suites = contractSuites(moduleDir);

  for (const suite of suites) {
    const info = cases.get(suite.kind);
    if (info === undefined) {
      const file = `fixtures/contract/${shortKind(suite.kind, module)}.cases.json`;
      // lw make:contract names a kind as <module>.<kind>, or the module itself; an older kind name gets the file only.
      const fix = suite.kind === module || suite.kind.startsWith(`${module}.`) ? `run lw make:contract ${suite.kind} or write ${file}` : `write ${file} with "kind": "${suite.kind}"`;
      const message = `the ${suite.language} suite ${suite.kind} has no cases file; ${fix} (spec 2.12)`;
      findings.push(error(suite.file, 'contract.cases-file', message));
      continue;
    }
    const literal = suite.names.filter((n) => !n.includes('${'));
    if (suite.computed) {
      findings.push(
        error(suite.file, 'contract.computed', `the ${suite.language} suite ${suite.kind} builds case names at run time, so lw module check cannot find a missing name; spell each name of ${info.file} as a plain string in the suite or in a helper of the same file that returns a list (spec 2.12)`),
      );
    } else {
      for (const name of info.behaviour.filter((n) => !literal.includes(n))) {
        findings.push(error(suite.file, 'contract.missing', `the ${suite.language} suite ${suite.kind} misses the case "${name}" of ${info.file} (spec 2.12)`));
      }
    }
    for (const name of literal.filter((n) => !info.names.includes(n))) {
      findings.push(error(suite.file, 'contract.extra', `the ${suite.language} suite ${suite.kind} has the case "${name}", which ${info.file} does not list (spec 2.12)`));
    }
  }
  return sorted(findings);
}
