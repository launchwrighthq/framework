// Conventional commits and the bump rules of `lw release`.
import { LaunchwrightError, SEMVER } from '@launchwrighthq/kernel';
import { compareVersions } from '@launchwrighthq/kernel/text';
import { git } from './git.mts';

export interface Commit {
  sha: string;
  /** The conventional type, such as `feat`, or null for a subject in another form. */
  type: string | null;
  scope: string | null;
  /** A `!` after the type or scope, or a `BREAKING CHANGE:` footer. */
  breaking: boolean;
  /** A `BREAKING CHANGE:` footer with no `!` in the subject. */
  unmarked: boolean;
  /** The subject without its type and scope. */
  description: string;
}

export type Bump = 'major' | 'minor' | 'patch';

const HEADER = /^([a-zA-Z]+)(?:\(([^()]+)\))?(!)?: (.+)$/;
const FOOTER = /^BREAKING[ -]CHANGE: /m;

/** Parses a commit subject and body. */
export function parseCommit(sha: string, subject: string, body = ''): Commit {
  const match = HEADER.exec(subject.trim());
  const footer = FOOTER.test(body);
  if (match === null) return { sha, type: null, scope: null, breaking: footer, unmarked: footer, description: subject.trim() };
  return {
    sha,
    type: (match[1] as string).toLowerCase(),
    scope: match[2]?.trim() ?? null,
    breaking: match[3] === '!' || footer,
    unmarked: footer && match[3] !== '!',
    description: (match[4] as string).trim(),
  };
}

const FIELD = '\x1f';
const RECORD = '\x1e';

/** The last tag `v<semver>` that HEAD reaches, or null. */
export function lastReleaseTag(root: string, timeoutMs?: number): string | null {
  const tags = git(root, ['tag', '--merged', 'HEAD', '--list', 'v*', '--sort=-v:refname'], timeoutMs).split('\n');
  return tags.find((t) => SEMVER.test(t.slice(1))) ?? null;
}

/** The commits after `since` (a tag, or null for the whole history), newest first, merges left out. */
export function commitsSince(root: string, since: string | null, timeoutMs?: number): Commit[] {
  const range = since === null ? 'HEAD' : `${since}..HEAD`;
  const text = git(root, ['log', '--no-merges', `--format=%H${FIELD}%s${FIELD}%b${RECORD}`, range], timeoutMs);
  return text
    .split(RECORD)
    .map((r) => r.replace(/^\n+/, ''))
    .filter((r) => r !== '')
    .map((r) => {
      const [sha, subject, body] = r.split(FIELD);
      return parseCommit(sha as string, subject ?? '', body ?? '');
    });
}

interface Parts {
  major: number;
  minor: number;
  patch: number;
  pre: string | null;
}

function parts(version: string): Parts {
  const m = SEMVER.exec(version);
  if (m === null) throw new LaunchwrightError('release.version.invalid', `${version} is not a semver MAJOR.MINOR.PATCH[-pre]`, { context: { version } });
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null };
}

/** Semver order: negative when `a` is older than `b`. The kernel helper, kept under its public name. */
export { compareVersions };

/** The version after `bump`. A pre-release moves to its own release when the bump allows it. */
export function bumpVersion(version: string, bump: Bump): string {
  const { major, minor, patch, pre } = parts(version);
  if (bump === 'major') return pre !== null && minor === 0 && patch === 0 ? `${major}.0.0` : `${major + 1}.0.0`;
  if (bump === 'minor') return pre !== null && patch === 0 ? `${major}.${minor}.0` : `${major}.${minor + 1}.0`;
  return pre !== null ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch + 1}`;
}

export interface BumpProposal {
  bump: Bump;
  /** Why: the commit that decided it. */
  reason: string;
}

/**
 * The bump of the commits since the last tag. At 1.x and later: a breaking change gives major, a
 * `feat` gives minor, the rest gives patch. At 0.x a breaking change gives minor.
 */
export function proposeBump(commits: Commit[], version: string): BumpProposal {
  const short = (c: Commit): string => c.sha.slice(0, 7);
  const zero = parts(version).major === 0;
  const breaking = commits.find((c) => c.breaking);
  if (breaking) return { bump: zero ? 'minor' : 'major', reason: `breaking change ${short(breaking)}${zero ? ' at 0.x' : ''}` };
  const feat = commits.find((c) => c.type === 'feat');
  if (feat) return { bump: 'minor', reason: `feat ${short(feat)}` };
  return { bump: 'patch', reason: 'no feat and no breaking change' };
}

export interface NextVersion {
  version: string;
  bump: Bump | 'explicit';
  reason: string;
}

/**
 * The new version: `arg` names a bump (`patch`, `minor`, `major`) or a version, else the commits
 * decide. Throws `release.bump` for another word, or a version that is not newer than `current`.
 */
export function nextVersion(current: string, commits: Commit[], arg?: string): NextVersion {
  if (arg === undefined) {
    const proposal = proposeBump(commits, current);
    return { version: bumpVersion(current, proposal.bump), bump: proposal.bump, reason: proposal.reason };
  }
  if (arg === 'patch' || arg === 'minor' || arg === 'major') return { version: bumpVersion(current, arg), bump: arg, reason: 'named by the argument' };
  const version = arg.replace(/^v/, '');
  if (!SEMVER.test(version)) throw new LaunchwrightError('release.bump', `the bump is patch, minor, major or a version X.Y.Z, not ${arg}`, { context: { arg } });
  if (compareVersions(version, current) <= 0) throw new LaunchwrightError('release.bump', `version ${version} is not newer than ${current}`, { context: { arg, current } });
  return { version, bump: 'explicit', reason: 'named by the argument' };
}
