import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { checkTestAnatomy, type Finding as AnatomyFinding, isTestFile } from '@launchwrighthq/testing/anatomy';
import { checkDevTable } from '../dev-table.mts';
import { checkDriverSuites } from '../driver-suites.mts';
import { checkImports, checkManifestMatch } from '../manifest-match.mts';
import { FRAMEWORK_MARKER, findFrameworkRoot, notFoundMessage } from '../project.mts';
import { CliError, listModules, readModuleManifest, type CliContext, type CommandSpec, type ModuleManifest } from '../registry.mts';
import { checkRoles } from '../services/roles.mts';

export interface Finding {
  /** The path relative to the module folder, with `/` separators. */
  file: string;
  rule: string;
  message: string;
  /** A warning prints and keeps exit code 0, for example a test layout that `tests-baseline.json` lists. */
  level?: 'warning';
}

/** A finding of the test anatomy check in the shape of `lw module check` and `lw check`. */
export function anatomyFinding(f: AnatomyFinding): Finding {
  return { file: f.file, rule: f.rule, message: f.message, ...(f.level === 'warning' ? { level: 'warning' as const } : {}) };
}

/** One printed line: `<path> <rule> <message>`, with `warning:` before the message of a warning. */
export function findingLine(prefix: string, f: Finding): string {
  return `${prefix}${f.file} ${f.rule} ${f.level === 'warning' ? 'warning: ' : ''}${f.message}`;
}

/** Folders allowed directly under `ts/src/`, besides the submodule names. */
export const SRC_FOLDERS = ['http', 'services', 'jobs', 'drivers', 'console', 'commands', 'testing', 'schema'];
/** Files allowed directly under `ts/src/` and under a submodule folder. */
export const SRC_FILES = ['index', 'provider', 'config', 'tokens', 'schema', 'permissions', 'events', 'routes'].map(
  (name) => `${name}.mts`,
);
const TS_REQUIRED = ['ts/package.json', 'ts/src/index.mts', 'ts/src/provider.mts', 'ts/src/config.mts'];
const PY_REQUIRED = ['__init__.py', 'provider.py', 'settings.py'];
/** Folders allowed directly under `py/src/launchwright/<m>/`, besides the submodule names. */
export const PY_FOLDERS = ['services', 'jobs', 'drivers', 'commands', 'testing'];
/** Python files allowed directly in the package and in a submodule folder. The kernel keeps its base types there too. */
export const PY_FILES = ['__init__.py', 'provider.py', 'settings.py', 'tables.py'];

