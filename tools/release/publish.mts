#!/usr/bin/env node
// Publishes a framework tag from any machine: a workstation, or the publish job of publish.yml. It
// checks that the checkout is the tag and the tag names VERSION, runs the land gate (the workflow
// runs it as its own job and passes --no-gate), resolves the uv git dependencies of the tag, packs,
// publishes each npm tarball to GitHub Packages, and makes the GitHub release with the wheels. A
// rerun skips each version the registry holds and a release that exists. The token is
// NODE_AUTH_TOKEN, else the token of `gh auth token`; no file holds it.
//   pnpm lw-publish v<X.Y.Z> [--no-gate] [--dry-run]
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { FRAMEWORK_HARNESS, ROOT } from '../repo/framework-config.mts';

export const REGISTRY = 'https://npm.pkg.github.com';
const USAGE = 'usage: pnpm lw-publish v<X.Y.Z> [--no-gate] [--dry-run]';

export interface Run {
  status: number;
  stdout: string;
}

// The limit of one step, such as a CLI build, the pack or one npm publish. The gate has none.
export const STEP_TIMEOUT_MS = 1_800_000;

/** The `timeoutMs` of the land gate: it runs every gate step, as long as the gate takes. */
export const NO_TIMEOUT = 'none';

export interface RunOptions {
  env?: Record<string, string>;
  quiet?: boolean;
  /** Milliseconds before the program gets SIGKILL and the run throws. Default `STEP_TIMEOUT_MS`. */
  timeoutMs?: number | typeof NO_TIMEOUT;
}

/** Runs one program. The publish tests give a fake. */
export type Runner = (cmd: string, args: readonly string[], opts?: RunOptions) => Run;

export interface PublishOptions {
  tag: string;
  gate: boolean;
  dryRun: boolean;
  root: string;
  run: Runner;
  out: (line: string) => void;
  /** Where NODE_AUTH_TOKEN comes from. Default: the process environment. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** The arguments of `pnpm lw-publish`. Throws `release.usage`. */
export function publishArgs(argv: readonly string[]): { tag: string; gate: boolean; dryRun: boolean } {
  const flags = argv.filter((a) => a.startsWith('-'));
  const words = argv.filter((a) => !a.startsWith('-'));
  const unknown = flags.find((f) => f !== '--no-gate' && f !== '--dry-run');
  if (unknown !== undefined) throw new LaunchwrightError('release.usage', `unknown option ${unknown}; ${USAGE}`);
  if (words.length !== 1 || !/^v\d+\.\d+\.\d+$/.test(words[0] ?? '')) throw new LaunchwrightError('release.usage', USAGE);
  return { tag: words[0] as string, gate: !flags.includes('--no-gate'), dryRun: flags.includes('--dry-run') };
}

/**
 * The npm config of a publish. It names the variable `NODE_AUTH_TOKEN`, so the token itself stays
 * in the environment of the npm process and never reaches the file.
 */
export function npmrcText(): string {
  return `@launchwrighthq:registry=${REGISTRY}\n//npm.pkg.github.com/:_authToken=\${NODE_AUTH_TOKEN}\n`;
}

/** The uv requirement of each Python package at `tag`, as a project with LW_PACKAGES_TOKEN reads it. */
export function tagRequirements(root: string, tag: string): string {
  const modules = readdirSync(join(root, 'modules'), { withFileTypes: true }).filter((d) => d.isDirectory());
  const lines: string[] = [];
  for (const m of modules.map((d) => d.name).sort()) {
    let text: string;
    try {
      text = readFileSync(join(root, 'modules', m, 'py', 'pyproject.toml'), 'utf8');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new LaunchwrightError('release.publish', `cannot read modules/${m}/py/pyproject.toml`, { cause });
    }
    const name = /^name\s*=\s*"([^"]+)"/m.exec(text)?.[1];
    if (name === undefined) throw new LaunchwrightError('release.publish', `modules/${m}/py/pyproject.toml names no project`);
    lines.push(`${name} @ git+https://github.com/launchwrighthq/framework@${tag}#subdirectory=modules/${m}/py`);
  }
  if (lines.length === 0) throw new LaunchwrightError('release.publish', 'no modules/*/py/pyproject.toml found');
  return `${lines.join('\n')}\n`;
}

function must(o: PublishOptions, label: string, cmd: string, args: readonly string[], opts: RunOptions = {}): string {
  const r = o.run(cmd, args, opts);
  if (r.status !== 0) throw new LaunchwrightError('release.publish', `${label} failed: ${cmd} ${args.join(' ')} exited with ${r.status}`, { context: { step: label } });
  return r.stdout.trim();
}

/** The checkout is the tag, the tag names VERSION, and origin holds the tag. */
function checkTag(o: PublishOptions): void {
  const version = readFileSync(join(o.root, 'VERSION'), 'utf8').trim();
  if (o.tag !== `v${version}`) throw new LaunchwrightError('release.publish', `tag ${o.tag} does not name VERSION ${version}`);
  const head = must(o, 'checkout', 'git', ['rev-parse', 'HEAD']);
  const tagged = must(o, 'checkout', 'git', ['rev-parse', `${o.tag}^{commit}`]);
  if (head !== tagged) throw new LaunchwrightError('release.publish', `the checkout is ${head.slice(0, 8)}, not ${o.tag} (${tagged.slice(0, 8)}); check out the tag first`);
  if (must(o, 'checkout', 'git', ['status', '--porcelain', '--untracked-files=no']) !== '') throw new LaunchwrightError('release.publish', 'the checkout has changes to tracked files');
  if (must(o, 'tag on origin', 'git', ['ls-remote', '--tags', 'origin', `refs/tags/${o.tag}`]) === '') {
    throw new LaunchwrightError('release.publish', `origin has no tag ${o.tag}; push it first (pnpm lw-release --push pushes it)`);
  }
}

