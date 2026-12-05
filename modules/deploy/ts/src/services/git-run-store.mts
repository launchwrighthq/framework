// The lock and the log of `lw deploy run` as refs on origin: a laptop and every CI runner reach them.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { GitResult, GitRunner } from './commit-rule.mts';
import type { LockHolder, RunLock, RunLog, RunRecord, RunStore } from './run-record.mts';

/** The one file of the log ref: a JSON record per line, oldest first. */
export const RUN_LOG_FILE = 'runs.jsonl';

/** `refs/lw/deploy/<environment>/lock` or `refs/lw/deploy/<environment>/log`. */
export function runRef(environment: string, kind: 'lock' | 'log'): string {
  return `refs/lw/deploy/${environment}/${kind}`;
}

// A CI runner has no git identity, and a signing setup must not stop commit-tree.
const COMMIT_CONFIG = ['-c', 'user.name=lw deploy', '-c', 'user.email=lw-deploy@localhost', '-c', 'commit.gpgSign=false'];

/** The stderr of git on one line, with the credentials of a remote URL masked. */
function reason(r: GitResult): string {
  const text = r.stderr.split('\n').map((l) => l.trim()).filter((l) => l !== '').join(' ');
  return (text || `exit ${r.code}`).replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1***@');
}

/** The git calls of the store against one remote. */
class Origin {
  constructor(
    private readonly git: GitRunner,
    readonly remote: string,
  ) {}

  /** Runs git and returns stdout. Throws `deploy.run.git` on a non-zero exit. */
  async run(verb: string, args: string[], input?: string): Promise<string> {
    const r = await this.git.git(args, input);
    if (r.code !== 0) throw new LaunchwrightError('deploy.run.git', `git ${verb} failed: ${reason(r)}`, { context: { verb } });
    return r.stdout;
  }

  /** The sha of `ref` on the remote, or null when the remote lacks it. */
  async tip(ref: string): Promise<string | null> {
    const r = await this.git.git(['ls-remote', this.remote, ref]);
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.run.origin', `cannot read ${ref} on ${this.remote}: ${reason(r)}. lw deploy run needs read and push rights on ${this.remote}.`, { context: { ref } });
    }
    const line = r.stdout.split('\n').find((l) => l.split('\t')[1] === ref);
    return line === undefined ? null : (line.split('\t')[0] as string);
  }

  async fetch(ref: string): Promise<void> {
    await this.run('fetch', ['fetch', '--quiet', '--no-tags', this.remote, ref]);
  }

  /** Pushes one refspec. A refusal is a result: the caller decides what it means. */
  push(refspec: string, lease?: { ref: string; sha: string }): Promise<GitResult> {
    return this.git.git(['push', '--quiet', ...(lease ? [`--force-with-lease=${lease.ref}:${lease.sha}`] : []), this.remote, refspec]);
  }

  /** A new commit of `tree`. `body` becomes the message body. */
  async commit(tree: string, parent: string | null, title: string, body?: string): Promise<string> {
    const args = [...COMMIT_CONFIG, 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', title, ...(body === undefined ? [] : ['-m', body])];
    return (await this.run('commit-tree', args)).trim();
  }

  /** A tree that holds `files` (name to content), written to the local object store. */
  async tree(files: Record<string, string>): Promise<string> {
    let entries = '';
    for (const [name, content] of Object.entries(files)) {
      const blob = (await this.run('hash-object', ['hash-object', '-w', '--stdin'], content)).trim();
      entries += `100644 blob ${blob}\t${name}\n`;
    }
    return (await this.run('mktree', ['mktree'], entries)).trim();
  }
}

/** One run per environment, held by a commit at `refs/lw/deploy/<environment>/lock` on origin. */
class GitRunLock implements RunLock {
  constructor(private readonly origin: Origin) {}

  async acquire(environment: string, holder: LockHolder): Promise<void> {
    const ref = runRef(environment, 'lock');
    const sha = await this.origin.commit(await this.origin.tree({}), null, `lw deploy lock ${environment}`, JSON.stringify(holder));
    // The lock commit has no parent, so the push never moves an existing ref: it only creates one.
    const pushed = await this.origin.push(`${sha}:${ref}`);
    if (pushed.code === 0) return;
    const tip = await this.origin.tip(ref);
    if (tip === null) {
      throw new LaunchwrightError('deploy.run.origin', `cannot push the lock ${ref} to ${this.origin.remote}: ${reason(pushed)}. lw deploy run --apply needs push rights on ${this.origin.remote} (contents: write in CI).`, {
        context: { environment, ref },
      });
    }
    const held = await this.holder(ref, tip);
    throw new LaunchwrightError('deploy.run.locked', `environment ${environment} is locked by run ${held.run} on ${held.host} since ${held.startedAt}. Wait for it, or pass --break-lock when it is stale.`, {
      context: { environment, ...held },
    });
  }

