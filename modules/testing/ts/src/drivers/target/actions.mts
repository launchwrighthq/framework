import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { NO_TIMEOUT } from '../../services/process.mts';
import type { RunRecord } from '../../services/record.mts';
import { decodeRecordFile } from '../../services/report.mts';
import { TARGET_SPEC_VERSION, type TargetResult, type TargetRunOptions, type TestTarget } from './contract.mts';
import { type Exec, spawnExec } from './devbox-client.mts';
import { badRecord, isRecordLine, named } from './record-line.mts';

/** The limit of one git or gh call, such as a dispatch or the download of the record artifact. */
const CALL_TIMEOUT_MS = 300_000;

export const actionsTargetConfig = z.strictObject({
  /** The workflow file under `.github/workflows/`. It takes the input `lw_test_args`. */
  workflow: z.string().min(1).default('gate.yml'),
  /** The branch to run. Default: the current branch. */
  ref: z.string().min(1).optional(),
});

/**
 * The artifact that holds the run record. The Actions runner consumes each log line that starts
 * with `::`, so the record line never reaches the run log. The `gate` workflow uploads the file
 * `.lw/test-runs/remote/record.json` of each `lw test --args-from-env` job under this name.
 */
export const RECORD_ARTIFACT = 'lw-test-record';

/** The record file of one job in the artifact, at its root or in one folder per shard job. */
export const RECORD_FILE = 'record.json';

/** The count job of the `gate` stub writes the file count of the whole plan to this file at the artifact root. */
export const COUNT_FILE = 'count.txt';

/**
 * The run name of a dispatch: the workflow sets `run-name` from the input `lw_dispatch_id`, so the
 * target finds its own run and never the run of another dispatch on the same commit.
 */
export function dispatchTitle(id: string): string {
  return `lw test ${id}`;
}

/** A dispatch id: the process id and 6 random bytes. */
function newDispatchId(): string {
  return `${process.pid}-${randomBytes(6).toString('hex')}`;
}

/** The polls for the run that a dispatch starts, and the wait between two polls. */
const POLLS = 20;
const POLL_MS = 3_000;

const RANK: Record<RunRecord['status'], number> = { green: 0, red: 1, error: 2, crash: 3, stopped: 4 };

/** The record files and the plan file count of a downloaded record artifact. */
export interface RecordArtifact {
  records: RunRecord[];
  /** The number in `count.txt`, or undefined when the artifact has no count file. */
  total: number | undefined;
}

/**
 * Reads a downloaded record artifact in `dir`: each `record.json` at the root or in a shard folder,
 * in folder name order, and `count.txt` at the root. A bad file throws LaunchwrightError `testing.record`.
 */
export async function readRecordArtifact(dir: string): Promise<RecordArtifact> {
  const files: string[] = [];
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  for (const entry of entries) {
    if (entry.isFile() && entry.name === RECORD_FILE) files.push(join(dir, entry.name));
    if (entry.isDirectory() && existsSync(join(dir, entry.name, RECORD_FILE))) files.push(join(dir, entry.name, RECORD_FILE));
  }
  const records: RunRecord[] = [];
  for (const file of files) records.push(decodeRecordFile(await readFile(file, 'utf8'), file));
  const countFile = join(dir, COUNT_FILE);
  if (!existsSync(countFile)) return { records, total: undefined };
  const text = (await readFile(countFile, 'utf8')).trim();
  if (!/^\d+$/.test(text)) throw new LaunchwrightError('testing.record', `${countFile} holds no file count: ${text.slice(0, 80)}`);
  return { records, total: Number(text) };
}

/**
 * One record from the records of a run: one record per shard job. Several shard records need the
 * `count.txt` of the count job, and their planned files must add up to its number.
 */
