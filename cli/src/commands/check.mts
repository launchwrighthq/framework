// `lw check`: the project anatomy, the shape of each suffixed file and
// the version check of the release module. Every finding names the file. It reads files as text
// and runs no project code, so it works before the package install. Only config key
// db.python.tables loads @launchwrighthq/db of the project and runs its tables.py renderer.
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { checkVersion } from '@launchwrighthq/release';
import { checkTestAnatomy, isTestFile, outsideFolders } from '@launchwrighthq/testing/anatomy';
import { configApps } from '../config-apps.mts';
import { moduleKeyLiteral } from '../config-literal.mts';
import { isFile, walkFiles } from '../files.mts';
import { checkProjectApps } from '../services/app-check.mts';
import { checkIgnore } from '../services/check-ignore.mts';
import { checkImageLayers } from '../services/image-check.mts';
import { checkQueueLanes } from '../services/lane-check.mts';
import { checkModuleRequires } from '../services/requires-check.mts';
import { checkDomains } from '../services/domains/index.mts';
import { checkDbTables } from '../services/tables-check.mts';
import { checkTenantTables } from '../services/tenant-check.mts';
import { linkModeCheck } from '../services/link-mode.mts';
import { allowanceLine, checkSsrRules, type SsrAllowance } from '../services/ssr-check.mts';
import { PROJECT_MARKER, findProjectRoot, notFoundMessage } from '../project.mts';
import type { CliContext, CommandSpec } from '../registry.mts';
import { anatomyFinding, findingLine } from './module-check.mts';

export interface ProjectFinding {
  /** The path relative to the project root, with `/` separators. */
  file: string;
  rule: string;
  message: string;
  /** A warning prints and keeps exit code 0. */
  level?: 'warning';
}

interface Kind {
  suffix: string;
  label: string;
  /** The folder where files of this kind belong. */
  folder: string;
  /** Other folders that also hold this kind (console pages). */
  alsoIn?: string[];
  /** Nested folders are allowed under `folder` (page paths). */
  nested?: boolean;
  shape: RegExp;
  shapeText: string;
}

/** The folders of the app files that `lw check` reads: the source of the node app and the page folders of the web apps. */
export interface Layout {
  api: string;
  /** The `src/pages` folder of each web app, in config order. */
  pages: string[];
  /** The `src/pages` folder by web app name. */
  pagesByApp: Record<string, string>;
  /** The folder of each node and web app, relative to the project root. `lw check` walks each one. */
  roots: string[];
}

export const DEFAULT_LAYOUT: Layout = {
  api: 'apps/api/src',
  pages: ['apps/client/src/pages', 'apps/console/src/pages'],
  pagesByApp: { client: 'apps/client/src/pages', console: 'apps/console/src/pages' },
  roots: ['apps/api', 'apps/client', 'apps/console'],
};

/** The folder of an app relative to the project root, with `/` separators: `./services/api/` gives `services/api`. */
export function appDir(name: string, path: unknown): string {
  return typeof path === 'string' ? posix.normalize(path.replaceAll('\\', '/')).replace(/(.)\/+$/, '$1') : `apps/${name}`;
}

/** The layout of the config text: the first node app and every web app of section `apps`. */
export function layoutOf(configText: string): Layout {
  const apps = Object.entries(configApps(configText)).map(([name, a]) => ({ name, runtime: a.runtime, path: appDir(name, a.path) }));
  const api = apps.find((a) => a.runtime === 'node')?.path;
  const web = apps.filter((a) => a.runtime === 'web').map((a) => [a.name, `${a.path}/src/pages`] as const);
  const roots = apps.filter((a) => a.runtime === 'node' || a.runtime === 'web').map((a) => a.path);
  return { api: api === undefined ? DEFAULT_LAYOUT.api : `${api}/src`, pages: web.map(([, p]) => p), pagesByApp: Object.fromEntries(web), roots };
}

/**
 * The folders that `lw check` walks: `apps/`, `packages/` and each app folder outside them. A
 * folder outside the project root is left out: `lw check` reports only project files.
 */
export function walkRoots(layout: Layout): string[] {
  const out = ['apps', 'packages'];
  for (const dir of layout.roots) {
    if (dir === '.' || dir === '..' || dir.startsWith('../') || posix.isAbsolute(dir)) continue;
    if (!out.some((r) => dir === r || dir.startsWith(`${r}/`))) out.push(dir);
  }
  return out;
}

