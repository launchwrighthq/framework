// `lw release`: check, plan, write the version and the changelog, verify,
// commit, tag and push. The `framework` layout of the release notes serves `pnpm lw-release`.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError, SEMVER, VERSION_FILE } from '@launchwrighthq/kernel';
import { SHELL_TIMEOUT_MS } from '../config.mts';
import { type Bump, type Commit, commitsSince, compareVersions, lastReleaseTag, nextVersion } from './commits.mts';
import { type VersionCopy, writeCopies } from './copies.mts';
import { commitOf, dirtyPaths, git, gitRun } from './git.mts';
import { type ChangelogWrite, type ReleaseLayout, type ReleaseNotes, releaseNotes } from './release-notes.mts';
import { assertVersion } from './version-check.mts';

/** Runs a shell command in `cwd` and gives its exit code. */
export type ShellRunner = (command: string, cwd: string) => number;

export interface ReleaseOptions {
  /** The root of the release: it holds `VERSION` and `CHANGELOG.md`. */
  root: string;
  /** Default `project`. */
  layout?: ReleaseLayout;
  /** `patch`, `minor`, `major` or a version. Default: the bump that the commits propose. */
  bump?: string;
  push?: boolean;
  dryRun?: boolean;
  /** The branch that the release runs on and pushes. */
  base: string;
  /** The shell command of step 7, such as `lw verify`. */
  verify: string;
  /** Default `origin`. */
  remote?: string;
  /** The workspace patterns of the version copies. Default: the workspace files of the root. */
  patterns?: string[];
  /** Which version fields hold `VERSION`, as in the version check. Default: every one. */
  isCopy?: (copy: VersionCopy) => boolean;
  /** The source files that hold the version, as in the version check. Default: none. */
  sources?: readonly string[];
  /** The release date of the changelog heading. */
  now: Date;
  /** Runs `verify` and the lockfile commands. Default: a shell with the output of this process. */
  run?: ShellRunner;
  /** The budget of one git call (config `release.gitTimeoutMs`). Default `GIT_TIMEOUT_MS`. */
  gitTimeoutMs?: number;
  out: (line: string) => void;
}

export interface ReleasePlan {
  from: string;
  to: string;
  tag: string;
  bump: Bump | 'explicit';
  reason: string;
  /** The last release tag, or null for the first release. */
  since: string | null;
  commits: Commit[];
  copies: VersionCopy[];
  notes: ReleaseNotes;
  /** The commands of step 5 that refresh the lockfiles. */
  lockfileCommands: string[];
  /** The remote of the push, or null when it is not configured. */
  remote: string | null;
}

export interface ReleaseResult {
  plan: ReleasePlan;
  /** `planned` for a dry run, `tagged` when the commit and the tag are local, `pushed` after the push. */
  state: 'planned' | 'tagged' | 'pushed';
  /** The atomic push of the base branch and the tag. */
  pushCommand: string[];
}

/** The lockfiles that a release refreshes and restores. */
export const LOCKFILES = ['pnpm-lock.yaml', 'package-lock.json', 'uv.lock'];

/**
 * The commands that refresh the lockfiles of the root for the `copies` that the release writes:
 * pnpm or npm for a `package.json` copy, then uv for a `pyproject.toml` copy when a pyproject or
 * `uv.lock` exists.
 */
export function lockfileCommands(root: string, copies: readonly VersionCopy[]): string[] {
  const has = (file: string): boolean => existsSync(join(root, file));
  const writes = (kind: VersionCopy['kind']): boolean => copies.some((c) => c.kind === kind);
  const out: string[] = [];
  if (writes('package.json') && has('pnpm-lock.yaml')) out.push('pnpm install --lockfile-only');
  else if (writes('package.json') && has('package-lock.json')) out.push('npm install --package-lock-only');
  if (writes('pyproject.toml') && (has('pyproject.toml') || has('uv.lock'))) out.push('uv lock');
  return out;
}