export function mergeShardRecords({ records, total }: RecordArtifact): { record: RunRecord | null; problem: string | null } {
  const [first] = records;
  if (first === undefined) return { record: null, problem: null };
  if (records.length === 1 && total === undefined) return { record: first, problem: null };
  const planned = records.reduce((sum, r) => sum + r.plan.files.length, 0);
  if (total === undefined) return { record: null, problem: `the ${RECORD_ARTIFACT} artifact holds ${records.length} shard records and no ${COUNT_FILE}` };
  if (planned !== total) return { record: null, problem: `the shards planned ${planned} files, and lw test --list --count gives ${total}` };
  const worst = records.reduce((a, b) => (RANK[b.status] > RANK[a.status] ? b : a));
  const merged: RunRecord = {
    ...first,
    plan: { ...first.plan, files: records.flatMap((r) => r.plan.files) },
    files: records.flatMap((r) => r.files),
    skips: records.reduce((sum, r) => sum + r.skips, 0),
    xfails: records.flatMap((r) => r.xfails),
    warnings: [...new Set(records.flatMap((r) => r.warnings))],
    runners: records.flatMap((r) => r.runners ?? []),
    durationMs: Math.max(...records.map((r) => r.durationMs ?? 0)),
    status: worst.status,
    exitCode: worst.exitCode,
  };
  return { record: merged, problem: null };
}

function infra(code: string, message: string): TargetResult {
  return { kind: 'infra', code, message };
}

/**
 * The `gate` workflow on GitHub Actions. It needs a clean tree and a pushed branch,
 * dispatches the workflow with the arguments as the input `lw_test_args` and a new `lw_dispatch_id`,
 * finds the run whose name holds that id, prints the job progress
 * of `gh run watch` and the whole log of `gh run view --log`. Then it downloads the record artifact
 * with `gh run download` into `.lw/test-runs/actions/<run id>/` and removes that folder after the read.
 */
export class ActionsTarget extends BaseDriver implements TestTarget {
  private readonly cfg: z.infer<typeof actionsTargetConfig>;
  private readonly spawn: Exec;
  private readonly clock: Clock;
  private readonly dispatchId: () => string;

  constructor(cfg: Record<string, unknown> = {}, deps: { exec?: Exec; clock?: Clock; dispatchId?: () => string } = {}) {
    super('actions', TARGET_SPEC_VERSION, ['reports', 'isolated', 'rented']);
    this.cfg = actionsTargetConfig.parse(cfg);
    this.spawn = deps.exec ?? spawnExec;
    this.clock = deps.clock ?? systemClock;
    this.dispatchId = deps.dispatchId ?? newDispatchId;
  }

  detail(): string {
    return `workflow ${this.cfg.workflow}`;
  }

