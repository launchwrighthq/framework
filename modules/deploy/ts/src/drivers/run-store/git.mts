// The run store as refs on a git remote: a laptop and every CI runner reach the same refs.
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { GitResult, GitRunner } from '../../services/commit-rule.mts';
import { gitReason, Origin, type TreeFiles } from '../../services/git-origin.mts';
import { type LockHolder, newestRuns, type RunRecord } from '../../services/run-record.mts';
import { lockedError, parseRecord, refuseYoungLock, RUN_STORE_SPEC_VERSION, type RunLock, type RunLog, type RunStore, storeError, storeName } from './contract.mts';

/** The one file of the log ref: a JSON record per line, oldest first. */
export const RUN_LOG_FILE = 'runs.jsonl';
/** The live record in the tree of a run ref. Step logs sit beside it in `logs/<step>.log`. */
export const RUN_RECORD_FILE = 'run.json';

export const gitRunStoreConfig = z.strictObject({
  /** The remote that holds the refs. */
  remote: z.string().min(1).default('origin'),
});

/** `refs/lw/deploy/<environment>/lock` or `refs/lw/deploy/<environment>/log`. */
export function runRef(environment: string, kind: 'lock' | 'log'): string {
  return `refs/lw/deploy/${environment}/${kind}`;
}

/** `refs/lw/deploy/<environment>/runs/<run>`: the live record and the step logs of one run. */
export function runRecordRef(environment: string, run: string): string {
  return `refs/lw/deploy/${environment}/runs/${run}`;
}

const stepLogPath = (step: string): string => `logs/${step}.log`;

/** The run refs of the environment among `refs`, newest run id first. */
function runRefsOf(refs: Map<string, string>, environment: string): Map<string, string> {
  const prefix = runRecordRef(storeName('environment', environment), '');
  return new Map([...refs].filter(([ref]) => ref.startsWith(prefix)).sort(([a], [b]) => b.localeCompare(a)));
}

/** One run per environment, held by a commit at `refs/lw/deploy/<environment>/lock` on the remote. */
class GitRunLock implements RunLock {
  constructor(private readonly origin: Origin) {}

  async acquire(environment: string, holder: LockHolder): Promise<void> {
    const ref = runRef(storeName('environment', environment), 'lock');
    const sha = await this.origin.commit(await this.origin.tree({}), null, `lw deploy lock ${environment}`, JSON.stringify(holder));
    // The lock commit has no parent, so the push never moves an existing ref: it only creates one.
    const pushed = await this.origin.push([`${sha}:${ref}`]);
    if (pushed.code === 0) return;
    const tip = await this.origin.tip(ref);
    if (tip === null) {
      throw storeError('git', `cannot push the lock ${ref} to ${this.origin.remote}: ${gitReason(pushed)}. lw deploy run --apply needs push rights on ${this.origin.remote} (contents: write in CI).`, {
        context: { environment, ref },
      });
    }
    throw lockedError(environment, await this.holder(ref, tip));
  }

  async release(environment: string, run: string): Promise<void> {
    const ref = runRef(storeName('environment', environment), 'lock');
    const tip = await this.origin.tip(ref);
    if (tip === null || (await this.holder(ref, tip)).run !== run) return;
    await this.remove(ref, tip);
  }

  async break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null> {
    const ref = runRef(storeName('environment', environment), 'lock');
    const tip = await this.origin.tip(ref);
    if (tip === null) return null;
    const held = await this.holder(ref, tip);
    refuseYoungLock(environment, held, olderThanMs, now);
    await this.remove(ref, tip);
    return held;
  }

  /** Deletes `ref` only while it still points at `tip`, so the lock of a newer run stays. */
  private async remove(ref: string, tip: string): Promise<void> {
    const r = await this.origin.push([`:${ref}`], { ref, sha: tip });
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.run.unlock', `cannot delete the lock ${ref} on ${this.origin.remote}: ${gitReason(r)}. Delete it with git push ${this.origin.remote} :${ref}.`, { context: { ref } });
    }
  }

  private async holder(ref: string, tip: string): Promise<LockHolder> {
    await this.origin.fetchRefs(ref);
    const body = await this.origin.run('log', ['log', '-1', '--format=%b', tip]);
    try {
      const h = JSON.parse(body) as Record<string, unknown>;
      if ([h.run, h.host, h.commit, h.startedAt].every((v) => typeof v === 'string')) return h as unknown as LockHolder;
    } catch (cause) {
      throw lockUnreadable(ref, tip, this.origin.remote, cause);
    }
    throw lockUnreadable(ref, tip, this.origin.remote);
  }
}

