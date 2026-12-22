// The devbox client that the local, devbox-ssh and devbox-runpod targets call in strict mode:
// `devbox verify` runs the steps of the project's `.devbox/steps`, its exit code is the verdict, and
// `devbox result --json` names the failed steps and test files.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { type Clock, messageOf, systemClock, z } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { compareVersions } from '@launchwrighthq/kernel/text';
import { childEnv, NO_TIMEOUT, runChild } from '../../services/process.mts';
import { DEVBOX_STEPS, verifyWords } from '../../services/devbox-selection.mts';
import { PYTHON_SYNC_COMMAND } from '../../services/python-env.mts';
import { type RunRecord, STOPPED_CODE } from '../../services/record.mts';
import { parseTestArgs, runnerFlags } from '../../services/test-args.mts';
import { tierOf } from '../../services/tiers.mts';
import type { ExecResult, TargetResult, TargetRunOptions } from './contract.mts';
import { isRecordLine, resultOf } from './record-line.mts';

/** The `lw test` command of a project in the devbox workspace: the CLI of the `cli` package. */
export const DEFAULT_REMOTE_COMMAND = 'npx lw test';

/**
 * The default pin: devbox 4.1.0 of `launchwrighthq/devbox-client`, the first release with the
 * default install `devbox_install_locks`, `DEVBOX_SETUP_OUTPUTS` and the shared CI workflow that
 * `.devbox/config.env` of `lw test targets sync` needs.
 */
export const MIN_CLIENT_VERSION = '4.1.0';

/** The npm package of the devbox client. A project installs it as a devDependency. */
export const CLIENT_PACKAGE = '@launchwrighthq/devbox-client';

/** The command that the package manager installs, from the project root. */
export const CLIENT_BIN = 'node_modules/.bin/devbox';

/** The devDependency specifier of the client at `version`: the git tag `v<version>` on GitHub. */
export function clientSpec(version: string): string {
  return `github:launchwrighthq/devbox-client#v${version}`;
}

/**
 * The protocol of a devbox release. From 2.0.0 on, the protocol is the release major, and one
 * major is one protocol. Releases 1.x spoke protocol 8 and the 6.x releases of
 * `launchwrighthq/devbox-client` protocol 7. A host on protocol 3 refuses those and a 2.x client.
 */
export function protocolOf(version: string): number {
  return Number(version.split('.')[0]);
}

/**
 * The root of the main checkout when `root` is in a linked git worktree, else null. It reads the
 * `.git` file of the worktree and the `commondir` file it points to, and starts no process.
 */
export function mainCheckoutOf(root: string): string | null {
  const project = resolve(root);
  let top = project;
  while (!existsSync(join(top, '.git'))) {
    const up = dirname(top);
    if (up === top) return null;
    top = up;
  }
  if (!statSync(join(top, '.git')).isFile()) return null;
  const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(top, '.git'), 'utf8'))?.[1]?.trim();
  if (gitdir === undefined) return null;
  const gitDir = resolve(top, gitdir);
  // A submodule has a .git file and no commondir file: it is no worktree.
  if (!existsSync(join(gitDir, 'commondir'))) return null;
  const common = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
  if (basename(common) !== '.git') return null;
  return join(dirname(common), relative(top, project));
}

/** The installed client: the command and the package folder that holds `VERSION`. */
export interface InstalledClient {
  bin: string;
  dir: string;
}

/**
 * The client that the package manager installed: `node_modules/.bin/devbox` of the project root,
 * else of the main checkout for a project in a linked worktree. Null when neither has it.
 */
export function findClient(root: string): InstalledClient | null {
  const main = mainCheckoutOf(root);
  for (const base of main === null ? [root] : [root, main]) {
    const bin = resolve(base, CLIENT_BIN);
    if (existsSync(bin)) return { bin, dir: resolve(base, 'node_modules', CLIENT_PACKAGE) };
  }
  return null;
}

/** True when `lw test` can use the devbox selector for the project at `root`: it has a client and a steps file. */
export function devboxHere(root: string): boolean {
  return existsSync(join(root, DEVBOX_STEPS)) && findClient(root) !== null;
}

/** The line that names an infra event of a strict `devbox verify` (devbox README, "Strict mode"). */
const INFRA_LINE = /::devbox-infra::([a-z0-9-]+)\s*$/;