  /** The lines and the exit code of a command. */
  private async call(
    cwd: string,
    cmd: string,
    args: string[],
    onLine?: (line: string) => void,
    timeoutMs: number | typeof NO_TIMEOUT = CALL_TIMEOUT_MS,
  ): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    const code = await this.spawn(cmd, args, { cwd, onLine: (l) => (lines.push(l), onLine?.(l)), timeoutMs });
    return { code, lines };
  }

  /** The stdout of a git command that must exit 0. */
  private async git(cwd: string, args: string[]): Promise<string> {
    const r = await this.call(cwd, 'git', args);
    if (r.code !== 0) throw new LaunchwrightError('testing.target', `git ${args.join(' ')} exited ${r.code}: ${r.lines.at(-1) ?? ''}`, { context: { target: 'actions' } });
    return r.lines.join('\n').trim();
  }

  /** The ids of the dispatched runs of `head` whose run name holds the dispatch id. */
  private async runIds(cwd: string, ref: string, head: string, dispatchId: string): Promise<number[]> {
    const fields = ['run', 'list', '--workflow', this.cfg.workflow, '--branch', ref, '--event', 'workflow_dispatch', '--limit', '20', '--json', 'databaseId,headSha,displayTitle'];
    const r = await this.call(cwd, 'gh', fields);
    if (r.code !== 0) throw new LaunchwrightError('testing.target', `gh run list exited ${r.code}: ${r.lines.at(-1) ?? ''}`, { context: { target: 'actions' } });
    let runs: Array<{ databaseId: number; headSha: string; displayTitle?: unknown }>;
    try {
      runs = JSON.parse(r.lines.join('\n')) as typeof runs;
    } catch (cause) {
      throw new LaunchwrightError('testing.target', 'gh run list printed no JSON list', { cause, context: { target: 'actions' } });
    }
    const title = dispatchTitle(dispatchId);
    return runs.filter((run) => run.headSha === head && typeof run.displayTitle === 'string' && run.displayTitle.includes(title)).map((run) => run.databaseId);
  }

  async run(args: string[], opts: TargetRunOptions): Promise<TargetResult> {
    const cwd = opts.cwd;
    const dirty = await this.git(cwd, ['status', '--porcelain']);
    if (dirty !== '') return infra('dirty-tree', 'the actions target runs the pushed branch, and this tree has changes. Commit and push them, then run again. Nothing ran.');
    const ref = this.cfg.ref ?? (await this.git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']));
    const head = await this.git(cwd, ['rev-parse', ref]);
    const upstream = await this.call(cwd, 'git', ['rev-parse', `${ref}@{upstream}`]);
    if (upstream.code !== 0 || upstream.lines.join('').trim() !== head) {
      return infra('not-pushed', `the actions target runs ${ref} as GitHub has it, and ${ref} is not pushed. Push it, then run again. Nothing ran.`);
    }
    const dispatchId = this.dispatchId();
    const dispatch = await this.call(cwd, 'gh', ['workflow', 'run', this.cfg.workflow, '--ref', ref, '-f', `lw_test_args=${JSON.stringify(args)}`, '-f', `lw_dispatch_id=${dispatchId}`]);
    if (dispatch.code !== 0) {
      const said = dispatch.lines.at(-1) ?? `gh exited ${dispatch.code}`;
      // GitHub answers 422 "Unexpected inputs provided" when the workflow declares no such input.
      if (/unexpected inputs/i.test(said)) {
        return infra(
          'config',
          `${this.cfg.workflow} has no workflow_dispatch input lw_test_args or lw_dispatch_id. Add both inputs, a run-name that holds lw_dispatch_id, and a job that runs lw test --args-from-env, as the gate.yml stub of the ci module does. gh workflow run said: ${said}`,
        );
      }
      return infra(/could not find|not found|404/i.test(said) ? 'missing' : 'unreachable', `gh workflow run ${this.cfg.workflow} failed: ${said}`);
    }
    let id: number | undefined;
    for (let poll = 0; id === undefined && poll < POLLS; poll++) {
      if (poll > 0) await this.clock.sleep(POLL_MS);
      id = (await this.runIds(cwd, ref, head, dispatchId))[0];
    }
    if (id === undefined) return infra('no-run', `GitHub shows no run of ${this.cfg.workflow} on ${ref} named ${dispatchTitle(dispatchId)} after ${(POLLS * POLL_MS) / 1000} s`);
    // No limit: `gh run watch` follows the workflow run until the run ends, as long as a gate takes.
    await this.call(cwd, 'gh', ['run', 'watch', String(id), '--exit-status'], opts.onLine, NO_TIMEOUT);
    const log = await this.call(cwd, 'gh', ['run', 'view', String(id), '--log']);
    if (log.code !== 0) return infra('no-log', `gh run view ${id} --log exited ${log.code}: ${log.lines.at(-1) ?? ''}`);
    for (const line of log.lines) if (!isRecordLine(line)) opts.onLine(line);
    const dir = join(cwd, '.lw', 'test-runs', 'actions', String(id));
    await rm(dir, { recursive: true, force: true });
    try {
      const download = await this.call(cwd, 'gh', ['run', 'download', String(id), '-n', RECORD_ARTIFACT, '-D', dir]);
      if (download.code !== 0) {
        return infra('no-record', `run ${id} has no ${RECORD_ARTIFACT} artifact, so its run record is missing. The log above shows what ran. gh run download said: ${download.lines.at(-1) ?? `exit ${download.code}`}`);
      }
      let merged: ReturnType<typeof mergeShardRecords>;
      try {
        merged = mergeShardRecords(await readRecordArtifact(dir));
      } catch (err) {
        if (err instanceof LaunchwrightError && err.code === 'testing.record') return badRecord(err);
        throw err;
      }
      const { record, problem } = merged;
      if (problem !== null) return infra('shard-count', `run ${id}: ${problem}`);
      if (record === null) return infra('no-record', `the ${RECORD_ARTIFACT} artifact of run ${id} holds no ${RECORD_FILE}, so its run record is missing. The log above shows what ran.`);
      return named({ kind: 'ran', code: record.exitCode, record }, this.name);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