async function entries(dir: string): Promise<Array<{ name: string; dir: boolean }>> {
  const list = await readdir(dir, { withFileTypes: true });
  const out: Array<{ name: string; dir: boolean }> = [];
  for (const entry of list) {
    if (entry.name.startsWith('.')) continue;
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && (await pathKind(join(dir, entry.name))) === 'dir');
    out.push({ name: entry.name, dir: isDir });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

async function requireFiles(root: string, paths: string[], rule: string, findings: Finding[]): Promise<void> {
  for (const path of paths) {
    if ((await pathKind(join(root, path))) !== 'file') {
      findings.push({ file: path, rule, message: `required file ${path} is missing` });
    }
  }
}

async function checkDrivers(root: string, rel: string, findings: Finding[]): Promise<void> {
  for (const entry of await entries(join(root, rel))) {
    const path = `${rel}/${entry.name}`;
    if (!entry.dir) {
      findings.push({ file: path, rule: 'layout.file', message: `drivers/ holds only <kind>/ folders, not file ${entry.name}` });
      continue;
    }
    if ((await pathKind(join(root, path, 'contract.mts'))) !== 'file') {
      findings.push({
        file: `${path}/contract.mts`,
        rule: 'driver.contract',
        message: `driver kind ${entry.name} has no contract.mts`,
      });
    }
    if ((await pathKind(join(root, path, 'fake.mts'))) !== 'file') {
      findings.push({ file: `${path}/fake.mts`, rule: 'driver.fake', message: `driver kind ${entry.name} has no fake.mts` });
    }
  }
}

/**
 * Checks one source folder. `submodules` lists the allowed submodule folders of `ts/src`;
 * it is null for a submodule folder, which has the same shape one level deep and no submodules.
 */
async function checkSrc(root: string, rel: string, submodules: string[] | null, findings: Finding[]): Promise<void> {
  for (const entry of await entries(join(root, rel))) {
    const path = `${rel}/${entry.name}`;
    if (entry.dir) {
      if (entry.name === 'drivers') {
        await checkDrivers(root, path, findings);
      } else if (submodules?.includes(entry.name)) {
        await checkSrc(root, path, null, findings);
      } else if (!SRC_FOLDERS.includes(entry.name)) {
        const hint = submodules === null ? '' : ' or a [submodules] name in module.toml';
        findings.push({
          file: path,
          rule: 'layout.folder',
          message: `folder ${entry.name} is not allowed here; use ${SRC_FOLDERS.join(', ')}${hint}`,
        });
      }
    } else if (!SRC_FILES.includes(entry.name) && !isTestFile(entry.name)) {
      // A test file here gets its finding from the test anatomy check, with its place in ts/tests/.
      findings.push({
        file: path,
        rule: 'layout.file',
        message: `file ${entry.name} is not allowed here; use ${SRC_FILES.join(', ')} or a folder`,
      });
    }
  }
}

/**
 * Checks the Python package `rel`: each folder is an allowed name or a submodule, each
 * `drivers/<kind>/` holds `contract.py` and `fake.py`, and each `.py` file is a `PY_FILES` name.
 * A submodule folder has the same shape one level deep. `kernel` is true for the kernel package,
 * whose `.py` files are not checked.
 */
async function checkPySrc(root: string, rel: string, submodules: string[] | null, kernel: boolean, findings: Finding[]): Promise<void> {
  for (const entry of await entries(join(root, rel))) {
    const path = `${rel}/${entry.name}`;
    if (!entry.dir) {
      if (!kernel && entry.name.endsWith('.py') && !PY_FILES.includes(entry.name)) {
        findings.push({ file: path, rule: 'layout.file', message: `file ${entry.name} is not allowed here; use ${PY_FILES.join(', ')} or a folder` });
      }
      continue;
    }
    if (entry.name === '__pycache__') continue;
    if (entry.name === 'drivers') {
      for (const k of (await entries(join(root, path))).filter((e) => e.dir && e.name !== '__pycache__')) {
        for (const [file, rule] of [['contract.py', 'driver.contract'], ['fake.py', 'driver.fake']] as const) {
          if ((await pathKind(join(root, path, k.name, file))) !== 'file') findings.push({ file: `${path}/${k.name}/${file}`, rule, message: `driver kind ${k.name} has no ${file}` });
        }
      }
    } else if (submodules?.includes(entry.name)) {
      await checkPySrc(root, path, null, kernel, findings);
    } else if (!PY_FOLDERS.includes(entry.name)) {
      const hint = submodules === null ? '' : ' or a [submodules] name in module.toml';
      findings.push({ file: path, rule: 'layout.folder', message: `folder ${entry.name} is not allowed here; use ${PY_FOLDERS.join(', ')}${hint}` });
    }
  }
}

/**
 * Checks the module folder `dir` against the module anatomy of the TS side and the Python side, the
 * manifest match and the import boundaries. `dir` sits in the `modules/` folder.
 */
export async function checkModule(dir: string): Promise<Finding[]> {
  if ((await pathKind(dir)) !== 'dir') throw new CliError(`${dir} is not a folder`);
  const findings: Finding[] = [];
  let name = basename(dir);
  let submodules: string[] = [];
  let manifest: ModuleManifest | null = null;

  if ((await pathKind(join(dir, 'module.toml'))) !== 'file') {
    findings.push({ file: 'module.toml', rule: 'layout.required', message: 'required file module.toml is missing' });
  } else {
    try {
      manifest = await readModuleManifest(dir);
      name = manifest.name;
      submodules = Object.keys(manifest.submodules ?? {});
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      findings.push({ file: 'module.toml', rule: 'manifest.invalid', message: error.message });
    }
  }
  await requireFiles(dir, ['README.md'], 'layout.required', findings);

  if ((await pathKind(join(dir, 'ts'))) === 'dir') {
    await requireFiles(dir, TS_REQUIRED, 'layout.required', findings);
    if ((await pathKind(join(dir, 'ts', 'src'))) === 'dir') await checkSrc(dir, 'ts/src', submodules, findings);
  }

  if ((await pathKind(join(dir, 'py'))) === 'dir') {
    const pkg = `py/src/launchwright/${name.replaceAll('-', '_')}`;
    // A ts module's Python surface is a set of functions: no provider and no settings model.
    const required = manifest?.role === 'ts' && manifest.surface?.py !== undefined ? ['__init__.py'] : PY_REQUIRED;
    await requireFiles(dir, ['py/pyproject.toml', ...required.map((f) => `${pkg}/${f}`)], 'py.required', findings);
    if ((await pathKind(join(dir, pkg))) === 'dir') await checkPySrc(dir, pkg, submodules, name === 'kernel', findings);
  }

  findings.push(...(await checkDriverSuites(dir, `launchwright/${name.replaceAll('-', '_')}`)));
  if (manifest !== null) {
    findings.push(...checkDevTable(manifest.dev).map((f) => ({ file: 'module.toml', ...f })));
    findings.push(...(await checkRoles(dir, manifest)));
    findings.push(...(await checkImports(dir, dirname(dir), manifest)), ...(await checkManifestMatch(dir, manifest)));
    findings.push(...checkTestAnatomy(dir, 'module').map(anatomyFinding));
  }

  return findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.rule < b.rule ? -1 : 1));
}

export function moduleCheckCommand(ctx: CliContext): CommandSpec {
  return {
    name: 'module check',
    summary: 'Check that each module follows the module anatomy (spec 2.24)',
    args: [
      {
        name: 'names',
        summary: 'module folder names under modules/; all modules when none is given',
        variadic: true,
        choices: async () => {
          const root = findFrameworkRoot(ctx.cwd);
          return root === null ? [] : listModules(root);
        },
      },
    ],
    async run(names) {
      const root = findFrameworkRoot(ctx.cwd);
      if (root === null) {
        process.stderr.write(`${notFoundMessage(FRAMEWORK_MARKER, ctx.cwd)}\n`);
        return 2;
      }
      const all = await listModules(root);
      const unknown = names.filter((n) => !all.includes(n));
      if (unknown.length > 0) {
        process.stderr.write(unknown.map((n) => `no module ${n} in ${join(root, 'modules')}\n`).join(''));
        return 2;
      }
      const chosen = names.length > 0 ? names : all;
      let errors = 0;
      let warnings = 0;
      for (const moduleName of chosen) {
        for (const f of await checkModule(join(root, 'modules', moduleName))) {
          process.stdout.write(`${findingLine(`modules/${moduleName}/`, f)}\n`);
          if (f.level === 'warning') warnings += 1;
          else errors += 1;
        }
      }
      if (errors === 0) process.stdout.write(`${chosen.length} modules checked, ${warnings === 0 ? 'no findings' : `no errors, ${warnings} warnings`}\n`);
      return errors === 0 ? 0 : 1;
    },
  };
}