/** The strict code of "no target answered". The target contract names it `unreachable`. */
const UNREACHABLE = 67;

export interface ExecOptions {
  cwd: string;
  /** The whole environment of the child. Default: this process's environment. */
  env?: Record<string, string>;
  /** Each line of stdout and stderr, without the newline. */
  onLine: (line: string) => void;
  /** Milliseconds before the child is stopped, or `NO_TIMEOUT` for `devbox verify` and `devbox run`. */
  timeoutMs: number | typeof NO_TIMEOUT;
  /** On abort the child gets SIGTERM, and SIGKILL `stopGraceMs` later. */
  signal?: AbortSignal;
  stopGraceMs?: number;
}

/**
 * The time a stopped `devbox verify` or `devbox run` gets before SIGKILL. On SIGTERM the client
 * cancels its gate on the host, fetches the ledger and writes the record of the stop.
 */
const DEVBOX_STOP_GRACE_MS = 60_000;

/** The stop options of a gate or a selection call: the signal of `lw test`, when it has one. */
function stopOf(opts: TargetRunOptions): Pick<ExecOptions, 'signal' | 'stopGraceMs'> {
  return opts.signal === undefined ? {} : { signal: opts.signal, stopGraceMs: DEVBOX_STOP_GRACE_MS };
}

/** The limit of a short client call: `devbox version` or `devbox result --json`. */
const QUERY_TIMEOUT_MS = 60_000;

/** Runs a command with no shell and resolves with its exit code. Tests replace it. */
export type Exec = (cmd: string, args: string[], opts: ExecOptions) => Promise<number>;

export const spawnExec: Exec = async (cmd, args, opts) => (await runChild(cmd, args, opts)).code;

/** Strict mode moves every exit code that devbox chose itself to 64 to 79. */
function devboxCode(code: number): boolean {
  return code >= 64 && code <= 79;
}

/** The names of the `::devbox-infra::<name>` lines in `lines`, each once, in order. */
function infraNames(lines: string[]): string[] {
  return [...new Set(lines.flatMap((l) => INFRA_LINE.exec(l)?.[1] ?? []))];
}

/** The last output line that is no infra line: the reason a run gave. */
function reasonOf(lines: string[]): string {
  const said = lines.filter((l) => l.trim() !== '' && !INFRA_LINE.test(l));
  return said.at(-1)?.trim() ?? 'the run printed nothing';
}

/** The part of `devbox result --json` that the record reads (devbox README, "The record"). */
const devboxJson = z.object({
  run: z.string(),
  at: z.number().int().nullable(),
  commit: z.string().nullable(),
  steps: z.array(
    z.object({
      name: z.string(),
      outcome: z.string(),
      code: z.number().int().nullable(),
      failed_files: z.array(z.string()),
    }),
  ),
  /**
   * The test files that still ran when the gate stopped. A key of its own, because a stopped gate
   * has no step line for the step that still ran. An older client prints no such key.
   */
  unfinished_files: z.array(z.object({ step: z.string(), path: z.string() })).optional(),
});
type DevboxJson = z.infer<typeof devboxJson>;

/** The JSON record of `devbox result --json`, or the reason why its output holds none. */
function parseResult(result: { code: number; lines: string[] }): DevboxJson | string {
  if (result.code !== 0) return `devbox result --json exited ${result.code}: ${reasonOf(result.lines)}`;
  const text = result.lines.find((l) => l.trim().startsWith('{'));
  if (text === undefined) return `devbox result --json printed no JSON: ${reasonOf(result.lines)}`;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    return `devbox result --json printed broken JSON: ${messageOf(cause)}`;
  }
  const parsed = devboxJson.safeParse(raw);
  return parsed.success ? parsed.data : `devbox result --json printed a record that lw test cannot read: ${parsed.error.message}`;
}

/**
 * The lw test status of a gate that exited `code`: SIGTERM (143) stops it, a step that failed with
 * code 1 makes it red, and any other signal makes it a crash.
 */