/** A shell runner. A command that runs past `timeoutMs` gets SIGTERM, and the call throws `release.run.timeout`. */
export function shellRunnerWithin(timeoutMs: number): ShellRunner {
  return (command, cwd) => {
    const result = spawnSync(command, { cwd, shell: true, stdio: 'inherit', timeout: timeoutMs });
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
      throw new LaunchwrightError('release.run.timeout', `${command} ran past its ${timeoutMs} ms budget and was stopped`, { cause: result.error, context: { command, timeoutMs } });
    }
    if (result.error) throw new LaunchwrightError('release.run', `cannot run ${command}: ${result.error.message}`, { cause: result.error, context: { command } });
    return result.status ?? 1;
  };
}

export const shellRunner: ShellRunner = shellRunnerWithin(SHELL_TIMEOUT_MS);

function fail(code: string, message: string, context: Record<string, unknown> = {}): never {
  throw new LaunchwrightError(code, message, { context });
}

/** Step 1 before the version is known: a clean tree on the base branch and a passing version check. */
function checkStart(opts: ReleaseOptions): { from: string; copies: VersionCopy[] } {
  const dirty = dirtyPaths(opts.root, opts.gitTimeoutMs);
  if (dirty.length > 0) fail('release.dirty', `the tree has changes; commit them first: ${dirty.slice(0, 5).join(', ')}`, { paths: dirty });
  const branch = gitRun(opts.root, ['symbolic-ref', '--short', '-q', 'HEAD'], opts.gitTimeoutMs).stdout.trim();
  if (branch !== opts.base) fail('release.branch', `lw release runs on the base branch ${opts.base}, not on ${branch || 'a detached HEAD'}`, { branch, base: opts.base });
  const report = assertVersion(opts.root, {
    ...(opts.patterns === undefined ? {} : { patterns: opts.patterns }),
    ...(opts.isCopy === undefined ? {} : { isCopy: opts.isCopy }),
    ...(opts.sources === undefined ? {} : { sources: opts.sources }),
  });
  return { from: report.version, copies: report.copies };
}

/** Step 1 for the new tag: absent here and on the remote. Gives the remote, or null when it is not configured. */
function checkTag(opts: ReleaseOptions, tag: string): string | null {
  const remote = opts.remote ?? 'origin';
  if (commitOf(opts.root, `refs/tags/${tag}`, opts.gitTimeoutMs) !== null) fail('release.tag.exists', `tag ${tag} exists already`, { tag });
  if (gitRun(opts.root, ['remote', 'get-url', remote], opts.gitTimeoutMs).status !== 0) {
    if (opts.push) fail('release.remote', `--push needs the remote ${remote}, which is not configured`, { remote });
    return null;
  }
  const listed = gitRun(opts.root, ['ls-remote', '--tags', remote, `refs/tags/${tag}`], opts.gitTimeoutMs);
  if (listed.status !== 0) fail('release.remote', `cannot list the tags of ${remote}: ${listed.stderr.trim()}`, { remote });
  if (listed.stdout.trim() !== '') fail('release.tag.exists', `tag ${tag} exists on ${remote} already`, { tag, remote });
  return remote;
}

/** The folder of the upgrade notes of the framework layout: one `<version>.md` per release. */
const UPGRADE_NOTES_DIR = 'docs/upgrading';

/** A framework release with a breaking change needs its upgrade note. */
function checkUpgradeNote(root: string, version: string, commits: Commit[]): void {
  const breaking = commits.filter((c) => c.breaking);
  const file = `${UPGRADE_NOTES_DIR}/${version}.md`;
  if (breaking.length === 0 || existsSync(join(root, file))) return;
  const listed = breaking.map((c) => `${c.sha.slice(0, 7)} ${c.description}`).join('; ');
  fail('release.upgrade.missing', `${version} has a breaking change (${listed}), so it needs the upgrade note ${file}; write and commit the note, then run the release again`, {
    version,
    file,
    breaking: breaking.map((c) => c.sha.slice(0, 7)),
  });
}

