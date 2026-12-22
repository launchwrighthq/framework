// The files of one commit, read from git objects, so a file outside the commit changes nothing.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { GitRunner } from './commit-rule.mts';
import { failureLine } from './process-runner.mts';

export interface CommitTree {
  commit: string;
  /** Each file path of the commit and its git object id. */
  files: ReadonlyMap<string, string>;
  /** The paths of `files` that are symbolic links. `read` gives the target of such a path. Absent: none. */
  links?: ReadonlySet<string>;
  /** The text of a file at the commit. Throws `deploy.images.read` for a path the commit lacks. */
  read(path: string): Promise<string>;
}

/** The file mode that git gives a symbolic link. */
const LINK_MODE = '120000';

/** The tree of `commit`, by `git ls-tree`. Throws `deploy.images.tree`. */
export async function commitTree(git: GitRunner, commit: string): Promise<CommitTree> {
  const r = await git.git(['ls-tree', '-r', '-z', '--full-tree', commit]);
  if (r.code !== 0) throw new LaunchwrightError('deploy.images.tree', `cannot list the files of commit ${commit.slice(0, 12)}: ${failureLine(r)}`, { context: { commit } });
  const files = new Map<string, string>();
  const links = new Set<string>();
  for (const rec of r.stdout.split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    // `<mode> <type> <object id>\t<path>`
    const [mode, , oid] = rec.slice(0, tab).split(' ');
    const path = rec.slice(tab + 1);
    if (oid !== undefined) files.set(path, oid);
    if (mode === LINK_MODE) links.add(path);
  }
  const cache = new Map<string, Promise<string>>();
  const load = async (path: string): Promise<string> => {
    if (!files.has(path)) throw new LaunchwrightError('deploy.images.read', `commit ${commit.slice(0, 12)} has no file ${path}`, { context: { commit, path } });
    const shown = await git.git(['show', `${commit}:${path}`]);
    if (shown.code !== 0) throw new LaunchwrightError('deploy.images.read', `cannot read ${path} at commit ${commit.slice(0, 12)}: ${failureLine(shown)}`, { context: { commit, path } });
    return shown.stdout;
  };
  return {
    commit,
    files,
    links,
    read(path) {
      let text = cache.get(path);
      if (text === undefined) {
        text = load(path);
        cache.set(path, text);
      }
      return text;
    },
  };
}
