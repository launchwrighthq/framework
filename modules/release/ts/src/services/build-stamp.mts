// The stamp of a build from the checkout: `lw version`.
import { DEV_RELEASE, LaunchwrightError, RELEASE_ID, readVersionFile, type Stamp, STAMP_VARS } from '@launchwrighthq/kernel';
import { dirtyPaths, gitRun } from './git.mts';

export interface BuildStampOptions {
  /** The project root: it holds `VERSION`. */
  root: string;
  /** True on a CI runner (`CI=true`). CI refuses a shallow clone and a dirty tree. */
  ci: boolean;
  /** The build time. */
  now: Date;
}

/** The release id of a commit: `<commit count>-<first 7 hex of the sha>`. */
export function releaseId(count: number, commit: string): string {
  const id = `${count}-${commit.slice(0, 7)}`;
  if (!RELEASE_ID.test(id)) throw new LaunchwrightError('release.stamp.id', `release id ${id} does not match ${RELEASE_ID.source}`, { context: { count, commit } });
  return id;
}

function headCommit(root: string): string | null {
  const result = gitRun(root, ['rev-parse', '--verify', '-q', 'HEAD']);
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * The stamp of the checkout at `root`. The release id is `<git rev-list --count HEAD>-<sha7>`.
 * Outside CI, a shallow clone or a dirty tree gives release `dev`, and a folder with no commit gives
 * release `dev` and commit null. In CI they throw `release.stamp.shallow`, `release.stamp.dirty` and
 * `release.stamp.git`. A bad `VERSION` throws `release.version.file`.
 */
export function buildStamp(opts: BuildStampOptions): Stamp {
  const version = readVersionFile(opts.root);
  const builtAt = opts.now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const commit = headCommit(opts.root);
  if (commit === null) {
    if (opts.ci) throw new LaunchwrightError('release.stamp.git', `${opts.root} is not a git checkout with a commit; a CI build needs one`, { context: { root: opts.root } });
    return { version, release: DEV_RELEASE, commit: null, builtAt };
  }
  const local = { version, release: DEV_RELEASE, commit, builtAt };
  if (gitRun(opts.root, ['rev-parse', '--is-shallow-repository']).stdout.trim() === 'true') {
    if (!opts.ci) return local;
    throw new LaunchwrightError('release.stamp.shallow', 'the checkout is a shallow clone, so the commit count is wrong; check out with fetch-depth: 0', { context: { root: opts.root } });
  }
  const dirty = dirtyPaths(opts.root);
  if (dirty.length > 0) {
    if (!opts.ci) return local;
    throw new LaunchwrightError('release.stamp.dirty', `the tree has changes, so the build is not commit ${commit.slice(0, 7)}: ${dirty.slice(0, 5).join(', ')}`, {
      context: { root: opts.root, paths: dirty },
    });
  }
  const count = Number(gitRun(opts.root, ['rev-list', '--count', 'HEAD']).stdout.trim());
  return { version, release: releaseId(count, commit), commit, builtAt };
}

/** The stamp as `lw version` prints it: one `<label> <value>` line per field. */
export function stampLines(stamp: Stamp): string[] {
  return [`version  ${stamp.version}`, `release  ${stamp.release}`, `commit   ${stamp.commit ?? 'none'}`, `built    ${stamp.builtAt}`];
}

/** The stamp as `KEY=value` lines for `$GITHUB_ENV`. A null commit gives an empty value. */
export function stampEnvLines(stamp: Stamp): string[] {
  return [
    `${STAMP_VARS.version}=${stamp.version}`,
    `${STAMP_VARS.release}=${stamp.release}`,
    `${STAMP_VARS.commit}=${stamp.commit ?? ''}`,
    `${STAMP_VARS.builtAt}=${stamp.builtAt}`,
  ];
}