  async release(environment: string, run: string): Promise<void> {
    const ref = runRef(environment, 'lock');
    const tip = await this.origin.tip(ref);
    if (tip === null || (await this.holder(ref, tip)).run !== run) return;
    await this.remove(ref, tip);
  }

  async break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null> {
    const ref = runRef(environment, 'lock');
    const tip = await this.origin.tip(ref);
    if (tip === null) return null;
    const held = await this.holder(ref, tip);
    if (now.getTime() - Date.parse(held.startedAt) < olderThanMs) {
      throw new LaunchwrightError('deploy.run.lock-young', `the lock of ${environment} by run ${held.run} is younger than ${olderThanMs / 60_000} minutes`, { context: { environment, ...held } });
    }
    await this.remove(ref, tip);
    return held;
  }

  /** Deletes `ref` only while it still points at `tip`, so the lock of a newer run stays. */
  private async remove(ref: string, tip: string): Promise<void> {
    const r = await this.origin.push(`:${ref}`, { ref, sha: tip });
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.run.unlock', `cannot delete the lock ${ref} on ${this.origin.remote}: ${reason(r)}. Delete it with git push ${this.origin.remote} :${ref}.`, { context: { ref } });
    }
  }

  private async holder(ref: string, tip: string): Promise<LockHolder> {
    await this.origin.fetch(ref);
    const body = await this.origin.run('log', ['log', '-1', '--format=%b', tip]);
    try {
      const h = JSON.parse(body) as Record<string, unknown>;
      if ([h.run, h.host, h.commit, h.startedAt].every((v) => typeof v === 'string')) return h as unknown as LockHolder;
    } catch (cause) {
      throw lockUnreadable(ref, tip, cause);
    }
    throw lockUnreadable(ref, tip);
  }
}

function lockUnreadable(ref: string, tip: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('deploy.run.lock-read', `the lock ${ref} (${tip.slice(0, 12)}) holds no run, host, commit and start time. Delete it with git push origin :${ref}.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { ref, tip },
  });
}

/** The records of an environment in the file of `refs/lw/deploy/<environment>/log` on origin. */
class GitRunLog implements RunLog {
  constructor(private readonly origin: Origin) {}

  async append(environment: string, record: RunRecord): Promise<void> {
    const ref = runRef(environment, 'log');
    let refused: GitResult | undefined;
    let seen: string | null | undefined;
    // One retry: another run appended between the read and the push.
    for (let attempt = 0; attempt < 2; attempt++) {
      const tip = await this.origin.tip(ref);
      if (refused !== undefined && tip === seen) break;
      const text = `${await this.text(ref, tip)}${JSON.stringify(record)}\n`;
      const commit = await this.origin.commit(await this.origin.tree({ [RUN_LOG_FILE]: text }), tip, `lw deploy run ${record.run}`);
      const pushed = await this.origin.push(`${commit}:${ref}`);
      if (pushed.code === 0) return;
      refused = pushed;
      seen = tip;
    }
    throw new LaunchwrightError('deploy.run.log', `cannot append run ${record.run} to ${ref} on ${this.origin.remote}: ${reason(refused as GitResult)}`, {
      context: { environment, ref, run: record.run },
    });
  }

  async read(environment: string): Promise<RunRecord[]> {
    const ref = runRef(environment, 'log');
    const lines = (await this.text(ref, await this.origin.tip(ref))).split('\n').filter((l) => l.trim() !== '');
    return lines.map((line, i) => {
      try {
        return JSON.parse(line) as RunRecord;
      } catch (cause) {
        throw new LaunchwrightError('deploy.run.log-read', `line ${i + 1} of ${RUN_LOG_FILE} in ${ref} is not JSON`, { cause, context: { ref, line: i + 1 } });
      }
    });
  }

  private async text(ref: string, tip: string | null): Promise<string> {
    if (tip === null) return '';
    await this.origin.fetch(ref);
    return this.origin.run('cat-file', ['cat-file', 'blob', `${tip}:${RUN_LOG_FILE}`]);
  }
}

/** The default store of `lw deploy run`: the lock and log refs on `remote` of the project repository. */
export function gitRunStore(git: GitRunner, remote = 'origin'): RunStore {
  const origin = new Origin(git, remote);
  return { lock: new GitRunLock(origin), log: new GitRunLog(origin) };
}
