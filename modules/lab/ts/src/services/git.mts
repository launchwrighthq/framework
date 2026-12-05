import { LaunchwrightError } from '@launchwrighthq/kernel';
import { runProcess } from './process.mts';

/** The git facts that the lab reads. Tests pass a fake; the services default to `gitCli`. */
export interface LabGit {
  /** The UTC ISO time of the newest commit that changed `path`, or null when no commit did. */
  lastChange(root: string, path: string): Promise<string | null>;
  /** True when `ref` names a commit. */
  resolves(root: string, ref: string): Promise<boolean>;
  /** The tracked files under `path`, relative to `root`. */
  tracked(root: string, path: string): Promise<string[]>;
}

async function git(root: string, args: string[]): Promise<string> {
  const out = await runProcess('git', args, root);
  if (out.code !== 0) {
    throw new LaunchwrightError('lab.git', `git ${args[0]} failed in ${root}: ${out.stderr.trim()}`, { context: { root, args, code: out.code } });
  }
  return out.stdout;
}

export const gitCli: LabGit = {
  async lastChange(root, path) {
    const time = (await git(root, ['log', '-1', '--format=%cI', '--', path])).trim();
    return time === '' ? null : new Date(time).toISOString();
  },
  async resolves(root, ref) {
    const out = await runProcess('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root);
    return out.code === 0;
  },
  async tracked(root, path) {
    return (await git(root, ['ls-files', '-z', '--', path])).split('\0').filter((file) => file !== '');
  },
};
