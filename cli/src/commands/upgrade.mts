// `lw upgrade [--to vX.Y.Z]`: bumps every `@launchwrighthq/*` range and runs the codemods of each
// version after the current one, up to the target, in version order. Then it
// runs the data backfills of the installed modules once per database.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { messageOf } from '@launchwrighthq/kernel';
import { compareVersions as compareSemver } from '@launchwrighthq/kernel/text';
import { cliVersion } from '../version.mts';
import { catalogueRoot, loadCatalogue } from '../catalogue.mts';
import { isDir } from '../files.mts';
import { installedModules, type InstalledModule } from '../installed.mts';
import { importFile, loadProject } from '../loader.mts';
import { buildApp } from './modules.mts';
import { PROJECT_MARKER, findProjectRoot, notFoundMessage } from '../project.mts';
import { CliError, type CommandSpec } from '../registry.mts';
import { installPackages, readPackageJson, writePackageJson } from '../scaffold.mts';
import { writeDefaultApps } from '../services/add-app.mts';
import { kindContractLines, projectKindSources, syncKindContracts } from '../services/kind-contracts.mts';
import type { Io, ProjectCommandContext } from './new.mts';

type Version = [number, number, number];

/** Parses `1.2.3`, `v1.2.3` or a range such as `^1.2.3`; null for anything else. */
export function parseVersion(text: string): Version | null {
  const m = /^[\^~>=v]*(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

const show = (v: Version): string => v.join('.');

/** The semver order of two parsed versions. */
export function compareParsedVersions(a: Version, b: Version): number {
  return compareSemver(show(a), show(b));
}

/** What a codemod gets. It edits files under `root` and reports what it did with `out`. */
export interface CodemodContext {
  root: string;
  from: string;
  to: string;
  out: (line: string) => void;
}

/**
 * The codemod files of every version folder `v` with `from < v <= to`, in version order, and in
 * file name order inside a version.
 */
export async function codemodsBetween(dir: string, from: Version, to: Version): Promise<Array<{ version: string; file: string }>> {
  if (!(await isDir(dir))) return [];
  const versions = (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, version: parseVersion(e.name) }))
    .filter((v): v is { name: string; version: Version } => v.version !== null)
    .filter((v) => compareParsedVersions(v.version, from) > 0 && compareParsedVersions(v.version, to) <= 0)
    .sort((a, b) => compareParsedVersions(a.version, b.version));
  const out: Array<{ version: string; file: string }> = [];
  for (const v of versions) {
    for (const file of (await readdir(join(dir, v.name))).filter((f) => f.endsWith('.mjs')).sort()) {
      out.push({ version: show(v.version), file: join(dir, v.name, file) });
    }
  }
  return out;
}

/** Runs each codemod in order. A codemod is the default export of an `.mjs` file. */
export async function runCodemods(files: Array<{ version: string; file: string }>, ctx: CodemodContext): Promise<void> {
  for (const { version, file } of files) {
    const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
    if (typeof mod.default !== 'function') throw new CliError(`codemod ${file} has no default export function`, { exitCode: 1 });
    ctx.out(`codemod  ${version}/${file.split('/').at(-1)}`);
    try {
      await (mod.default as (c: CodemodContext) => unknown)(ctx);
    } catch (cause) {
      throw new CliError(`codemod ${version}/${file.split('/').at(-1)} failed: ${messageOf(cause)}`, { cause, exitCode: 1 });
    }
  }
}

/** What a module backfill (`upgrades/<version>.mts`, default export) gets. */
export interface BackfillContext {
  /** The database, inside the transaction that also records the backfill. */
  db: unknown;
  /** The booted app of the module and the modules it requires. */
  app: unknown;
  module: string;
  version: string;
  out: (line: string) => void;
}

export interface Backfill {
  module: string;
  version: string;
  file: string;
}

/**
 * The backfills `<package>/upgrades/<version>.mts` of the installed modules with
 * `from < version <= to`, in version order, then in `package.json` order.
 */
export async function backfillsBetween(installed: InstalledModule[], from: Version, to: Version): Promise<Backfill[]> {
  const out: Array<Backfill & { at: Version; index: number }> = [];
  for (const [index, m] of installed.entries()) {
    if (m.packageDir === null) continue;
    const dir = join(m.packageDir, 'upgrades');
    if (!(await isDir(dir))) continue;
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.mts')).sort()) {
      const at = parseVersion(name.slice(0, -'.mts'.length));
      if (at === null || compareParsedVersions(at, from) <= 0 || compareParsedVersions(at, to) > 0) continue;
      out.push({ module: m.name, version: show(at), file: join(dir, name), at, index });
    }
  }
  return out.sort((a, b) => compareParsedVersions(a.at, b.at) || a.index - b.index).map(({ module, version, file }) => ({ module, version, file }));
}

/**
 * Runs each backfill once per database: it boots the app of the module (with `db`), and the
 * `runBackfill` of `@launchwrighthq/db` records `<module>@<version>` in the same transaction.
 * A backfill that ran before is skipped. Returns the number that ran.
 */