/** The upgrade note of the release with its `Date:` line set to the release date, or null when nothing changes. */
function datedUpgradeNote(root: string, version: string, date: string): ChangelogWrite | null {
  const file = `${UPGRADE_NOTES_DIR}/${version}.md`;
  if (!existsSync(join(root, file))) return null;
  const text = readFileSync(join(root, file), 'utf8');
  const dated = text.replace(/^Date: .*$/m, `Date: ${date}.`);
  return dated === text ? null : { file, text: dated };
}

/** A framework commit with a `BREAKING CHANGE:` footer has a `!` in its subject too, so the log shows it. */
function checkBreakingMarks(commits: Commit[]): void {
  const unmarked = commits.filter((c) => c.unmarked);
  if (unmarked.length === 0) return;
  const listed = unmarked.map((c) => `${c.sha.slice(0, 7)} ${c.description}`).join('; ');
  fail('release.breaking.unmarked', `${unmarked.length} commits hold a BREAKING CHANGE footer and no ! in the subject (${listed}); reword each subject to type(scope)!: and run the release again`, {
    unmarked: unmarked.map((c) => c.sha.slice(0, 7)),
  });
}

/**
 * An upgrade note of a later version means that the base branch holds the breaking work of that
 * version, also when its commits carry no breaking marker. A smaller release would ship it as a patch.
 */
function checkNotesAhead(root: string, version: string): void {
  const dir = join(root, UPGRADE_NOTES_DIR);
  if (!existsSync(dir)) return;
  const ahead = readdirSync(dir)
    .map((name) => name.replace(/\.md$/, ''))
    .filter((name) => SEMVER.test(name) && compareVersions(name, version) > 0)
    .sort(compareVersions);
  if (ahead.length === 0) return;
  const notes = ahead.map((v) => `${UPGRADE_NOTES_DIR}/${v}.md`);
  const target = ahead.at(-1);
  fail('release.upgrade.ahead', `${version} is older than the upgrade note ${notes.join(', ')}, so the base branch holds work for ${target}; release ${target}, or move the note out first`, {
    version,
    notes,
  });
}

/** Steps 1 to 3 and the changelog of step 6: what the release will do. Changes nothing. */
export function planRelease(opts: ReleaseOptions): ReleasePlan {
  const { from, copies } = checkStart(opts);
  const since = lastReleaseTag(opts.root, opts.gitTimeoutMs);
  const commits = commitsSince(opts.root, since, opts.gitTimeoutMs);
  if (commits.length === 0) fail('release.commits.none', `no commit since ${since ?? 'the start'}; nothing to release`, { since });
  const next = nextVersion(from, commits, opts.bump);
  const tag = `v${next.version}`;
  const remote = checkTag(opts, tag);
  const framework = (opts.layout ?? 'project') === 'framework';
  if (framework) {
    checkNotesAhead(opts.root, next.version);
    checkBreakingMarks(commits);
    checkUpgradeNote(opts.root, next.version, commits);
  }
  const date = opts.now.toISOString().slice(0, 10);
  const notes = releaseNotes(opts.root, opts.layout ?? 'project', next.version, date, commits);
  const note = framework ? datedUpgradeNote(opts.root, next.version, date) : null;
  if (note) notes.writes.push(note);
  return { from, to: next.version, tag, bump: next.bump, reason: next.reason, since, commits, copies, notes, lockfileCommands: lockfileCommands(opts.root, copies), remote };
}

/** The files that steps 5 and 6 write, before the lockfile commands: `VERSION`, the copies and the changelogs. */
export function planFiles(plan: ReleasePlan): string[] {
  return [...new Set([VERSION_FILE, ...plan.copies.map((c) => c.file), ...plan.notes.writes.map((w) => w.file)])];
}

/** The lines of step 4: the old and new version, the reason, the changelog section, the files and the lockfile commands. */
export function planLines(plan: ReleasePlan): string[] {
  const since = plan.since === null ? 'the first commit' : plan.since;
  return [
    `release ${plan.from} -> ${plan.to} (${plan.bump}: ${plan.reason})`,
    `${plan.commits.length} commits since ${since}`,
    '',
    ...plan.notes.section.replace(/\n+$/, '').split('\n'),
    '',
    ...planFiles(plan).map((file) => `writes ${file}`),
    ...plan.lockfileCommands.map((command) => `runs ${command}`),
  ];
}

