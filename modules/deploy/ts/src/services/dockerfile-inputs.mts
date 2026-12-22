// What an image takes from its Dockerfile at a commit: the copied paths, which are inputs of its tag, and the layer findings.
import { posix } from 'node:path';
import { dockerCopies, dockerLayerFindings, withAppPath } from '@launchwrighthq/kernel';
import { type CommitPaths, commitPaths, matchPaths, type ReachedPath, reachPath } from './commit-paths.mts';
import type { CommitTree } from './commit-tree.mts';

/** The files that a kernel app reads at boot. A copy of the whole repository takes them as inputs. */
export const BOOT_INPUTS: readonly string[] = ['launchwright.config.ts', 'env.toml', 'tsconfig.base.json', 'contracts'];

/** Where an image builds. */
export interface DockerfileLocation {
  /** The Dockerfile, a path in the repository. */
  dockerfile: string;
  /** The build context, a folder of the repository. */
  context: string;
  /** The value of the build arg `LW_APP_PATH`. */
  appPath: string;
}

/**
 * Why a source gives no complete input: a name that only the build knows (`unknown`), no such file
 * in the commit (`missing`), or a link that leaves the repository (`outside`).
 */
export type UnreadReason = 'unknown' | 'missing' | 'outside';

/** The sources of one Dockerfile line that give no complete input, for one reason. */
export interface UnreadCopy {
  line: number;
  sources: string[];
  reason: UnreadReason;
}

export interface DockerfileInputs {
  /** The copied files and folders, each with a `/` at the end, so `pathMatches` never reads a character of the path as a glob. */
  inputs: string[];
  unread: UnreadCopy[];
}

const REMOTE = /^(?:[a-z][a-z\d+.-]*:\/\/|git@)/i;
const REASONS: Readonly<Record<UnreadReason, string>> = {
  unknown: 'a build variable, a URL or a wrong glob is no input of the image tag',
  missing: 'the commit holds no such file',
  outside: 'its link leaves the repository, so the target is no input of the image tag',
};

/** A path from the repository root, or '' for the root. */
function fromRoot(context: string, path: string): string {
  return posix.join('/', context, path).replace(/^\/+|\/+$/g, '');
}

/** What one `COPY` source matches at the commit, or undefined when it cannot be read. The whole repository gives `BOOT_INPUTS`. */
function sourcePaths(commit: CommitPaths, where: DockerfileLocation, source: string): ReachedPath[] | undefined {
  const named = withAppPath(source, where.appPath);
  if (REMOTE.test(named) || named.includes('$')) return undefined;
  return matchPaths(commit, fromRoot(where.context, named))?.flatMap((match) => {
    if (match.target !== '') return [match];
    const boot = BOOT_INPUTS.map((file) => reachPath(commit, file)).filter((file) => file.target !== undefined || file.links.length > 0);
    return boot.map((file) => ({ ...file, links: [...match.links, ...file.links] }));
  });
}

/** True for `.npmr[c]`: the form of one path that the project need not have. */
function mayBeAbsent(source: string): boolean {
  const plain = source.replace(/\[([^\]!^-])\]/g, '$1');
  return plain !== source && !/[*?[\\]/.test(plain);
}

/** Why `source` gives no complete input, or undefined for a complete one. */
function unreadReason(where: DockerfileLocation, source: string, found: readonly ReachedPath[] | undefined): UnreadReason | undefined {
  if (found === undefined) return 'unknown';
  if (found.some((match) => match.outside)) return 'outside';
  if (found.some((match) => match.target === undefined)) return 'missing';
  // A copy of the whole repository is complete also when the project has no boot file.
  const whole = fromRoot(where.context, withAppPath(source, where.appPath)) === '';
  return found.length === 0 && !whole && !mayBeAbsent(source) ? 'missing' : undefined;
}

/**
 * The paths of the commit that the `COPY` and `ADD` lines of a Dockerfile name, with no line that
 * has `--from`. Docker copies the target of a named link, so the link and its target are both
 * inputs. A copy of the whole repository gives `BOOT_INPUTS`, not every file. A Dockerfile that the
 * commit lacks gives nothing: `appInputs` and `extraInputs` refuse it.
 */
export async function dockerfileInputs(tree: CommitTree, where: DockerfileLocation): Promise<DockerfileInputs> {
  if (!tree.files.has(where.dockerfile)) return { inputs: [], unread: [] };
  const commit = await commitPaths(tree);
  const inputs = new Set<string>();
  const unread: UnreadCopy[] = [];
  for (const copy of dockerCopies(await tree.read(where.dockerfile))) {
    if (copy.from !== undefined) continue;
    const failed = new Map<UnreadReason, string[]>();
    for (const source of copy.sources) {
      const found = sourcePaths(commit, where, source);
      for (const { links, target } of found ?? []) for (const path of target === undefined ? links : [...links, target]) inputs.add(`${path}/`);
      const reason = unreadReason(where, source, found);
      if (reason !== undefined) failed.set(reason, [...(failed.get(reason) ?? []), source]);
    }
    for (const [reason, sources] of failed) unread.push({ line: copy.line, sources, reason });
  }
  return { inputs: [...inputs], unread };
}

/** One log line for each Dockerfile line and reason with a source that gives no complete input. */
export function unreadNotes(dockerfile: string, unread: readonly UnreadCopy[]): string[] {
  return unread.map((u) => `${dockerfile} line ${u.line} copies ${u.sources.join(', ')}: ${REASONS[u.reason]}`);
}

/** One log line for each layer finding of a Dockerfile that no `lw-allow` comment turns off. */
export async function layerNotes(tree: CommitTree, where: DockerfileLocation): Promise<string[]> {
  if (!tree.files.has(where.dockerfile)) return [];
  const commit = await commitPaths(tree);
  const root = `/${fromRoot(where.context, '')}`;
  const matches = (source: string): Array<{ path: string; folder: boolean }> =>
    (sourcePaths(commit, where, source) ?? []).flatMap(({ path, target }) => (target === undefined ? [] : [{ path: posix.relative(root, `/${path}`), folder: !commit.files.has(target) }]));
  return dockerLayerFindings(await tree.read(where.dockerfile), { matches, appPath: where.appPath })
    .filter((f) => f.allowed === undefined)
    .map((f) => `${where.dockerfile} ${f.rule}: ${f.message}`);
}