function lockUnreadable(ref: string, tip: string, remote: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('deploy.run.lock-read', `the lock ${ref} (${tip.slice(0, 12)}) holds no run, host, commit and start time. Delete it with git push ${remote} :${ref}.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { ref, tip },
  });
}

/** The final records of an environment in the file of `refs/lw/deploy/<environment>/log` on the remote. */
class GitRunLog implements RunLog {
  constructor(private readonly origin: Origin) {}

  async append(environment: string, record: RunRecord): Promise<void> {
    const ref = runRef(storeName('environment', environment), 'log');
    let refused: GitResult | undefined;
    let seen: string | null | undefined;
    // One retry: another run appended between the read and the push.
    for (let attempt = 0; attempt < 2; attempt++) {
      const tip = await this.origin.tip(ref);
      if (refused !== undefined && tip === seen) break;
      const text = `${await this.text(ref, tip)}${JSON.stringify(record)}\n`;
      const commit = await this.origin.commit(await this.origin.tree({ [RUN_LOG_FILE]: text }), tip, `lw deploy run ${record.run}`);
      const pushed = await this.origin.push([`${commit}:${ref}`]);
      if (pushed.code === 0) return;
      refused = pushed;
      seen = tip;
    }
    throw new LaunchwrightError('deploy.run.log', `cannot append run ${record.run} to ${ref} on ${this.origin.remote}: ${gitReason(refused as GitResult)}`, {
      context: { environment, ref, run: record.run },
    });
  }

  async read(environment: string): Promise<RunRecord[]> {
    const ref = runRef(storeName('environment', environment), 'log');
    const tip = await this.origin.tip(ref);
    if (tip !== null) await this.origin.fetchRefs(ref);
    return this.recordsAt(ref, tip);
  }

  /** The records of the log at `tip`, which the local object store already holds. */
  async recordsAt(ref: string, tip: string | null): Promise<RunRecord[]> {
    const lines = (await this.textAt(tip)).split('\n').filter((l) => l.trim() !== '');
    return lines.map((line, i) => {
      try {
        return JSON.parse(line) as RunRecord;
      } catch (cause) {
        throw new LaunchwrightError('deploy.run.log-read', `line ${i + 1} of ${RUN_LOG_FILE} in ${ref} is not JSON`, { cause, context: { ref, line: i + 1 } });
      }
    });
  }

  private async text(ref: string, tip: string | null): Promise<string> {
    if (tip !== null) await this.origin.fetchRefs(ref);
    return this.textAt(tip);
  }

  private async textAt(tip: string | null): Promise<string> {
    return tip === null ? '' : this.origin.run('cat-file', ['cat-file', 'blob', `${tip}:${RUN_LOG_FILE}`]);
  }
}

/** The tip and the files of a run ref that this store wrote or read last. */
interface RunTree {
  tip: string | null;
  files: TreeFiles;
}

/**
 * The run refs of the remote. One run owns its ref, so each write is a commit on the tip that
 * this store pushed last, and the push never races another run.
 */
class GitRunRefs {
  private readonly trees = new Map<string, RunTree>();
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly origin: Origin) {}

  /** Puts `content` at `path` in the tree of the run ref, then pushes. Calls for one ref run in call order. */
  async put(environment: string, run: string, path: string, content: string): Promise<void> {
    const ref = runRecordRef(storeName('environment', environment), storeName('run', run));
    return this.serial(ref, async () => {
      const current = await this.load(ref);
      const files = { ...current.files, [path]: await this.origin.blob(content) };
      const commit = await this.origin.commit(await this.origin.treeOf(files), current.tip, `lw deploy run ${run}`);
      const pushed = await this.origin.push([`${commit}:${ref}`]);
      if (pushed.code !== 0) {
        // A push can reach the remote and still report a failure. The next write reads the remote tip again.
        this.trees.delete(ref);
        throw storeError('git', `cannot push ${ref} to ${this.origin.remote}: ${gitReason(pushed)}`, { context: { environment, run, ref } });
      }
      this.trees.set(ref, { tip: commit, files });
    });
  }

  /** The text at `path` in the run ref, or null when the ref or the path is absent. */
  async read(environment: string, run: string, path: string): Promise<string | null> {
    const ref = runRecordRef(storeName('environment', environment), storeName('run', run));
    const tip = await this.origin.tip(ref);
    if (tip === null) return null;
    await this.origin.fetchRefs(ref);
    const blob = (await this.origin.files(tip))[path];
    return blob === undefined ? null : this.origin.text(blob);
  }

  /** The live records of `newest`, whose tips in `tips` the local object store already holds. */
  async recordsAt(newest: string[], tips: Map<string, string>): Promise<RunRecord[]> {
    const records: RunRecord[] = [];
    for (const ref of newest) {
      const blob = (await this.origin.files(tips.get(ref) as string))[RUN_RECORD_FILE];
      if (blob !== undefined) records.push(parseRecord(await this.origin.text(blob), `${ref}:${RUN_RECORD_FILE}`));
    }
    return records;
  }

  /** Deletes the run refs past the newest `keep` in one push, and returns their run ids. */
  async prune(environment: string, keep: number): Promise<string[]> {
    const old = [...(await this.list(environment)).keys()].slice(Math.max(0, keep));
    if (old.length === 0) return [];
    const r = await this.origin.push(old.map((ref) => `:${ref}`));
    if (r.code !== 0) throw storeError('git', `cannot delete ${old.length} run refs of ${environment} on ${this.origin.remote}: ${gitReason(r)}`, { context: { environment } });
    for (const ref of old) this.trees.delete(ref);
    return old.map((ref) => ref.slice(ref.lastIndexOf('/') + 1));
  }

  /** The run refs of the environment, newest run id first. */
  private async list(environment: string): Promise<Map<string, string>> {
    return runRefsOf(await this.origin.refs(`${runRecordRef(storeName('environment', environment), '')}*`), environment);
  }

  private async load(ref: string): Promise<RunTree> {
    const known = this.trees.get(ref);
    if (known !== undefined) return known;
    const tip = await this.origin.tip(ref);
    if (tip !== null) await this.origin.fetchRefs(ref);
    const loaded = { tip, files: tip === null ? {} : await this.origin.files(tip) };
    this.trees.set(ref, loaded);
    return loaded;
  }

  private serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(work);
    // The queue only orders the calls. The caller of each call gets its own result or error.
    this.queues.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }
}

/**
 * The default run store: refs on a remote of the project repository. The lock and the log refs
 * hold what they held before the live record, and each run has its own ref for its live record
 * and its step logs.
 */
export class GitRunStore extends BaseDriver implements RunStore {
  readonly lock: RunLock;
  readonly log: RunLog;
  private readonly runLog: GitRunLog;
  private readonly refs: GitRunRefs;
  private readonly origin: Origin;

  constructor(git: GitRunner, cfg: Record<string, unknown> = {}) {
    super('git', RUN_STORE_SPEC_VERSION, ['shared']);
    this.origin = new Origin(git, gitRunStoreConfig.parse(cfg).remote);
    this.lock = new GitRunLock(this.origin);
    this.runLog = new GitRunLog(this.origin);
    this.log = this.runLog;
    this.refs = new GitRunRefs(this.origin);
  }

  requires(): string[] {
    return [];
  }

  async write(environment: string, record: RunRecord): Promise<void> {
    return this.refs.put(environment, record.run, RUN_RECORD_FILE, `${JSON.stringify(record, null, 2)}\n`);
  }

  async writeLog(environment: string, run: string, step: string, text: string): Promise<void> {
    return this.refs.put(environment, run, stepLogPath(storeName('step', step)), text);
  }

  async runs(environment: string, limit: number): Promise<RunRecord[]> {
    // One listing and one fetch for the run refs and the log ref: each call is a round trip to the remote.
    const env = storeName('environment', environment);
    const refs = await this.origin.refs(`refs/lw/deploy/${env}/*`);
    const logRef = runRef(env, 'log');
    const logTip = refs.get(logRef) ?? null;
    const runRefs = runRefsOf(refs, environment);
    const newest = [...runRefs.keys()].slice(0, Math.max(0, limit));
    await this.origin.fetchRefs(...newest, ...(logTip === null ? [] : [logRef]));
    return newestRuns(await this.refs.recordsAt(newest, runRefs), await this.runLog.recordsAt(logRef, logTip), limit);
  }

  async stepLog(environment: string, run: string, step: string): Promise<string | null> {
    return this.refs.read(environment, run, stepLogPath(storeName('step', step)));
  }

  async environments(): Promise<string[]> {
    const names = new Set<string>();
    for (const ref of (await this.origin.refs('refs/lw/deploy/*')).keys()) {
      const [env, kind] = ref.slice('refs/lw/deploy/'.length).split('/');
      if (env !== undefined && (kind === 'log' || kind === 'runs')) names.add(env);
    }
    return [...names].sort();
  }

  prune(environment: string, keep: number): Promise<string[]> {
    return this.refs.prune(environment, keep);
  }
}

/** The git run store on `remote` of the project repository. */
export function gitRunStore(git: GitRunner, remote = 'origin'): GitRunStore {
  return new GitRunStore(git, { remote });
}
