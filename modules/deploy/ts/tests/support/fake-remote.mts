import { createHash } from 'node:crypto';
import type { GitResult, GitRunner } from '../../src/index.mts';

type GitObject = { type: 'blob'; data: string } | { type: 'tree'; entries: Record<string, string> } | { type: 'commit'; tree: string; parents: string[]; message: string };

const ok = (stdout = ''): GitResult => ({ code: 0, stdout, stderr: '' });
const fail = (stderr: string, code = 128): GitResult => ({ code, stdout: '', stderr });

function store(objects: Map<string, GitObject>, o: GitObject): string {
  const sha = createHash('sha1').update(JSON.stringify(o)).digest('hex');
  objects.set(sha, o);
  return sha;
}

/** Copies `sha` and every object it reaches from one object store to another. */
function copy(from: Map<string, GitObject>, to: Map<string, GitObject>, sha: string): void {
  const o = from.get(sha);
  if (o === undefined || to.has(sha)) return;
  to.set(sha, o);
  if (o.type === 'tree') for (const s of Object.values(o.entries)) copy(from, to, s);
  if (o.type === 'commit') for (const s of [o.tree, ...o.parents]) copy(from, to, s);
}

function reaches(objects: Map<string, GitObject>, from: string, target: string): boolean {
  if (from === target) return true;
  const o = objects.get(from);
  return o?.type === 'commit' && o.parents.some((p) => reaches(objects, p, target));
}

/**
 * The origin of the fake clones: refs and objects in memory. `denyPush` makes every push fail with
 * that stderr, as a token with read rights does. `beforePush` runs before a push lands, so a test
 * can move a ref in between, as a second runner does.
 */
export class FakeRemote {
  readonly objects = new Map<string, GitObject>();
  readonly refs = new Map<string, string>();
  denyPush: string | null = null;
  beforePush: ((ref: string) => void | Promise<void>) | null = null;

  /** A clone of this remote. A command it does not know, and a fetch outside `refs/lw/`, go to `fallback`. */
  clone(fallback?: GitRunner): FakeClone {
    return new FakeClone(this, fallback);
  }
}

/** A clone that answers the git commands of the run store with its own object store. `calls` holds each command line. */
export class FakeClone implements GitRunner {
  readonly objects = new Map<string, GitObject>();
  readonly calls: string[] = [];

  constructor(
    readonly remote: FakeRemote,
    private readonly fallback?: GitRunner,
  ) {}

  async git(argv: string[], input?: string): Promise<GitResult> {
    const args = [...argv];
    while (args[0] === '-c') args.splice(0, 2);
    this.calls.push(args.join(' '));
    const [verb, ...rest] = args;
    switch (verb) {
      case 'hash-object':
        return ok(`${store(this.objects, { type: 'blob', data: input ?? '' })}\n`);
      case 'mktree':
        return this.mktree(input ?? '');
      case 'commit-tree':
        return this.commitTree(rest);
      case 'push':
        return this.push(rest);
      case 'ls-remote':
        return ok(this.lsRemote(rest[1] as string));
      case 'fetch': {
        const refs = rest.filter((a) => !a.startsWith('-')).slice(1);
        if (refs.some((ref) => !ref.startsWith('refs/lw/')) && this.fallback) return this.fallback.git(argv, input);
        for (const ref of refs) {
          const sha = this.remote.refs.get(ref);
          if (sha === undefined) return fail(`fatal: couldn't find remote ref ${ref}\n`);
          copy(this.remote.objects, this.objects, sha);
        }
        return ok();
      }
      case 'cat-file':
        return this.catFile(rest[1] as string);
      case 'ls-tree':
        return this.lsTree(rest.at(-1) as string);
      case 'log':
        return this.body(rest.at(-1) as string);
      default:
        return this.fallback ? this.fallback.git(argv, input) : fail(`fake clone: no answer for ${args.join(' ')}`, 2);
    }
  }

  private mktree(input: string): GitResult {
    const entries: Record<string, string> = {};
    for (const line of input.split('\n').filter((l) => l !== '')) {
      const [meta, name] = line.split('\t') as [string, string];
      const sha = meta.split(' ')[2] as string;
      if (!this.objects.has(sha)) return fail(`fatal: entry '${name}' object ${sha} is unavailable\n`);
      entries[name] = sha;
    }
    return ok(`${store(this.objects, { type: 'tree', entries })}\n`);
  }