/** The suffixed kinds of the project anatomy for `layout`. */
export function kindsOf(layout: Layout): Kind[] {
  const API = layout.api;
  const [pages, ...otherPages] = layout.pages.length > 0 ? layout.pages : DEFAULT_LAYOUT.pages;
  return [
  { suffix: '.job.mts', label: 'job', folder: `${API}/jobs`, shape: /export\s+default\s+job\s*\(/, shapeText: 'a default job() export' },
  { suffix: '.command.mts', label: 'command', folder: `${API}/commands`, shape: /export\s+default\b/, shapeText: 'a default export (a command spec)' },
  { suffix: '.feature.mts', label: 'Telegram feature', folder: `${API}/telegram`, shape: /export\s+default\b/, shapeText: 'a default export' },
  { suffix: '.card.tsx', label: 'renderer card', folder: `${API}/cards`, shape: /export\s+default\b/, shapeText: 'a default export (the card component)' },
  { suffix: '.provider.mts', label: 'provider', folder: `${API}/providers`, shape: /export\s+default\b/, shapeText: 'a default export (the provider)' },
  {
    suffix: '.page.tsx',
    label: 'page',
    folder: pages as string,
    alsoIn: otherPages,
    nested: true,
    shape: /export\s+default\b/,
    shapeText: 'a default export (the page component)',
  },
  ];
}

/** The suffixed kinds of the default layout. */
export const KINDS: Kind[] = kindsOf(DEFAULT_LAYOUT);

/** The plain files and folders allowed in `apps/api/src` besides the kind folders. */
const API_FILES = ['routes.mts', 'permissions.mts', 'main.mts'];
/** The entry file of one more process of the node app, such as `bot.main.mts`. */
const PROCESS_ENTRY = /^[a-z0-9-]+\.main\.mts$/;
const API_FOLDERS: Record<string, string> = {
  modules: 'domain modules, one folder with domain.toml per business area',
  http: 'endpoints, one file per resource',
  middleware: 'route middleware',
  domain: 'services and repositories, one folder per area',
  derived: 'files that a module build writes, such as the og and email images of lw brand build',
};

function kindOf(kinds: Kind[], file: string): Kind | undefined {
  return kinds.find((k) => file.endsWith(k.suffix));
}

function inFolder(file: string, folder: string, nested: boolean): boolean {
  if (!file.startsWith(`${folder}/`)) return false;
  return nested || !file.slice(folder.length + 1).includes('/');
}

function checkKindFile(file: string, kind: Kind, text: string, findings: ProjectFinding[]): void {
  const folders = [kind.folder, ...(kind.alsoIn ?? [])];
  if (!folders.some((f) => inFolder(file, f, kind.nested === true))) {
    const where = folders.map((f) => `${f}/`).join(' or ');
    findings.push({ file, rule: 'anatomy.misplaced', message: `a ${kind.label} file belongs in ${where}; lw finds no ${kind.label} here` });
    return;
  }
  if (!kind.shape.test(text)) findings.push({ file, rule: 'anatomy.shape', message: `a ${kind.suffix} file needs ${kind.shapeText}` });
}

/** The path directly in `folder` for a file `parts` below it: `v1/users.mts` gives `<folder>/v1-users.mts`. */
function flatPath(folder: string, parts: string[]): string {
  return `${folder}/${parts.join('-')}`;
}

/** A file under the source folder of the node app that has no kind suffix. */
function checkApiFile(file: string, API: string, kinds: Kind[], findings: ProjectFinding[]): void {
  const rel = file.slice(API.length + 1);
  const [top, ...rest] = rel.split('/');
  if (rest.length === 0) {
    if (!API_FILES.includes(rel) && !PROCESS_ENTRY.test(rel)) {
      findings.push({ file, rule: 'anatomy.file', message: `${API}/ holds only ${API_FILES.join(', ')}, <name>.main.mts; put services in ${API}/domain/<area>/, endpoints in ${API}/http/` });
    }
    return;
  }
  if (top === 'modules') {
    const name = rest.length > 1 ? rest[0] : '<name>';
    findings.push({ file, rule: 'anatomy.module', message: `${API}/modules/ holds domain modules, each with domain.toml; run lw make:domain ${name} or add ${API}/modules/${name}/domain.toml` });
    return;
  }
  const owner = kinds.find((k) => k.folder === `${API}/${top}`);
  if (owner) {
    findings.push({ file, rule: 'anatomy.suffix', message: `${owner.folder}/ holds only <name>${owner.suffix} files; rename it or move it to ${API}/domain/<area>/` });
    return;
  }
  if (top === 'domain' && rest.length < 2) {
    findings.push({ file, rule: 'anatomy.file', message: `${API}/domain/ holds area folders; move it to ${API}/domain/<area>/` });
    return;
  }
  if ((top === 'http' || top === 'middleware') && rest.length > 1) {
    findings.push({ file, rule: 'anatomy.nested', message: `${API}/${top}/ holds files only, no folders; move it to ${flatPath(`${API}/${top}`, rest)}` });
    return;
  }
  if (top !== undefined && !(top in API_FOLDERS)) {
    const allowed = [...Object.keys(API_FOLDERS), ...kinds.filter((k) => k.folder.startsWith(API)).map((k) => k.folder.slice(API.length + 1))].sort();
    findings.push({ file, rule: 'anatomy.folder', message: `folder ${API}/${top}/ is not in the anatomy; use ${allowed.map((f) => `${API}/${f}/`).join(', ')}` });
  }
}

/** The files allowed at the root of a domain module, besides `<name>.world.mts`. */
export const MODULE_FILES = ['domain.toml', 'index.mts', '__init__.py', 'routes.mts', 'permissions.mts'];
/** The kind folders of a domain module. `http` holds endpoints; the others hold their suffixed kind. */
export const MODULE_KIND_FOLDERS = ['http', 'jobs', 'commands', 'telegram', 'cards', 'providers'];
/** The folders allowed at the root of a domain module: the kind folders and `services/`, which is free. */
export const MODULE_FOLDERS = [...MODULE_KIND_FOLDERS, 'services'];

/** The folder of each domain module: the folder of each `modules/<name>/domain.toml` in `files`, longest first. */
function moduleDirsOf(files: string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const match = /^(.*\/modules\/[^/]+)\/domain\.toml$/.exec(file);
    if (match) out.push(match[1] as string);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** The last folder name of a kind folder: `jobs` of `apps/api/src/jobs`. */
function folderName(kind: Kind): string {
  return kind.folder.slice(kind.folder.lastIndexOf('/') + 1);
}

/** A suffixed file inside module `dir`: it belongs directly in the kind folder of the module. */
function checkModuleKindFile(file: string, dir: string, kind: Kind, text: string, findings: ProjectFinding[]): void {
  const name = folderName(kind);
  if (kind.nested === true || !MODULE_KIND_FOLDERS.includes(name)) {
    const where = [kind.folder, ...(kind.alsoIn ?? [])].map((f) => `${f}/`).join(' or ');
    findings.push({ file, rule: 'anatomy.misplaced', message: `a ${kind.label} file belongs in ${where}; a domain module holds none` });
    return;
  }
  if (!inFolder(file, `${dir}/${name}`, false)) {
    findings.push({ file, rule: 'anatomy.misplaced', message: `a ${kind.label} file of a module belongs in ${dir}/${name}/; lw finds no ${kind.label} here` });
    return;
  }
  if (!kind.shape.test(text)) findings.push({ file, rule: 'anatomy.shape', message: `a ${kind.suffix} file needs ${kind.shapeText}` });
}

const TS_FILE = /\.(mts|ts|tsx)$/;

/** A file inside module `dir` that has no kind suffix. */
function checkModuleFile(file: string, dir: string, kinds: Kind[], findings: ProjectFinding[]): void {
  const rel = file.slice(dir.length + 1);
  const [top, ...rest] = rel.split('/');
  if (rel.split('/').includes('__pycache__')) return;
  if (rest.length === 0) {
    if (MODULE_FILES.includes(rel) || rel.endsWith(WORLD_SUFFIX)) return;
    if (rel === 'provider.mts') {
      const name = dir.slice(dir.lastIndexOf('/') + 1);
      findings.push({ file, rule: 'anatomy.module', message: `the loader finds a module provider only in ${dir}/providers/; move it to ${dir}/providers/${name}.provider.mts` });
      return;
    }
    findings.push({ file, rule: 'anatomy.module', message: `${dir}/ holds only ${MODULE_FILES.join(', ')} and <name>${WORLD_SUFFIX}; move it to ${dir}/services/` });
    return;
  }
  if (top === undefined || !MODULE_FOLDERS.includes(top)) {
    const allowed = MODULE_FOLDERS.map((f) => `${dir}/${f}/`).join(', ');
    findings.push({ file, rule: 'anatomy.module', message: `folder ${dir}/${top}/ is not in the anatomy of a domain module; use ${allowed}` });
    return;
  }
  if (top === 'http' && rest.length > 1) {
    findings.push({ file, rule: 'anatomy.nested', message: `${dir}/http/ holds files only, no folders; move it to ${flatPath(`${dir}/http`, rest)}` });
    return;
  }
  const owner = kinds.find((k) => k.nested !== true && folderName(k) === top);
  if (owner !== undefined && TS_FILE.test(rel)) {
    findings.push({ file, rule: 'anatomy.suffix', message: `${dir}/${top}/ holds only <name>${owner.suffix} files; rename it or move it to ${dir}/services/` });
  }
}

/** A file under a pages folder that is not a page. */
function checkPagesFile(file: string, pages: string, components: string, findings: ProjectFinding[]): void {
  findings.push({ file, rule: 'anatomy.suffix', message: `${pages}/ holds only <path>.page.tsx files; move other code to ${components}/` });
}

/** The QA world of a feature: `<name>.world.mts` beside its `<name>.feature.mts`. */
const WORLD_SUFFIX = '.world.mts';

function checkWorldFile(file: string, present: Set<string>, findings: ProjectFinding[]): void {
  const feature = `${file.slice(0, -WORLD_SUFFIX.length)}.feature.mts`;
  if (!present.has(feature)) {
    findings.push({ file, rule: 'anatomy.world', message: `a world file sits beside its feature file; add ${feature} or move the world file next to its feature` });
  }
}

const DB = 'packages/db/src';

function checkDbFile(file: string, findings: ProjectFinding[]): void {
  const rel = file.slice(DB.length + 1);
  const parts = rel.split('/');
  if (parts.length === 1 && rel === 'index.mts') return;
  if (parts.length === 2 && (parts[0] === 'schema' || parts[0] === 'extend') && rel.endsWith('.mts')) return;
  findings.push({
    file,
    rule: 'anatomy.db',
    message: `${DB}/ holds product tables in ${DB}/schema/<area>.mts and framework table columns in ${DB}/extend/<module>.mts`,
  });
}

/** Checks the project at `root` against the project anatomy. */
export async function checkProject(root: string): Promise<ProjectFinding[]> {
  return (await projectFindings(root)).findings;
}

/** The findings of `checkProject`, and the SSR and image findings that an `lw-allow` comment turns off. */
export async function projectFindings(root: string): Promise<{ findings: ProjectFinding[]; allowances: SsrAllowance[] }> {
  const configFile = join(root, PROJECT_MARKER);
  const configText = (await isFile(configFile)) ? await readFile(configFile, 'utf8') : null;
  const layout = configText === null ? DEFAULT_LAYOUT : layoutOf(configText);
  const { ignore, findings: ignoreFindings } = configText === null ? { ignore: [], findings: [] } : checkIgnore(configText);
  const kept = outsideFolders(ignore);
  const kinds = kindsOf(layout);
  const API = layout.api;
  const findings: ProjectFinding[] =
    configText === null
      ? []
      : [...ignoreFindings, ...(await checkProjectApps(root)), ...(await checkModuleRequires(root)), ...(await checkQueueLanes(root)), ...(await checkDbTables(root))];
  const walked: string[] = [];
  for (const dir of walkRoots(layout)) walked.push(...(await walkFiles(join(root, dir))).map((f) => `${dir}/${f}`));
  const files = walked.filter(kept);
  const present = new Set(files);
  const modules = moduleDirsOf(files);
  for (const file of files) {
    // A test file gets its one finding from the test anatomy check below.
    if (file.endsWith('/.gitkeep') || isTestFile(file.slice(file.lastIndexOf('/') + 1))) continue;
    const moduleDir = modules.find((m) => file.startsWith(`${m}/`));
    // A world file at the root of a module holds the QA world of the whole module.
    const moduleWorld = moduleDir !== undefined && !file.slice(moduleDir.length + 1).includes('/');
    if (file.endsWith(WORLD_SUFFIX) && !moduleWorld) {
      checkWorldFile(file, present, findings);
      continue;
    }
    const kind = kindOf(kinds, file);
    if (moduleDir !== undefined) {
      if (kind) checkModuleKindFile(file, moduleDir, kind, await readFile(join(root, file), 'utf8'), findings);
      else checkModuleFile(file, moduleDir, kinds, findings);
      continue;
    }
    if (kind) {
      checkKindFile(file, kind, await readFile(join(root, file), 'utf8'), findings);
      continue;
    }
    const pages = layout.pages.find((p) => file.startsWith(`${p}/`));
    if (file.startsWith(`${API}/`)) checkApiFile(file, API, kinds, findings);
    else if (pages !== undefined) checkPagesFile(file, pages, `${pages.slice(0, -'/pages'.length)}/components`, findings);
    else if (file.startsWith(`${DB}/`)) checkDbFile(file, findings);
  }
  if (configText !== null) findings.push(...(await checkTenantTables(root, configText, files)));
  // The test anatomy: tests in <app>/tests/<tier>/, never beside the source.
  findings.push(...checkTestAnatomy(root, 'project', { ignore }).map(anatomyFinding));
  const ssr = await checkSsrRules(root);
  findings.push(...ssr.findings.filter((f) => kept(f.file)));
  const images = await checkImageLayers(root);
  findings.push(...images.findings.filter((f) => kept(f.file)));
  const allowances = [...ssr.allowances, ...images.allowances].filter((a) => kept(a.file));
  return { findings: findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.rule < b.rule ? -1 : 1)), allowances };
}