function statusOf(code: number, failed: DevboxJson['steps']): { status: RunRecord['status']; exitCode: RunRecord['exitCode'] } {
  if (code === 0) return { status: 'green', exitCode: 0 };
  if (code === STOPPED_CODE) return { status: 'stopped', exitCode: STOPPED_CODE };
  if (failed.some((s) => s.code === 1)) return { status: 'red', exitCode: 1 };
  if (code >= 128) return { status: 'crash', exitCode: 3 };
  return { status: 'error', exitCode: 2 };
}

/**
 * The record of a devbox gate from its `devbox result --json` record. devbox gives no plan, seed or
 * worker count, so the record holds the failed test files, one warning per failed step, and the
 * client's verdict line.
 */
function devboxRecord(code: number, json: DevboxJson, verdict: string, warnings: string[], started: Date, words: readonly string[]): RunRecord {
  const failed = json.steps.filter((s) => s.outcome === 'fail');
  const files = [...new Set(failed.flatMap((s) => s.failed_files))];
  const unfinished = [...new Set((json.unfinished_files ?? []).map((f) => f.path))].filter((f) => !files.includes(f));
  const { status, exitCode } = statusOf(code, failed);
  const result = (path: string, fileStatus: 'fail' | 'unfinished'): RunRecord['files'][number] => ({
    path,
    runner: path.endsWith('.py') ? 'pytest' : 'vitest',
    tier: tierOf(path),
    status: fileStatus,
    durationMs: 0,
    tests: 0,
    failures: [],
  });
  return {
    id: started.toISOString().replace(/[:.]/g, '-'),
    started: started.toISOString(),
    commit: json.commit ?? 'unknown',
    dirty: true,
    seed: 0,
    target: 'devbox',
    machine: 'devbox',
    plan: { reason: verdict, full: words.length === 0, packages: [], tiers: [], files: [] },
    workers: { workers: 1, cpus: 1, memory: 0, cap: 16, env: null, devbox: null },
    files: [...files.map((path) => result(path, 'fail')), ...unfinished.map((path) => result(path, 'unfinished'))],
    skips: 0,
    xfails: [],
    warnings: [...failed.map((s) => `devbox step ${s.name} failed with code ${s.code ?? 'unknown'}: devbox result --log ${s.name}`), ...warnings],
    status,
    exitCode,
  };
}

/** The red verdict line of a gate: `devbox: red (<step> failed[: <n> files]; ...)`. */
const RED_VERDICT = /^devbox: red \((.*)\)\s*$/;

/**
 * The failed steps that the red verdict line of this gate names, or null when the gate printed no
 * red verdict. A green gate with no record stays unconfirmed. A failed step gets the exit code of
 * `devbox verify`, the code of the first failed step, and no file list: the files are in the record only.
 */
export function verdictSteps(code: number, lines: string[]): DevboxJson['steps'] | null {
  const verdict = lines.map((l) => RED_VERDICT.exec(l.trim())).filter((m) => m !== null).at(-1);
  if (verdict === undefined) return null;
  return (verdict[1] as string)
    .split('; ')
    .map((part) => /^(\S+) failed\b/.exec(part)?.[1])
    .filter((name): name is string => name !== undefined)
    .map((name) => ({ name, outcome: 'fail', code, failed_files: [] }));
}

/**
 * The result of a strict `devbox verify` from its exit code and its output. A
 * devbox code (64 to 79) is an infra result, named by its `::devbox-infra::` line, `unreachable`
 * for 67, else `devbox-<code>`. Any other code is the code of the first failed step, and `result`,
 * the output of `devbox result --json`, gives the record: a step that failed with code 1 makes it
 * red, and exit 143 (SIGTERM) makes it stopped, with the unfinished files of the record. Each infra
 * line adds a warning, which makes the code 3 except for a red or a stopped run. With no record,
 * a red verdict line of the gate gives the failed steps, and a warning names the missing record, so
 * a red gate stays a test result. No record and no red verdict, or a record from before `started`,
 * is `infra no-record`, except for a green `--failed`: with nothing to run again, devbox writes no
 * record. `words` are the selection words of the call (`verifyWords`).
 */
