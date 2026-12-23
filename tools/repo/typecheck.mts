#!/usr/bin/env node
/**
 * node --import tsx tools/repo/typecheck.mts <package folder> [--root <repository>]
 *
 * Checks the types of one package, and builds the declarations of its references first when they
 * are out of date. `tsc -b` writes the output of every reference, so two runs at once would write
 * the same files. Here each project is built under its own lock, in dependency order: a second
 * process waits for the lock and then finds the output up to date.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { buildOrder, projectDirs, typecheckInputs } from './projects.mts';

const OUT = 'node_modules/.tsbuild';

/** Runs `task` while this process holds the file lock of `file`. The lock ends with the process too. */
async function locked(file: string, task: () => void): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  // flock holds the lock until its command ends, and `cat` ends when its stdin closes.
  const holder = spawn('flock', ['-x', file, 'sh', '-c', 'echo held; exec cat'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const ended = once(holder, 'close');
  try {
    const held = await Promise.race([once(holder.stdout, 'data').then(() => true), ended.then(() => false)]);
    if (!held) throw new Error(`flock did not lock ${file}`);
    task();
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('cannot run flock (util-linux). Run node_modules/.bin/tsc -b, which takes no lock.', { cause });
    throw cause;
  } finally {
    holder.stdin.end();
  }
  await ended;
}

const formatHost: ts.FormatDiagnosticsHost = { getCanonicalFileName: (name) => name, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\n' };

/** Builds the project in `dir` when its output is out of date. Returns false when it has a type error. */
function build(dir: string): boolean {
  const project = join(dir, 'tsconfig.json');
  const report = (diagnostic: ts.Diagnostic): void => console.error(ts.formatDiagnostic(diagnostic, formatHost).trimEnd());
  const builder = ts.createSolutionBuilder(ts.createSolutionBuilderHost(ts.sys, undefined, report, () => {}), [project], {});
  let passed = true;
  for (let next = builder.getNextInvalidatedProject(); next !== undefined; next = builder.getNextInvalidatedProject()) {
    // Its references were built before it, so only an edit during the run can make one stale.
    if (resolve(next.project) !== resolve(project)) throw new Error(`${next.project} changed while the type check ran. Run it again.`);
    if (next.done() !== ts.ExitStatus.Success) passed = false;
  }
  return passed;
}

/** True when `glob` of `typecheckInputs` matches `file`. matchesGlob compiles its glob on each call, so the head goes first. */
function matches(file: string, glob: string): boolean {
  const star = glob.indexOf('*');
  if (star < 0) return file === glob;
  return file.startsWith(glob.slice(0, star)) && (glob.endsWith('/**') || matchesGlob(file, glob));
}

/**
 * The source file of `path`. A declaration in the output folder of a package stands for its source.
 * tsc lays the output out from the common folder of the sources, which is the package or a folder
 * above it.
 */
function sourceOf(root: string, path: string): string {
  const at = path.indexOf(`/${OUT}/`);
  if (at < 0) return path;
  const rest = path.slice(at + OUT.length + 2);
  const names = [rest, rest.replace(/\.d\.([cm]?ts)$/, '.$1'), rest.replace(/\.d\.ts$/, '.tsx')];
  for (let base = path.slice(0, at); ; base = dirname(base)) {
    const found = names.map((name) => join(base, name)).find((file) => existsSync(join(root, file)));
    if (found !== undefined) return found;
    if (base === '.') return path;
  }
}

/** The build record of `dir`. Its folder in the output is the package folder from the common folder of the sources. */
function buildRecord(root: string, dir: string): string {
  for (let base = dir; ; base = dirname(base)) {
    const file = join(root, dir, OUT, relative(base, dir), 'tsconfig.tsbuildinfo');
    if (existsSync(file)) return file;
    if (base === '.') throw new Error(`tsc left no tsconfig.tsbuildinfo under ${dir}/${OUT}`);
  }
}

/** The repository files that the last build of `dir` read and `inputs` leaves out. */
function unlisted(root: string, dir: string, inputs: readonly string[]): string[] {
  const record = buildRecord(root, dir);
  const { fileNames = [] } = JSON.parse(readFileSync(record, 'utf8')) as { fileNames?: string[] };
  const paths = fileNames.map((name) => relative(root, resolve(dirname(record), name))).filter((path) => !path.startsWith('..'));
  const packages = paths.filter((path) => path.includes(`/${OUT}/`) || !path.includes('node_modules/'));
  return packages.map((path) => sourceOf(root, path)).filter((file) => !inputs.some((glob) => matches(file, glob)));
}

async function main(root: string, dir: string | undefined): Promise<number> {
  if (dir === undefined || !projectDirs(root).includes(dir)) {
    console.error(`typecheck: name one package folder of the root tsconfig.json, such as modules/kernel/ts${dir === undefined ? '' : `, not ${dir}`}`);
    return 2;
  }
  for (const project of buildOrder(root, dir)) {
    let passed = false;
    await locked(join(root, project, `${OUT}.lock`), () => {
      passed = build(join(root, project));
    });
    if (!passed) {
      console.error(`typecheck: ${project} has type errors${project === dir ? '' : `, and ${dir} needs its declarations`}`);
      return 1;
    }
  }
  const missing = unlisted(root, dir, typecheckInputs(root, dir));
  if (missing.length > 0) {
    console.error(`typecheck: tsc read files that are no input of the step of ${dir}, so an edit there would not run it again:`);
    for (const file of missing) console.error(`  ${file}`);
    console.error('Move the import, or add the files to typecheckInputs in tools/repo/projects.mts.');
    return 1;
  }
  console.log(`typecheck: ${dir} passes`);
  return 0;
}

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values, positionals } = parseArgs({ allowPositionals: true, options: { root: { type: 'string', default: repository } } });
process.exitCode = await main(resolve(values.root), positionals[0]);