  private commitTree(rest: string[]): GitResult {
    const [tree, ...flags] = rest as [string, ...string[]];
    const parents: string[] = [];
    const messages: string[] = [];
    for (let i = 0; i < flags.length; i += 2) (flags[i] === '-p' ? parents : messages).push(flags[i + 1] as string);
    if (this.objects.get(tree)?.type !== 'tree') return fail(`fatal: ${tree} is not a valid 'tree' object\n`);
    if (parents.some((p) => !this.objects.has(p))) return fail('fatal: not a valid object name\n');
    return ok(`${store(this.objects, { type: 'commit', tree, parents, message: `${messages.join('\n\n')}\n` })}\n`);
  }

  /** Each refspec after the remote name, in order. A refused refspec stops the push. */
  private async push(rest: string[]): Promise<GitResult> {
    const lease = rest.find((a) => a.startsWith('--force-with-lease='))?.split('=')[1]?.split(':');
    if (this.remote.denyPush !== null) return fail(this.remote.denyPush);
    for (const refspec of rest.filter((a) => !a.startsWith('-')).slice(1)) {
      const [src, dst] = refspec.split(':') as [string, string];
      await this.remote.beforePush?.(dst);
      const current = this.remote.refs.get(dst);
      if (lease !== undefined && current !== lease[1]) return fail(` ! [rejected]        ${dst} (stale info)\n`, 1);
      if (src === '') {
        this.remote.refs.delete(dst);
        continue;
      }
      if (current !== undefined && lease === undefined && !reaches(this.objects, src, current)) return fail(` ! [rejected]        ${src} -> ${dst} (fetch first)\nerror: failed to push some refs\n`, 1);
      copy(this.objects, this.remote.objects, src);
      this.remote.refs.set(dst, src);
    }
    return ok();
  }

  /** The refs of the remote that `pattern` names: a full ref, or a prefix that ends in `*`. */
  private lsRemote(pattern: string): string {
    const match = pattern.endsWith('*') ? (ref: string) => ref.startsWith(pattern.slice(0, -1)) : (ref: string) => ref === pattern;
    return [...this.remote.refs]
      .filter(([ref]) => match(ref))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ref, sha]) => `${sha}\t${ref}\n`)
      .join('');
  }

  /** The object at `path` below the tree of commit `rev`, or undefined. */
  private at(rev: string, path: string): GitObject | undefined {
    const commit = this.objects.get(rev);
    let o = commit?.type === 'commit' ? this.objects.get(commit.tree) : undefined;
    for (const part of path.split('/')) {
      const sha = o?.type === 'tree' ? o.entries[part] : undefined;
      o = sha === undefined ? undefined : this.objects.get(sha);
    }
    return o;
  }

  /** `cat-file blob <sha>` or `cat-file blob <rev>:<path>`. */
  private catFile(spec: string): GitResult {
    if (!spec.includes(':')) {
      const o = this.objects.get(spec);
      return o?.type === 'blob' ? ok(o.data) : fail(`fatal: Not a valid object name ${spec}\n`);
    }
    const [rev, path] = spec.split(':') as [string, string];
    const blob = this.at(rev, path);
    return blob?.type === 'blob' ? ok(blob.data) : fail(`fatal: path '${path}' does not exist in '${rev}'\n`);
  }

  /** `ls-tree -r <commit>`: one line per blob, with its full path. */
  private lsTree(rev: string): GitResult {
    const commit = this.objects.get(rev);
    if (commit?.type !== 'commit') return fail(`fatal: not a tree object\n`);
    const lines: string[] = [];
    const walk = (treeSha: string, prefix: string): void => {
      const tree = this.objects.get(treeSha);
      if (tree?.type !== 'tree') return;
      for (const [name, sha] of Object.entries(tree.entries)) {
        if (this.objects.get(sha)?.type === 'tree') walk(sha, `${prefix}${name}/`);
        else lines.push(`100644 blob ${sha}\t${prefix}${name}\n`);
      }
    };
    walk(commit.tree, '');
    return ok(lines.join(''));
  }

  private body(rev: string): GitResult {
    const commit = this.objects.get(rev);
    if (commit?.type !== 'commit') return fail(`fatal: bad object ${rev}\n`);
    const at = commit.message.indexOf('\n\n');
    return ok(at === -1 ? '\n' : commit.message.slice(at + 2));
  }
}