export function verifyResult(code: number, lines: string[], result: { code: number; lines: string[] }, started: Date, words: readonly string[] = []): TargetResult {
  const names = infraNames(lines);
  if (devboxCode(code)) {
    const name = names.at(-1) ?? (code === UNREACHABLE ? 'unreachable' : `devbox-${code}`);
    return { kind: 'infra', code: name, message: `devbox verify exited ${code}: ${reasonOf(lines)}` };
  }
  const parsed = parseResult(result);
  let json: DevboxJson;
  const missing: string[] = [];
  const nothing = code === 0 && words.includes('--failed');
  if (typeof parsed === 'string') {
    const steps = verdictSteps(code, lines);
    if (steps === null && !nothing) return { kind: 'infra', code: 'no-record', message: `devbox verify exited ${code}, and ${parsed}` };
    json = { run: 'unknown', at: null, commit: null, steps: steps ?? [] };
    if (steps !== null) missing.push(`devbox infra: no record of this gate (${parsed}). The verdict line gives the failed steps; devbox verify prints the failed files and the logs.`);
  } else json = parsed;
  // devbox result prints the newest record of the branch, and an older one belongs to another gate.
  if (json.at !== null && json.at < Math.floor(started.getTime() / 1000)) {
    if (nothing) return verifyResult(code, lines, { code: 0, lines: [JSON.stringify({ ...json, at: null, steps: [] })] }, started, words);
    return { kind: 'infra', code: 'no-record', message: `devbox verify exited ${code}, and the newest record, run ${json.run}, is older than this gate: ${reasonOf(lines)}` };
  }
  const verdict = lines.filter((l) => l.startsWith('devbox: ')).at(-1) ?? `devbox verify exited ${code}`;
  const warnings = [...names.map((n) => `devbox infra: ${n}. The test result may not hold; run again.`), ...missing];
  const record = devboxRecord(code, json, verdict, warnings, started, words);
  // A test failure wins over an infra warning: a red run exits 1, and the warning stays in the report.
  return { kind: 'ran', code: warnings.length > 0 && record.exitCode !== 1 && record.exitCode !== STOPPED_CODE ? 3 : record.exitCode, record };
}

/** The settings of the pinned devbox client, shared by both devbox targets. */
export const devboxClientConfig = z.strictObject({
  /** The pinned client version. The client must serve it (`servesPin`). */
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .default(MIN_CLIENT_VERSION),
  /** The shell command of `lw test` in the devbox workspace, for a run with a runner flag. */
  command: z.string().min(1).default(DEFAULT_REMOTE_COMMAND),
});
export type DevboxClientConfig = z.infer<typeof devboxClientConfig>;

export { compareVersions };

export interface DevboxRun {
  /** The arguments after `verify`, such as `--target runpod` or `--local`. */
  verifyArgs: string[];
  client: DevboxClientConfig;
  /** The `DEVBOX_*` values of this target for the `devbox verify` call. Strict mode puts them over the developer's file. */
  env: Record<string, string>;
  exec: Exec;
  /** The start time of the record. Default: the system clock. */
  clock?: Clock;
  /** The environment the call starts from. Default: this process's, without the variables of an outer Vitest. */
  baseEnv?: Record<string, string>;
}

/** The release and the protocol that `devbox version` prints. */
export interface ClientRelease {
  version: string;
  /** The `protocol <n>` line, or null when the client prints none. */
  protocol: number | null;
}

/**
 * The release and the protocol that `bash <bin> version` prints (`devbox 3.0.0`, `protocol 3`), or
 * null for a failed call, another output or a pre-release such as `devbox 3.0.0-rc1`.
 */
export async function clientRelease(bin: string, cwd: string, exec: Exec, env: Record<string, string> = childEnv({})): Promise<ClientRelease | null> {
  const said: string[] = [];
  const code = await exec('bash', [bin, 'version'], { cwd, env, onLine: (l) => said.push(l), timeoutMs: QUERY_TIMEOUT_MS });
  const version = said.map((l) => /^devbox (\d+\.\d+\.\d+)$/.exec(l.trim())?.[1]).find((v) => v !== undefined);
  const protocol = said.map((l) => /^protocol (\d+)$/.exec(l.trim())?.[1]).find((v) => v !== undefined);
  if (code !== 0 || version === undefined) return null;
  return { version, protocol: protocol === undefined ? null : Number(protocol) };
}

/** The release that `bash <bin> version` prints, or null (see `clientRelease`). */
export async function clientVersion(bin: string, cwd: string, exec: Exec, env: Record<string, string> = childEnv({})): Promise<string | null> {
  return (await clientRelease(bin, cwd, exec, env))?.version ?? null;
}