/**
 * The version check: `VERSION`, its copies, the top changelog section and
 * the tag. Each finding names the error code as its rule.
 */
export function checkProjectVersion(root: string): { version: string | null; copies: number; findings: ProjectFinding[] } {
  const report = checkVersion(root);
  return { version: report.version, copies: report.copies.length, findings: report.findings.map((f) => ({ file: f.file, rule: f.code, message: f.message })) };
}

/**
 * The release branch of link mode: key
 * `release.base` of the `release` module config, the only branch key of its strict schema.
 * Default `main`, the default of `release.base`.
 */
export async function releaseBranch(root: string): Promise<string> {
  const file = join(root, PROJECT_MARKER);
  const base = (await isFile(file)) ? moduleKeyLiteral(await readFile(file, 'utf8'), 'release', 'base') : undefined;
  return typeof base === 'string' ? base : 'main';
}

/**
 * Prints the findings of `root` and returns the exit code: 0 when no finding is an error, 1
 * otherwise. The domain rules run after the anatomy rules. `baseline` writes `domains-baseline.json`.
 * `skippedCommands` names the `cli.commands` entries that `lw` left out for a taken first word.
 */
export async function reportProject(
  root: string,
  out: (line: string) => void,
  opts: { branch?: string | null; baseline?: boolean; skippedCommands?: readonly string[] } = {},
): Promise<number> {
  const { findings: anatomy, allowances } = await projectFindings(root);
  const domains = await checkDomains(root, { writeBaseline: opts.baseline === true });
  const findings: ProjectFinding[] = [
    ...anatomy,
    ...(opts.skippedCommands ?? []).map(takenCommand),
    ...domains.findings.map((f) => ({ file: f.file, rule: f.rule, message: f.message, ...(f.level === undefined ? {} : { level: f.level }) })),
  ];
  const version = checkProjectVersion(root);
  const link = await linkModeCheck(root, { releaseBranch: await releaseBranch(root), ...(opts.branch === undefined ? {} : { branch: opts.branch }) });
  for (const f of [...findings, ...version.findings, ...link.findings]) out(findingLine('', f));
  for (const a of allowances) out(allowanceLine(a));
  const errors = findings.filter((f) => f.level !== 'warning').length + version.findings.length + link.findings.length;
  if (findings.length === 0) out('project anatomy: no findings');
  else if (findings.every((f) => f.level === 'warning')) out(`project anatomy: no errors, ${findings.length} warnings`);
  if (domains.accepted > 0) out(`domains: ${domains.accepted} accepted ${domains.accepted === 1 ? 'finding' : 'findings'} in domains-baseline.json`);
  if (version.findings.length === 0) out(`version ${version.version}: ${version.copies} ${version.copies === 1 ? 'copy agrees' : 'copies agree'}`);
  out(link.summary);
  return errors === 0 ? 0 : 1;
}

/** The finding for the `cli.commands` entry `name`, whose first word another command takes. */
function takenCommand(name: string): ProjectFinding {
  return { file: PROJECT_MARKER, rule: 'cli.commands', message: `lw ${name} never runs: lw ${name.split(' ')[0]} is another command; give the entry another first word` };
}

/** `skippedCommands` fills while `lw` collects its commands, before a command runs. */
export function checkCommand(ctx: CliContext, skippedCommands: readonly string[] = []): CommandSpec {
  return {
    name: 'check',
    summary: 'Check that each project file sits in its folder with its suffix and shape, the domain module rules, and that every version copy equals VERSION',
    options: [{ flags: '--baseline', summary: 'write domains-baseline.json with every domain finding, so lw check accepts them' }],
    async run(_args, opts) {
      const root = findProjectRoot(ctx.cwd);
      if (root === null) {
        process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
        return 2;
      }
      return reportProject(root, (line) => process.stdout.write(`${line}\n`), { baseline: opts.baseline === true, skippedCommands });
    },
  };
}
