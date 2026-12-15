// The run store in a folder of this machine. A reader on another machine sees nothing of it.
import { randomBytes } from 'node:crypto';
import { appendFile, link, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import type { GitRunner } from '../../services/commit-rule.mts';
import { gitReason } from '../../services/git-origin.mts';
import { type LockHolder, newestRuns, type RunRecord } from '../../services/run-record.mts';
import { lockedError, parseRecord, refuseYoungLock, RUN_STORE_SPEC_VERSION, type RunLock, type RunLog, type RunStore, storeError, storeName } from './contract.mts';

/** The folder of the store under the git common folder when `dir` is empty. */
export const LOCAL_RUN_DIR = 'lw/deploy-runs';

export const localRunStoreConfig = z.strictObject({
  /** The folder of the store, relative to the project root. Empty: `<git common dir>/lw/deploy-runs`. */
  dir: z.string().default(''),
});

/** What the local store needs of the project: the root and a git to find the common folder. */
export interface LocalRunStoreDeps {
  git: GitRunner;
  root: string;
}

// ENOTDIR: a part of the path is a file, so nothing lives below it.
const absent = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as { code?: unknown }).code as string);

/** The text of `path`, or null when the file does not exist. */
async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (e) {
    if (absent(e)) return null;
    throw storeError('local', `cannot read ${path}: ${messageOf(e)}`, { cause: e, context: { path } });
  }
}

/** The names in folder `path`, or none when it does not exist. */
async function names(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch (e) {
    if (absent(e)) return [];
    throw storeError('local', `cannot list ${path}: ${messageOf(e)}`, { cause: e, context: { path } });
  }
}

/** Writes `text` to a temp file beside `path`, then renames it, so a reader never sees half a file. */
async function replaceFile(path: string, text: string): Promise<void> {
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, text);
    await rename(temp, path);
  } catch (e) {
    throw storeError('local', `cannot write ${path}: ${messageOf(e)}`, { cause: e, context: { path } });
  }
}

/** The paths of the store. The folder is found once, on first use. */
class LocalPaths {
  private folder: Promise<string> | undefined;

  constructor(
    private readonly dir: string,
    private readonly deps: LocalRunStoreDeps,
  ) {}

  root(): Promise<string> {
    this.folder ??= this.find();
    return this.folder;
  }

  async env(environment: string): Promise<string> {
    return join(await this.root(), storeName('environment', environment));
  }

  async run(environment: string, run: string): Promise<string> {
    return join(await this.env(environment), 'runs', storeName('run', run));
  }

  private async find(): Promise<string> {
    if (this.dir !== '') return resolve(this.deps.root, this.dir);
    const r = await this.deps.git.git(['rev-parse', '--git-common-dir']);
    if (r.code !== 0) {
      throw storeError('local', `cannot find the git common folder in ${this.deps.root}: ${gitReason(r)}. Set deploy.runStore.drivers.local.dir.`, { context: { root: this.deps.root } });
    }
    return join(resolve(this.deps.root, r.stdout.trim()), LOCAL_RUN_DIR);
  }
}

/** One run per environment, held by `<env>/lock.json`, which only one run can create. */
class LocalRunLock implements RunLock {
  constructor(private readonly paths: LocalPaths) {}

  async acquire(environment: string, holder: LockHolder): Promise<void> {
    const path = join(await this.paths.env(environment), 'lock.json');
    const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temp, JSON.stringify(holder));
      // link() creates the lock only when no file has its name, and with the full holder in it.
      await link(temp, path).finally(() => rm(temp, { force: true }));
    } catch (e) {
      if ((e as { code?: unknown }).code !== 'EEXIST') throw storeError('local', `cannot take the lock ${path}: ${messageOf(e)}`, { cause: e, context: { environment, path } });
      throw lockedError(environment, holderOf((await readText(path)) ?? '', path));
    }
  }

  async release(environment: string, run: string): Promise<void> {
    const path = join(await this.paths.env(environment), 'lock.json');
    const text = await readText(path);
    if (text === null || holderOf(text, path).run !== run) return;
    await rm(path, { force: true });
  }

  async break(environment: string, olderThanMs: number, now: Date): Promise<LockHolder | null> {
    const path = join(await this.paths.env(environment), 'lock.json');
    const text = await readText(path);
    if (text === null) return null;
    const held = holderOf(text, path);
    refuseYoungLock(environment, held, olderThanMs, now);
    await rm(path, { force: true });
    return held;
  }
}