/** NODE_AUTH_TOKEN, else the token of the gh login. */
function token(o: PublishOptions): string {
  const env = (o.env ?? process.env)['NODE_AUTH_TOKEN'];
  if (env !== undefined && env !== '') return env;
  const r = o.run('gh', ['auth', 'token'], { quiet: true });
  if (r.status !== 0 || r.stdout.trim() === '') throw new LaunchwrightError('release.publish', 'no NODE_AUTH_TOKEN and no gh login; run gh auth login with the write:packages scope');
  return r.stdout.trim();
}

function publishTarballs(o: PublishOptions, dir: string, auth: Record<string, string>): void {
  const npmrc = join(dir, 'npmrc');
  writeFileSync(npmrc, npmrcText());
  const tarballs = join(o.root, 'dist', 'release', 'tarballs');
  for (const file of readdirSync(tarballs).filter((f) => f.endsWith('.tgz')).sort()) {
    const tarball = join(tarballs, file);
    const pkg = JSON.parse(must(o, 'read tarball', 'tar', ['-xzOf', tarball, 'package/package.json'])) as { name: string; version: string };
    const spec = `${pkg.name}@${pkg.version}`;
    if (o.run('npm', ['view', spec, 'version', '--userconfig', npmrc], { env: auth, quiet: true }).status === 0) {
      o.out(`skip ${spec}: the registry holds it`);
      continue;
    }
    if (o.dryRun) o.out(`would publish ${spec}`);
    else must(o, `publish ${spec}`, 'npm', ['publish', tarball, '--userconfig', npmrc], { env: auth });
  }
}

function githubRelease(o: PublishOptions, notes: string, auth: Record<string, string>): void {
  if (o.run('gh', ['release', 'view', o.tag], { env: auth, quiet: true }).status === 0) {
    o.out(`skip the GitHub release: ${o.tag} exists`);
    return;
  }
  const wheels = join(o.root, 'dist', 'release', 'wheels');
  const files = readdirSync(wheels).filter((f) => f.endsWith('.whl')).sort().map((f) => join(wheels, f));
  if (o.dryRun) o.out(`would create the GitHub release ${o.tag} with ${files.length} wheels`);
  else must(o, 'GitHub release', 'gh', ['release', 'create', o.tag, ...files, '--title', o.tag, '--notes-file', notes, '--verify-tag'], { env: auth });
}

/** Publishes `o.tag`. Throws `release.publish` at the first step that fails. */
export function publish(o: PublishOptions): void {
  checkTag(o);
  if (o.gate) must(o, 'gate', 'sh', ['-c', FRAMEWORK_HARNESS.gateCommand], { timeoutMs: NO_TIMEOUT });
  const secret = token(o);
  const auth = { NODE_AUTH_TOKEN: secret, GH_TOKEN: secret };
  // The work folder holds the npm config, the requirements and the notes; dist/ is ignored by git.
  const dir = join(o.root, 'dist', 'publish');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    const reqs = join(dir, 'tag-requirements.txt');
    writeFileSync(reqs, tagRequirements(o.root, o.tag));
    // git reads the token from the environment through this rewrite, as the workflow step does.
    const gitAuth = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.https://x-access-token:${secret}@github.com/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' };
    must(o, 'resolve the tag', 'uv', ['pip', 'compile', reqs, '--python', '3.12', '--quiet', '--output-file', join(dir, 'tag-resolved.txt')], { env: gitAuth });
    const notes = join(dir, 'release-notes.md');
    must(o, 'release notes', process.execPath, ['--import', 'tsx', join(o.root, 'tools/release/notes.mts'), o.tag, '--out', notes]);
    must(o, 'CLI build', 'pnpm', ['--dir', join(o.root, 'cli'), 'build']);
    must(o, 'pack', process.execPath, [join(o.root, 'tools/release/pack.mjs'), '--tarballs', '--out', join(o.root, 'dist', 'release')]);
    publishTarballs(o, dir, auth);
    githubRelease(o, notes, auth);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  o.out(`${o.dryRun ? 'checked' : 'published'} ${o.tag}`);
}

/** The runner of a real publish: output passes through, except for a quiet call. */
export function shell(cmd: string, args: readonly string[], opts: RunOptions = {}): Run {
  const timeoutMs = opts.timeoutMs ?? STEP_TIMEOUT_MS;
  const limit = timeoutMs === NO_TIMEOUT ? {} : { timeout: timeoutMs, killSignal: 'SIGKILL' as const };
  const spawnOpts: SpawnSyncOptions = { cwd: ROOT, env: { ...process.env, ...opts.env }, encoding: 'utf8', stdio: ['ignore', 'pipe', opts.quiet ? 'ignore' : 'inherit'], ...limit };
  const r = spawnSync(cmd, [...args], spawnOpts);
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    throw new LaunchwrightError('release.publish', `${cmd} ${args.join(' ')} ran longer than ${String(timeoutMs)} ms and was stopped`, { cause: r.error, context: { timeoutMs } });
  }
  if (r.error) throw new LaunchwrightError('release.publish', `cannot run ${cmd}`, { cause: r.error });
  const stdout = String(r.stdout ?? '');
  if (!opts.quiet && cmd !== 'git' && cmd !== 'tar') process.stdout.write(stdout);
  return { status: r.status ?? 1, stdout };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    publish({ ...publishArgs(process.argv.slice(2)), root: ROOT, run: shell, out: (line) => process.stdout.write(`${line}\n`) });
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    process.stderr.write(`lw-publish: ${err.code}: ${err.message}\n`);
    process.exitCode = err.code === 'release.usage' ? 2 : 1;
  }
}