export async function runBackfills(root: string, list: Backfill[], out: (line: string) => void): Promise<number> {
  if (list.length === 0) return 0;
  const project = await loadProject(root);
  const installed = await installedModules(root);
  let ran = 0;
  for (const b of list) {
    const mod = installed.find((m) => m.name === b.module) as InstalledModule;
    const fn = (await importFile(b.file)).default;
    if (typeof fn !== 'function') throw new CliError(`backfill ${b.file} has no default export function`, { exitCode: 1 });
    const { app, namespaces } = await buildApp(project, installed, mod, 'boot', { modules: ['db'] });
    try {
      const dbNs = namespaces.get('db') ?? {};
      const db = app.get(dbNs.DB);
      const record = dbNs.runBackfill as (db: unknown, name: string, fn: (tx: unknown) => Promise<void>) => Promise<boolean>;
      let done: boolean;
      try {
        done = await record(db, `${b.module}@${b.version}`, async (tx) => {
          await (fn as (c: BackfillContext) => Promise<void>)({ db: tx, app, module: b.module, version: b.version, out });
        });
      } catch (cause) {
        throw new CliError(`backfill ${b.module} ${b.version} failed: ${messageOf(cause)}`, { cause, exitCode: 1 });
      }
      out(done ? `backfill ${b.module} ${b.version}` : `backfill ${b.module} ${b.version} ran before; skipped`);
      if (done) ran += 1;
    } finally {
      await app.shutdown();
    }
  }
  return ran;
}

export function upgradeCommand(ctx: ProjectCommandContext): CommandSpec {
  return {
    name: 'upgrade',
    summary: 'Bump every @launchwrighthq/* package and run the codemods and module backfills of each version up to the target',
    options: [
      { flags: '--to <version>', summary: `the target version (default: this CLI, ${cliVersion()})` },
      { flags: '--no-install', summary: 'do not run the package install' },
      { flags: '--no-backfill', summary: 'do not run the module backfills; run them later with --backfills-from' },
      { flags: '--backfills-from <version>', summary: 'bump nothing; run the backfills after <version> up to the installed version that this database has not run' },
    ],
    async run(_args, opts) {
      const io: Io = ctx.io ?? { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
      const root = findProjectRoot(ctx.cwd);
      if (root === null) {
        io.err(notFoundMessage(PROJECT_MARKER, ctx.cwd));
        return 2;
      }
      // A config from before section apps keeps its behavior with the default apps.
      await writeDefaultApps(root, io.out);
      const target = parseVersion(typeof opts.to === 'string' ? opts.to : cliVersion());
      if (target === null) throw new CliError(`--to takes a version such as v1.2.3, not ${String(opts.to)}`);
      const manifest = await readPackageJson(root);
      const ranges = { ...manifest.dependencies, ...manifest.devDependencies };
      const names = Object.keys(ranges).filter((n) => n.startsWith('@launchwrighthq/'));
      if (names.length === 0) throw new CliError('package.json has no @launchwrighthq/* package');
      const current = names
        .map((n) => parseVersion(ranges[n] as string))
        .filter((v): v is Version => v !== null)
        .sort(compareParsedVersions)[0];
      if (current === undefined) {
        io.out('the @launchwrighthq/* packages use the workspace protocol; nothing to bump');
        return 0;
      }
      if (typeof opts.backfillsFrom === 'string') {
        const from = parseVersion(opts.backfillsFrom);
        if (from === null) throw new CliError(`--backfills-from takes a version such as v1.2.3, not ${opts.backfillsFrom}`);
        const ran = await runBackfills(root, await backfillsBetween(await installedModules(root), from, current), io.out);
        io.out(`${ran} backfills ran`);
        return 0;
      }
      if (compareParsedVersions(target, current) < 0) throw new CliError(`the project is at ${show(current)}; lw upgrade does not go back to ${show(target)}`);
      if (compareParsedVersions(target, current) === 0) {
        io.out(`the @launchwrighthq/* packages are at ${show(current)} already`);
        return 0;
      }

      for (const field of ['dependencies', 'devDependencies'] as const) {
        const deps = manifest[field];
        if (!deps) continue;
        for (const name of Object.keys(deps)) {
          if (name.startsWith('@launchwrighthq/') && parseVersion(deps[name] as string) !== null) deps[name] = `^${show(target)}`;
        }
      }
      await writePackageJson(root, manifest);
      io.out(`bumped ${names.length} packages from ${show(current)} to ^${show(target)}`);

      const catalogue = await loadCatalogue(await catalogueRoot(ctx.frameworkRoot));
      const files = await codemodsBetween(catalogue.codemodsDir, current, target);
      await runCodemods(files, { root, from: show(current), to: show(target), out: io.out });
      io.out(`${files.length} codemods ran`);
      if (opts.install !== false) {
        const code = installPackages(root, io.err);
        if (code !== 0) return code;
      }
      // The job kind contracts come from the installed packages, so they sync after the install.
      for (const line of kindContractLines(await syncKindContracts(root, await projectKindSources(root, catalogue)))) io.out(line);
      if (opts.backfill === false) {
        io.out(`backfills skipped; run lw upgrade --backfills-from ${show(current)} later`);
        return 0;
      }
      // The backfills come from the installed packages, so they run after the install.
      const ran = await runBackfills(root, await backfillsBetween(await installedModules(root), current, target), io.out);
      io.out(`${ran} backfills ran`);
      return 0;
    },
  };
}
