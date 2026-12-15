// The git calls of the git run store against one remote: refs, objects, fetch and push.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { storeError } from '../drivers/run-store/contract.mts';
import type { GitResult, GitRunner } from './commit-rule.mts';

// A CI runner has no git identity, and a signing setup must not stop commit-tree.
const COMMIT_CONFIG = ['-c', 'user.name=lw deploy', '-c', 'user.email=lw-deploy@localhost', '-c', 'commit.gpgSign=false'];

/** The stderr of git on one line, with the credentials of a remote URL masked. */
export function gitReason(r: GitResult): string {
  const text = r.stderr.split('\n').map((l) => l.trim()).filter((l) => l !== '').join(' ');
  return (text || `exit ${r.code}`).replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1***@');
}

/** A path of a tree to the sha of its blob. */
export type TreeFiles = Record<string, string>;

export class Origin {
  constructor(
    private readonly git: GitRunner,
    readonly remote: string,
  ) {}

  /** Runs git and returns stdout. Throws `deploy.run.git` on a non-zero exit. */
  async run(verb: string, args: string[], input?: string): Promise<string> {
    const r = await this.git.git(args, input);
    if (r.code !== 0) throw new LaunchwrightError('deploy.run.git', `git ${verb} failed: ${gitReason(r)}`, { context: { verb } });
    return r.stdout;
  }

  /**
   * The refs of the remote that match `pattern` (a full ref, or a prefix that ends in `*`), by
   * name. Throws `deploy.run.store` when the remote does not answer.
   */
  async refs(pattern: string): Promise<Map<string, string>> {
    const r = await this.git.git(['ls-remote', this.remote, pattern]);
    if (r.code !== 0) {
      throw storeError('git', `cannot read ${pattern} on ${this.remote}: ${gitReason(r)}. lw deploy run needs read and push rights on ${this.remote}.`, { context: { ref: pattern } });
    }
    const prefix = pattern.endsWith('*') ? pattern.slice(0, -1) : null;
    const found = new Map<string, string>();
    for (const line of r.stdout.split('\n')) {
      const [sha, ref] = line.split('\t');
      if (sha === undefined || ref === undefined) continue;
      if (prefix === null ? ref === pattern : ref.startsWith(prefix)) found.set(ref, sha);
    }
    return found;
  }

  /** The sha of `ref` on the remote, or null when the remote lacks it. */
  async tip(ref: string): Promise<string | null> {
    return (await this.refs(ref)).get(ref) ?? null;
  }

  /** Fetches the objects of `refs` into the local object store. */
  async fetchRefs(...refs: string[]): Promise<void> {
    if (refs.length === 0) return;
    await this.run('fetch', ['fetch', '--quiet', '--no-tags', this.remote, ...refs]);
  }

  /** Pushes refspecs in one push. A refusal is a result: the caller decides what it means. */
  push(refspecs: string[], lease?: { ref: string; sha: string }): Promise<GitResult> {
    return this.git.git(['push', '--quiet', ...(lease ? [`--force-with-lease=${lease.ref}:${lease.sha}`] : []), this.remote, ...refspecs]);
  }

  /** A new commit of `tree`. `body` becomes the message body. */
  async commit(tree: string, parent: string | null, title: string, body?: string): Promise<string> {
    const args = [...COMMIT_CONFIG, 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', title, ...(body === undefined ? [] : ['-m', body])];
    return (await this.run('commit-tree', args)).trim();
  }

  /** Writes `content` to the local object store and returns the sha of its blob. */
  async blob(content: string): Promise<string> {
    return (await this.run('hash-object', ['hash-object', '-w', '--stdin'], content)).trim();
  }

  /** The text of the blob `sha`. */
  async text(sha: string): Promise<string> {
    return this.run('cat-file', ['cat-file', 'blob', sha]);
  }

  /** A tree that holds `files` (name to content), written to the local object store. */
  async tree(files: Record<string, string>): Promise<string> {
    const blobs: TreeFiles = {};
    for (const [name, content] of Object.entries(files)) blobs[name] = await this.blob(content);
    return this.treeOf(blobs);
  }

  /** A tree of blobs by path. A path with `/` makes a subtree for each folder. */
  async treeOf(files: TreeFiles): Promise<string> {
    const folders = new Map<string, TreeFiles>();
    let entries = '';
    for (const [path, sha] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
      const at = path.indexOf('/');
      if (at < 0) {
        entries += `100644 blob ${sha}\t${path}\n`;
        continue;
      }
      const folder = path.slice(0, at);
      folders.set(folder, { ...(folders.get(folder) ?? {}), [path.slice(at + 1)]: sha });
    }
    for (const [folder, inner] of folders) entries += `040000 tree ${await this.treeOf(inner)}\t${folder}\n`;
    return (await this.run('mktree', ['mktree'], entries)).trim();
  }

  /** Every blob of the tree of commit `sha`, by path. The objects must be in the local store. */
  async files(sha: string): Promise<TreeFiles> {
    const out = await this.run('ls-tree', ['ls-tree', '-r', sha]);
    const files: TreeFiles = {};
    for (const line of out.split('\n').filter((l) => l !== '')) {
      const [meta, path] = line.split('\t') as [string, string];
      const [, type, blob] = meta.split(' ');
      if (type === 'blob' && blob !== undefined) files[path] = blob;
    }
    return files;
  }
}