/** The text of each file that the release may write, or null for a file that does not exist. */
function snapshot(root: string, files: string[]): Map<string, string | null> {
  return new Map(files.map((f) => [f, existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : null]));
}

function restore(root: string, saved: Map<string, string | null>, staged: boolean, gitTimeoutMs?: number): void {
  if (staged) git(root, ['reset', '-q'], gitTimeoutMs);
  for (const [file, text] of saved) {
    if (text === null) rmSync(join(root, file), { force: true });
    else writeFileSync(join(root, file), text);
  }
}

/**
 * Steps 5 to 8: the files, the lockfiles, verify, the commit and the tag. Restores every file on a
 * failure before the commit. A failed tag keeps the commit and throws `release.tag` with the tag
 * command, so the next run does not count the release commit as new work.
 */
function apply(opts: ReleaseOptions, plan: ReleasePlan): void {
  const run = opts.run ?? shellRunner;
  const files = [...new Set([...planFiles(plan), ...LOCKFILES])];
  const saved = snapshot(opts.root, files);
  let staged = false;
  try {
    writeFileSync(join(opts.root, VERSION_FILE), `${plan.to}\n`);
    writeCopies(opts.root, plan.copies, plan.to);
    for (const command of plan.lockfileCommands) {
      if (run(command, opts.root) !== 0) fail('release.lockfile', `${command} failed; every file is restored`, { command });
    }
    for (const w of plan.notes.writes) writeFileSync(join(opts.root, w.file), w.text);
    if (run(opts.verify, opts.root) !== 0) fail('release.verify', `${opts.verify} failed; every file is restored and nothing is committed`, { command: opts.verify });
    staged = true;
    git(opts.root, ['add', '--', ...files.filter((f) => existsSync(join(opts.root, f)))], opts.gitTimeoutMs);
    git(opts.root, ['commit', '-q', '-m', `chore(release): ${plan.tag}`], opts.gitTimeoutMs);
  } catch (err) {
    restore(opts.root, saved, staged, opts.gitTimeoutMs);
    throw err;
  }
  const tagArgs = ['tag', '-a', plan.tag, '-m', plan.tag];
  try {
    git(opts.root, tagArgs, opts.gitTimeoutMs);
  } catch (cause) {
    const command = ['git', ...tagArgs].join(' ');
    throw new LaunchwrightError('release.tag', `${command} failed after the commit chore(release): ${plan.tag}; fix the cause, then run ${command}`, { cause, context: { command } });
  }
}

/** Runs `lw release`. A dry run stops after the plan. */
export function runRelease(opts: ReleaseOptions): ReleaseResult {
  const plan = planRelease(opts);
  const pushCommand = ['git', 'push', '--atomic', plan.remote ?? opts.remote ?? 'origin', opts.base, `refs/tags/${plan.tag}`];
  for (const line of planLines(plan)) opts.out(line);
  if (opts.dryRun) return { plan, state: 'planned', pushCommand };
  apply(opts, plan);
  opts.out(`committed chore(release): ${plan.tag} and tagged ${plan.tag}`);
  if (!opts.push) {
    opts.out(`push with: ${pushCommand.join(' ')}`);
    return { plan, state: 'tagged', pushCommand };
  }
  const pushed = gitRun(opts.root, pushCommand.slice(1), opts.gitTimeoutMs);
  if (pushed.status !== 0) {
    fail('release.push', `${pushCommand.join(' ')} failed, so neither the branch nor the tag moved on the remote; the commit and the tag stay local: ${pushed.stderr.trim()}`, {
      command: pushCommand,
    });
  }
  opts.out(`pushed ${opts.base} and ${plan.tag}`);
  return { plan, state: 'pushed', pushCommand };
}