/** The holder in the text of lock file `path`. Throws `deploy.run.lock-read` for another text. */
function holderOf(text: string, path: string): LockHolder {
  try {
    const h = JSON.parse(text) as Record<string, unknown>;
    if ([h.run, h.host, h.commit, h.startedAt].every((v) => typeof v === 'string')) return h as unknown as LockHolder;
  } catch (cause) {
    throw new LaunchwrightError('deploy.run.lock-read', `the lock ${path} holds no run, host, commit and start time. Delete the file.`, { cause, context: { path } });
  }
  throw new LaunchwrightError('deploy.run.lock-read', `the lock ${path} holds no run, host, commit and start time. Delete the file.`, { context: { path } });
}

/** The final records of an environment in `<env>/runs.jsonl`, one JSON record per line. */
class LocalRunLog implements RunLog {
  constructor(private readonly paths: LocalPaths) {}

  async append(environment: string, record: RunRecord): Promise<void> {
    const path = join(await this.paths.env(environment), 'runs.jsonl');
    try {
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, `${JSON.stringify(record)}\n`);
    } catch (e) {
      throw new LaunchwrightError('deploy.run.log', `cannot append run ${record.run} to ${path}: ${messageOf(e)}`, { cause: e, context: { environment, path, run: record.run } });
    }
  }

  async read(environment: string): Promise<RunRecord[]> {
    const path = join(await this.paths.env(environment), 'runs.jsonl');
    const lines = ((await readText(path)) ?? '').split('\n').filter((l) => l.trim() !== '');
    return lines.map((line, i) => parseRecord(line, `line ${i + 1} of ${path}`));
  }
}

/**
 * A run store in a folder: `<env>/lock.json`, `<env>/runs.jsonl`, and `<env>/runs/<run>/` with
 * `run.json` and `logs/<step>.log`. Every worktree of one checkout shares the default folder.
 */
export class LocalRunStore extends BaseDriver implements RunStore {
  readonly lock: RunLock;
  readonly log: RunLog;
  private readonly paths: LocalPaths;

  constructor(cfg: Record<string, unknown>, deps: LocalRunStoreDeps) {
    super('local', RUN_STORE_SPEC_VERSION, []);
    this.paths = new LocalPaths(localRunStoreConfig.parse(cfg).dir, deps);
    this.lock = new LocalRunLock(this.paths);
    this.log = new LocalRunLog(this.paths);
  }

  requires(): string[] {
    return [];
  }

  async write(environment: string, record: RunRecord): Promise<void> {
    await replaceFile(join(await this.paths.run(environment, record.run), 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
  }

  async writeLog(environment: string, run: string, step: string, text: string): Promise<void> {
    await replaceFile(join(await this.paths.run(environment, run), 'logs', `${storeName('step', step)}.log`), text);
  }

  async runs(environment: string, limit: number): Promise<RunRecord[]> {
    const folder = join(await this.paths.env(environment), 'runs');
    const newest = (await names(folder)).sort((a, b) => b.localeCompare(a)).slice(0, Math.max(0, limit));
    const live: RunRecord[] = [];
    for (const run of newest) {
      const path = join(folder, run, 'run.json');
      const text = await readText(path);
      if (text !== null) live.push(parseRecord(text, path));
    }
    return newestRuns(live, await this.log.read(environment), limit);
  }

  async stepLog(environment: string, run: string, step: string): Promise<string | null> {
    return readText(join(await this.paths.run(environment, run), 'logs', `${storeName('step', step)}.log`));
  }

  async environments(): Promise<string[]> {
    const root = await this.paths.root();
    const found: string[] = [];
    for (const env of await names(root)) {
      const hasLog = (await names(join(root, env))).includes('runs.jsonl');
      if (hasLog || (await names(join(root, env, 'runs'))).length > 0) found.push(env);
    }
    return found.sort();
  }

  async prune(environment: string, keep: number): Promise<string[]> {
    const folder = join(await this.paths.env(environment), 'runs');
    const old = (await names(folder)).sort((a, b) => b.localeCompare(a)).slice(Math.max(0, keep));
    for (const run of old) {
      try {
        await rm(join(folder, run), { recursive: true, force: true });
      } catch (e) {
        throw storeError('local', `cannot delete run ${run} in ${folder}: ${messageOf(e)}`, { cause: e, context: { environment, run } });
      }
    }
    return old;
  }
}
