#!/usr/bin/env node
// Publishes a framework tag from a workstation, or packs it in the build job of publish.yml. It
// checks that the checkout is the tag, that the tag names VERSION and is on origin/main, runs the
// land gate (the workflow runs it as its own job and passes --no-gate), resolves the uv git
// dependencies of the tag, and packs. Then publish-dist.mjs publishes each npm tarball to
// npmjs.com and makes the GitHub release with the wheels. With --pack-only it stops after the
// pack, and the publish job of publish.yml runs publish-dist.mjs on the uploaded files. A rerun
// skips each version the registry holds and a release that exists. On a workstation, npm reads its
// token from the npm config (`npm login`). The GitHub token is GH_TOKEN, else `gh auth token`.
//   pnpm lw-publish v<X.Y.Z> [--no-gate] [--dry-run] [--pack-only]
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { FRAMEWORK_HARNESS, ROOT } from '../repo/framework-config.mts';
import { must, NO_TIMEOUT, PublishError, publishDist, shell } from './publish-dist.mjs';

export { NO_TIMEOUT, OIDC_VARIABLE, REGISTRY, shell, STEP_TIMEOUT_MS } from './publish-dist.mjs';

const USAGE = 'usage: pnpm lw-publish v<X.Y.Z> [--no-gate] [--dry-run] [--pack-only]';

/** The branch whose history holds every published tag. */
export const RELEASE_BRANCH = 'main';

export interface Run {
  status: number;
  stdout: string;
}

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
  /** Stop after the pack, and leave the tarballs, the wheels and the notes in dist/release. */
  packOnly?: boolean;
  root: string;
  run: Runner;
  out: (line: string) => void;
  /** Where GH_TOKEN and the OIDC variable come from. Default: the process environment. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** The arguments of `pnpm lw-publish`. Throws `release.usage`. */
export function publishArgs(argv: readonly string[]): { tag: string; gate: boolean; dryRun: boolean; packOnly: boolean } {
  const flags = argv.filter((a) => a.startsWith('-'));
  const words = argv.filter((a) => !a.startsWith('-'));
  const unknown = flags.find((f) => f !== '--no-gate' && f !== '--dry-run' && f !== '--pack-only');
  if (unknown !== undefined) throw new LaunchwrightError('release.usage', `unknown option ${unknown}; ${USAGE}`);
  if (words.length !== 1 || !/^v\d+\.\d+\.\d+$/.test(words[0] ?? '')) throw new LaunchwrightError('release.usage', USAGE);
  return { tag: words[0] as string, gate: !flags.includes('--no-gate'), dryRun: flags.includes('--dry-run'), packOnly: flags.includes('--pack-only') };
}

/** The uv requirement of each Python package at `tag`, as a project reads it. */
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

/**
 * The tag commit is in the history of origin/main. A tag on a branch commit never publishes, so
 * push access alone cannot publish an unreviewed commit.
 */
function checkOnMain(o: PublishOptions): void {
  const remote = `refs/remotes/origin/${RELEASE_BRANCH}`;
  must(o, 'fetch origin', 'git', ['fetch', '--no-tags', 'origin', `+refs/heads/${RELEASE_BRANCH}:${remote}`]);
  const r = o.run('git', ['merge-base', '--is-ancestor', `${o.tag}^{commit}`, remote]);
  if (r.status === 1) throw new LaunchwrightError('release.publish', `tag ${o.tag} is not on origin/${RELEASE_BRANCH}; tag a commit of ${RELEASE_BRANCH}`);
  if (r.status !== 0) throw new LaunchwrightError('release.publish', `git merge-base --is-ancestor ${o.tag} ${remote} exited with ${r.status}`);
}

/** The checkout is the tag, the tag names VERSION, origin holds the tag, and the tag is on origin/main. */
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
  checkOnMain(o);
}

/**
 * Publishes `o.tag`, or packs it with `packOnly`. Throws `release.publish` at the first step that
 * fails. The repository is public, so the uv resolve of the tag needs no GitHub token.
 */
export function publish(o: PublishOptions): void {
  checkTag(o);
  if (o.gate) must(o, 'gate', 'sh', ['-c', FRAMEWORK_HARNESS.gateCommand], { timeoutMs: NO_TIMEOUT });
  // The work folder holds the requirements; dist/ is ignored by git.
  const dir = join(o.root, 'dist', 'publish');
  const release = join(o.root, 'dist', 'release');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    const reqs = join(dir, 'tag-requirements.txt');
    writeFileSync(reqs, tagRequirements(o.root, o.tag));
    must(o, 'resolve the tag', 'uv', ['pip', 'compile', reqs, '--python', '3.12', '--quiet', '--output-file', join(dir, 'tag-resolved.txt')]);
    must(o, 'CLI build', 'pnpm', ['--dir', join(o.root, 'cli'), 'build']);
    must(o, 'pack', process.execPath, [join(o.root, 'tools/release/pack.mjs'), '--tarballs', '--out', release]);
    const notes = join(release, 'release-notes.md');
    must(o, 'release notes', process.execPath, ['--import', 'tsx', join(o.root, 'tools/release/notes.mts'), o.tag, '--out', notes]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (o.packOnly) {
    o.out(`packed ${o.tag} in dist/release`);
    return;
  }
  publishDist(o, release);
  o.out(`${o.dryRun ? 'checked' : 'published'} ${o.tag}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    publish({ ...publishArgs(process.argv.slice(2)), root: ROOT, run: shell, out: (line) => process.stdout.write(`${line}\n`) });
  } catch (err) {
    if (!(err instanceof LaunchwrightError) && !(err instanceof PublishError)) throw err;
    process.stderr.write(`lw-publish: ${err.code}: ${err.message}\n`);
    process.exitCode = err.code === 'release.usage' ? 2 : 1;
  }
}