/**
 * True when the client release `have` serves the pin `want`: the same major, the pin or later, and
 * the protocol of the pin. A 2.x client (protocol 2) and a 1.x client (protocol 8) fail a 3.0.0 pin.
 */
export function servesPin(have: ClientRelease, want: string): boolean {
  const protocol = protocolOf(want);
  return protocolOf(have.version) === protocol && have.protocol === protocol && compareVersions(have.version, want) >= 0;
}

/** One word for `sh`: in single quotes, with each `'` closed, escaped and opened again. */
export function shellWord(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/**
 * The `sh -c` script of a selection in the devbox workspace: it makes the Python environment match
 * `uv.lock`, then runs `<command> --direct --args-from-env`. `LW_TEST_ARGS` carries the
 * words as JSON, and the run prints its record line last.
 */
export function selectionScript(command: string, args: string[]): string {
  const sync = `if [ -f uv.lock ]; then ${PYTHON_SYNC_COMMAND} --quiet; fi`;
  return `${sync} && LW_TEST_ARGS=${shellWord(JSON.stringify(args))} exec ${command} --direct --args-from-env`;
}

/** `args` with each absolute path inside `cwd` made relative, because the workspace on the host has another root. */
export function workspaceArgs(cwd: string, args: string[]): string[] {
  return args.map((a) => (isAbsolute(a) && !relative(cwd, a).startsWith('..') ? relative(cwd, a) || '.' : a));
}

/**
 * Runs `lw test <args>` in the devbox workspace through `devbox run <verifyArgs> -- sh -c`, and
 * reads the record line (`resultOf`). A devbox code (64 to 79) without a record is an infra
 * result, named as `verifyResult` names it.
 */
async function runSelection(bin: string, args: string[], opts: TargetRunOptions, run: DevboxRun, env: Record<string, string>): Promise<TargetResult> {
  const lines: string[] = [];
  const script = selectionScript(run.client.command, workspaceArgs(opts.cwd, args));
  // No limit: the selection runs as long as its tests, and the runners on the host stop a hung test.
  const code = await run.exec('bash', [bin, 'run', ...run.verifyArgs, '--', 'sh', '-c', script], {
    cwd: opts.cwd,
    env,
    onLine: (line) => {
      lines.push(line);
      opts.onLine(line);
    },
    timeoutMs: NO_TIMEOUT,
    ...stopOf(opts),
  });
  if (devboxCode(code) && !lines.some(isRecordLine)) {
    const name = infraNames(lines).at(-1) ?? (code === UNREACHABLE ? 'unreachable' : `devbox-${code}`);
    return { kind: 'infra', code: name, message: `devbox run exited ${code}: ${reasonOf(lines)}` };
  }
  return resultOf(code, lines);
}

type Infra = { kind: 'infra'; code: string; message: string };

/** The installed client that serves the pin, with the env of a strict call, or the infra result that stops the run. */
async function readyClient(opts: TargetRunOptions, run: DevboxRun): Promise<{ bin: string; base: Record<string, string>; env: Record<string, string> } | Infra> {
  const want = run.client.version;
  const fix = `lw test targets sync puts "${CLIENT_PACKAGE}": "${clientSpec(want)}" in devDependencies; then run pnpm install. Nothing ran.`;
  const client = findClient(opts.cwd);
  if (client === null) return { kind: 'infra', code: 'no-client', message: `no devbox client at ${resolve(opts.cwd, CLIENT_BIN)} or in the main checkout. ${fix}` };
  const { bin } = client;
  const base = run.baseEnv ?? childEnv({});
  const have = await clientRelease(bin, opts.cwd, run.exec, base);
  if (have === null || !servesPin(have, want)) {
    const said = have === null ? 'of no known version' : `${have.version} on protocol ${have.protocol ?? 'unknown'}`;
    const need = `${want} or a later ${protocolOf(want)}.x release on protocol ${protocolOf(want)}`;
    return { kind: 'infra', code: 'client-version', message: `the devbox client at ${bin} is ${said}; lw test needs ${need}. ${fix}` };
  }
  return { bin, base, env: { ...base, ...run.env, DEVBOX_STRICT: '1' } };
}

/**
 * Runs `bash -c <command>` in the devbox workspace through `devbox run <verifyArgs> --`. A devbox
 * code (64 to 79) is an infra result; any other code is the exit code of the command.
 */
export async function execDevbox(command: string, opts: TargetRunOptions, run: DevboxRun): Promise<ExecResult> {
  const ready = await readyClient(opts, run);
  if ('kind' in ready) return ready;
  return callClient(ready, ['run', ...run.verifyArgs, '--', 'bash', '-c', command], opts, run);
}

/** One client call that gives an exit code and no record. */
async function callClient(ready: { bin: string; env: Record<string, string> }, args: string[], opts: TargetRunOptions, run: DevboxRun): Promise<ExecResult> {
  const lines: string[] = [];
  // No limit: the command is a gate step of the project, such as a full typecheck, and runs as long as its work.
  const code = await run.exec('bash', [ready.bin, ...args], {
    cwd: opts.cwd,
    env: ready.env,
    onLine: (line) => {
      lines.push(line);
      opts.onLine(line);
    },
    timeoutMs: NO_TIMEOUT,
  });
  if (devboxCode(code)) {
    const name = infraNames(lines).at(-1) ?? (code === UNREACHABLE ? 'unreachable' : `devbox-${code}`);
    return { kind: 'infra', code: name, message: `devbox ${args[0]} exited ${code}: ${reasonOf(lines)}` };
  }
  return { kind: 'ran', code };
}

/**
 * Runs `lw test <args>` with the installed client (`findClient`) and `DEVBOX_STRICT=1`. `devbox
 * verify <verifyArgs> <words>` runs it, with the words of `verifyWords`, and `devbox result --json`
 * gives the record (`verifyResult`). A run with a runner flag goes through `devbox run`
 * (`runSelection`). A missing client gives `infra no-client`. A release that does not serve the pin
 * (`servesPin`) gives `infra client-version`, and nothing runs.
 */
export async function runDevbox(args: string[], opts: TargetRunOptions, run: DevboxRun): Promise<TargetResult> {
  const words = verifyWords(opts.cwd, parseTestArgs(workspaceArgs(opts.cwd, args)));
  const ready = await readyClient(opts, run);
  if ('kind' in ready) return ready;
  const { bin, base, env } = ready;
  if (words === null) return runSelection(bin, args, opts, run, env);
  const started = (run.clock ?? systemClock).date();
  const lines: string[] = [];
  // No limit: `devbox verify` runs gate steps, as long as they take.
  const code = await run.exec('bash', [bin, 'verify', ...run.verifyArgs, ...words], {
    cwd: opts.cwd,
    env,
    onLine: (line) => {
      lines.push(line);
      opts.onLine(line);
    },
    timeoutMs: NO_TIMEOUT,
    ...stopOf(opts),
  });
  const result = devboxCode(code) ? { code: 0, lines: [] } : await resultJson(bin, opts.cwd, run.exec, base);
  return verifyResult(code, lines, result, started, words);
}

/**
 * Prints what `devbox verify` would run for `args`, and why: `devbox verify <verifyArgs> --plan
 * <words>`. Nothing runs. devbox plans no run with a runner flag, because `lw test` selects there.
 */
export async function planDevbox(args: string[], opts: TargetRunOptions, run: DevboxRun): Promise<ExecResult> {
  const parsed = parseTestArgs(workspaceArgs(opts.cwd, args));
  const words = verifyWords(opts.cwd, parsed);
  if (words === null) throw new UsageError(`devbox does not plan a run with ${runnerFlags(parsed).join(' and ')}. Add --direct to see the plan of lw test.`);
  const ready = await readyClient(opts, run);
  if ('kind' in ready) return ready;
  return callClient(ready, ['verify', ...run.verifyArgs, '--plan', ...words], opts, run);
}

/** `devbox result --json`: its exit code and its lines, the record as one JSON line. */
async function resultJson(bin: string, cwd: string, exec: Exec, env: Record<string, string>): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  const code = await exec('bash', [bin, 'result', '--json'], { cwd, env, onLine: (line) => lines.push(line), timeoutMs: QUERY_TIMEOUT_MS });
  return { code, lines };
}
