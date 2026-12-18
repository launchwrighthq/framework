// `lw deploy plan|apply|status|rollback|apps|services [target]`, `lw deploy run <environment>`, `lw deploy runs`,
// `lw deploy backup restore <copy>`, `lw deploy state status|restore` and `lw deploy tenant list|enable|disable`.
import { hostname } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { type App, CLOCK, CONFIG, LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { bindEnvRegistry } from '@launchwrighthq/env';
import { DIGEST_PATTERN, withoutEnv } from '../drivers/target/contract.mts';
import type { DeployConfig } from '../config.mts';
import type { ImageRef } from '../services/app-release.mts';
import { execGit, type GitRunner } from '../services/commit-rule.mts';
import { restoreBackup } from '../services/backup-restore.mts';
import { deployRun } from '../services/deploy-run.mts';
import type { RunKeys } from '../services/run-engine.mts';
import { runId, type RunStore } from '../services/run-record.mts';
import { RunStoreManager, type RunStoreDeps } from '../services/managers.mts';
import { runLine, runMilestones, runStepLines, storeRun, storeRuns, withMilestones, withVerdicts } from '../services/run-view.mts';
import { awsTargetOf, type StateRestoreSource, restoreState, type StateCommandOptions, type StateStatusRow, stateStatus } from '../services/state-commands.mts';
import { nodeVerdict, planJson, renderEvent, renderPlan, renderResult, renderStatus, statusVerdict } from '../services/render.mts';
import { renderServiceList } from '../services/service-list.mts';
import { type FetchLike, globalFetch } from '../services/http.mts';
import { DEPLOY, DEPLOY_STEPS } from '../tokens.mts';

export interface DeployCommandOptions {
  /** The project's app, booted with the deploy provider. */
  app: App;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The fetch of `lw deploy cloudflare-ips`. Tests pass a recorded one. */
  fetch?: FetchLike;
  /** The directory that `lw` runs in. `lw deploy static` resolves a relative folder against it. */
  cwd?: string;
  /** The edge manager of the `edge` module, for `lw deploy static`. The CLI passes it when `edge` is installed. */
  staticSite?: StaticSiteHost;
  /** The archive of chunk retention for `lw deploy static`: the `ArchiveTarget` of the `edge` module. The CLI passes it. */
  archive?: { env: string; installed: boolean; store?: unknown };
  /**
   * The key set of `lw deploy run`, `state`, `plan`, `apply` and `rollback`: the CLI builds it from
   * `.env.ci` or `--env-file`, `LW_CI_SECRETS` and the shell. A target that keeps Terraform state
   * reads its store keys and seal key here.
   */
  runKeys?: RunKeys & { shellReplaced?: readonly string[] };
  /** The git of `lw deploy run`. Tests pass a fake. */
  git?: GitRunner;
  /** The run store of `lw deploy run --apply`, `--rollback` and `lw deploy runs`. Default: the store of `deploy.runStore`. */
  runStore?: RunStore;
  /** The host name that a laptop run records. */
  hostname?: string;
  /** The values of the env file of `--env`: `lw deploy backup restore` reads the passphrase there. */
  envValues?: Readonly<Record<string, string>>;
  /** The env of the child processes of `lw deploy backup restore`. Default: `PATH` and `HOME` of this process. */
  childEnv?: Readonly<Record<string, string>>;
  /** Asks the operator one question and gives the answer. Default: the terminal, when stdin is one. */
  prompt?: (question: string) => Promise<string>;
  /** The Terraform runner and the mirror builders of `lw deploy state`. Tests pass fakes. */
  stateOptions?: Pick<StateCommandOptions, 'terraform' | 'state'>;
}

/** The `retention` field of `lw deploy static --json`. */
export interface StaticRetention {
  status: 'retained' | 'skipped' | 'failed';
  merged: number;
  archived: number;
  pruned: number;
  reason?: string;
}

/** What `lw deploy static` needs of the `edge` module: `EdgeManager.deployStatic`. */
export interface StaticSiteHost {
  deployStatic(
    dir: string,
    opts: {
      project: string;
      provider?: string;
      branch?: string;
      includeIgnored?: boolean;
      warn?: (line: string) => void;
      /** Gets the retention summary and one line per probe request, after the upload. */
      report?: (line: string) => void;
      archive?: { env: string; installed: boolean; store?: unknown };
      retain?: boolean;
    },
  ): Promise<{ project: string; url: string; files: number; uploaded: number; retention?: StaticRetention; probe?: unknown[]; failures?: string[] }>;
}

const USAGE = [
  'usage: lw deploy plan [target] --image <repo:tag> --digest <sha256:...> [--id <id>] [--allow-empty-state] [--env-file <path>] [--json]',
  '       lw deploy apply [target] --image <repo:tag> --digest <sha256:...> [--id <id>] [--env-file <path>] [--json]',
  '       lw deploy plan|apply [target] --app-image <app>=<repo:tag>@<sha256:...> ... [--id <id>] [--env-file <path>] [--json]',
  '       lw deploy status [target] [--env-file <path>] [--json]',
  '       lw deploy apps [target]                   print "<app> <folder>" for each image the target runs',
  '       lw deploy services [target] [--json]      list the services of a compose target; no SSH, no secret',
  '       lw deploy rollback [target] [--to <release id>] [--env-file <path>] [--json]',
  '       lw deploy run <environment> [--apply] [--only a,b] [--skip a] [--from x] [--commit <sha>] [--env-file <path>] [--allow-unpushed] [--break-lock] [--allow-empty-state] [--json]',
  '       lw deploy run <environment> --rollback [--to <run id>] [--break-lock] [--json]',
  '       lw deploy runs [environment] [--run <run id> [--log <step> | --milestones]] [--limit <n>] [--json]   read the runs of the run store',
  '       lw deploy tenant list [--env <env>]',
  '       lw deploy tenant enable|disable <slug> --env <env>',
  '       lw deploy backup [target]',
  '       lw deploy backup restore <copy.dump.gpg> --into <database url> [--replace] [--key-name <KEY>] [--image <postgres image>] [--env <env>]',
  '       lw deploy state status <environment|target> [--env-file <path>] [--json]',
  '       lw deploy state restore <environment|target> --root <root> (--from <mirror> [--serial <n>] | --file <path>) [--force] [--yes] [--confirm-lineage <primary lineage|none>] [--env-file <path>] [--json]',
  '       lw deploy node prepare [target] [--node <name>]   install Docker and make the folder on a fresh node',
  '       lw deploy cloudflare-ips [--check]',
  '       lw deploy static <folder> --project <name> [--provider <edge provider>] [--branch <branch>] [--include-ignored] [--no-retain] [--json]',
];

interface Flags {
  positional: string[];
  values: Record<string, string>;
  json: boolean;
  check: boolean;
  includeIgnored: boolean;
  noRetain: boolean;
  apply: boolean;
  allowUnpushed: boolean;
  rollback: boolean;
  breakLock: boolean;
  replace: boolean;
  allowEmptyState: boolean;
  force: boolean;
  yes: boolean;
  milestones: boolean;
  /** The values of each `--app-image`, in order. */
  appImages: string[];
}

const SPEC = {
  values: ['image', 'digest', 'id', 'to', 'env', 'project', 'provider', 'branch', 'node', 'only', 'skip', 'from', 'commit', 'env-file', 'into', 'key-name', 'root', 'serial', 'file', 'run', 'log', 'limit', 'confirm-lineage'],
  switches: ['json', 'check', 'include-ignored', 'no-retain', 'apply', 'allow-unpushed', 'rollback', 'break-lock', 'replace', 'allow-empty-state', 'force', 'yes', 'milestones'],
  repeated: ['app-image'],
} as const;

function parse(args: string[]): Flags | string {
  let parsed: CommandArgs<(typeof SPEC.values)[number], (typeof SPEC.switches)[number], (typeof SPEC.repeated)[number]>;
  try {
    parsed = parseCommandArgs(SPEC, args);
  } catch (err) {
    if (err instanceof UsageError) return err.message;
    throw err;
  }
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed.values)) {
    if (value === '') return `--${name} needs a value`;
    values[name] = value;
  }
  if (parsed.lists['app-image'].includes('')) return '--app-image needs a value';
  const on = (name: (typeof SPEC.switches)[number]): boolean => parsed.switches.has(name);
  return {
    positional: parsed.positionals,
    values,
    json: on('json'),
    check: on('check'),
    includeIgnored: on('include-ignored'),
    noRetain: on('no-retain'),
    apply: on('apply'),
    allowUnpushed: on('allow-unpushed'),
    rollback: on('rollback'),
    breakLock: on('break-lock'),
    replace: on('replace'),
    allowEmptyState: on('allow-empty-state'),
    force: on('force'),
    yes: on('yes'),
    milestones: on('milestones'),
    appImages: parsed.lists['app-image'],
  };
}

function usage(opts: DeployCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

const APP_IMAGE = /^([a-z0-9][a-z0-9_-]*)=([^@\s]+)@(sha256:[a-f0-9]{64})$/;

/** The images of `--app-image <app>=<repo:tag>@<digest>`, by app, or a usage problem. */
function appImages(values: string[]): Record<string, ImageRef> | string {
  const out: Record<string, ImageRef> = {};
  for (const v of values) {
    const m = APP_IMAGE.exec(v);
    if (!m) return `--app-image must be <app>=<repo:tag>@sha256:<64 hex>, got ${v}`;
    const [, app, image, digest] = m as unknown as [string, string, string, string];
    if (Object.hasOwn(out, app)) return `--app-image names app ${app} twice`;
    out[app] = { image, digest };
  }
  return out;
}

function release(f: Flags): { image?: string; digest?: string; id?: string; apps?: Record<string, ImageRef> } | string {
  const { image, digest, id } = f.values;
  if (f.appImages.length > 0) {
    if (image || digest) return '--app-image replaces --image and --digest';
    const apps = appImages(f.appImages);
    return typeof apps === 'string' ? apps : { apps, ...(id ? { id } : {}) };
  }
  if (!image) return '--image is required';
  if (!digest || !DIGEST_PATTERN.test(digest)) return '--digest must be sha256: and 64 hex characters';
  return { image, digest, ...(id ? { id } : {}) };
}

async function tenant(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const svc = opts.app.get(DEPLOY);
  const [verb, slug] = f.positional;
  if (verb === 'list') {
    const rows = await svc.tenants(f.values.env);
    if (f.json) opts.out(JSON.stringify(rows.map(({ path: _p, ...r }) => r)));
    else if (rows.length === 0) opts.out('no tenant folders under deploy/tenants');
    else for (const t of rows) opts.out(`${t.active ? 'on ' : 'off'} ${t.slug}/${t.env}${t.problem ? ` (${t.problem})` : ''}`);
    return 0;
  }
  if ((verb === 'enable' || verb === 'disable') && slug) {
    if (!f.values.env) return usage(opts, '--env is required');
    const t = await svc.setTenant(slug, f.values.env, verb === 'enable');
    opts.out(`${t.slug}/${t.env} is ${t.active ? 'on' : 'off'}`);
    return 0;
  }
  return usage(opts);
}

/**
 * `lw deploy static <folder>`: uploads a static site through the `staticSite` capability of `edge`,
 * with chunk retention and the probe of `edge.assets.probe`. Exit 1
 * for an `edge.*` error, and for each failure after the upload: the site is live then.
 */
async function staticSite(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const [folder, extra] = f.positional;
  if (folder === undefined) return usage(opts, 'static needs the folder of the site');
  if (extra !== undefined) return usage(opts, `unexpected argument ${extra}`);
  const project = f.values.project;
  if (project === undefined) return usage(opts, '--project is required');
  if (opts.staticSite === undefined) {
    opts.err('lw deploy static needs the edge module: run lw add edge and set edge.capabilities.staticSite');
    return 2;
  }
  if (!isAbsolute(folder) && opts.cwd === undefined) return usage(opts, 'static needs an absolute folder when no working directory is given');
  const dir = isAbsolute(folder) ? folder : join(opts.cwd as string, folder);
  let out: Awaited<ReturnType<StaticSiteHost['deployStatic']>>;
  try {
    out = await opts.staticSite.deployStatic(dir, {
      project,
      ...(f.values.provider !== undefined ? { provider: f.values.provider } : {}),
      ...(f.values.branch !== undefined ? { branch: f.values.branch } : {}),
      includeIgnored: f.includeIgnored,
      warn: opts.err,
      report: f.json ? opts.err : opts.out,
      ...(opts.archive !== undefined ? { archive: opts.archive } : {}),
      retain: !f.noRetain,
    });
  } catch (e) {
    if (!(e instanceof LaunchwrightError) || !e.code.startsWith('edge.')) throw e;
    opts.err(`${e.code}: ${e.message}`);
    return 1;
  }
  if (f.json) opts.out(JSON.stringify(out));
  else opts.out(`deployed ${out.project}: ${out.files} files, ${out.uploaded} uploaded, ${out.url}`);
  for (const failure of out.failures ?? []) opts.err(`lw deploy static: ${failure}`);
  return (out.failures ?? []).length > 0 ? 1 : 0;
}

/**
 * `lw deploy node prepare [target] [--node <name>]`: installs Docker and makes the folder on a
 * fresh node. Without `--node`, every fixed node of the target. Prints one line per node.
 */
async function nodeCmd(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const [sub, targetName, extra] = f.positional;
  if (sub !== 'prepare') return usage(opts, sub ? `unknown node subcommand ${sub}` : 'node needs a subcommand: prepare');
  if (extra !== undefined) return usage(opts, `unexpected argument ${extra}`);
  const { target, nodes } = await opts.app.get(DEPLOY).prepareNodes(targetName, f.values.node || undefined);
  if (f.json) opts.out(JSON.stringify({ target, nodes }));
  else for (const n of nodes) opts.out(`${n.outcome} ${n.node}: ${n.engine}, compose ${n.compose}`);
  return 0;
}

/**
 * `lw deploy backup restore <copy> --into <url>`: decrypts a database copy with the passphrase of
 * `--key-name` (default `BACKUP_ENCRYPTION_KEY`) from the env file of `--env`, and restores it.
 */
async function restoreCmd(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const [, copy, extra] = f.positional;
  if (copy === undefined) return usage(opts, 'backup restore needs the path of a database copy');
  if (extra !== undefined) return usage(opts, `unexpected argument ${extra}`);
  const into = f.values.into;
  if (into === undefined) return usage(opts, '--into is required');
  const keyName = f.values['key-name'] ?? 'BACKUP_ENCRYPTION_KEY';
  const passphrase = opts.envValues?.[keyName];
  if (!passphrase) {
    opts.err(`deploy.restore.key: ${keyName} is not set in the env file of --env`);
    return 2;
  }
  const cwd = opts.cwd ?? opts.app.get(DEPLOY).root;
  let r: Awaited<ReturnType<typeof restoreBackup>>;
  try {
    r = await restoreBackup({
      file: isAbsolute(copy) ? copy : join(cwd, copy),
      into,
      passphrase,
      replace: f.replace,
      cwd,
      env: opts.childEnv ?? { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
      ...(f.values.image !== undefined ? { image: f.values.image } : {}),
    });
  } catch (e) {
    if (!(e instanceof LaunchwrightError) || e.code !== 'deploy.restore.failed') throw e;
    opts.err(`${e.code}: ${e.message}`);
    return 1;
  }
  opts.out(`restored ${copy}: ${r.tablesAfter} tables (${r.tablesBefore} before)`);
  return 0;
}

/** The step names of a comma list flag, or undefined when the flag is absent. */
function names(value: string | undefined): string[] | undefined {
  return value === undefined ? undefined : value.split(',').map((n) => n.trim()).filter((n) => n !== '');
}

/** The store of `deploy.runStore.default`. Throws `deploy.run.store` that names the store when it cannot start. */
function runStoreOf(config: DeployConfig['runStore'], app: App, deps: RunStoreDeps): RunStore {
  try {
    return new RunStoreManager(config, app, deps).driver();
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code === 'deploy.run.store') throw cause;
    throw new LaunchwrightError('deploy.run.store', `run store ${config.default} cannot start: ${messageOf(cause)}`, { cause, context: { store: config.default } });
  }
}

/**
 * `lw deploy run <environment>`: the steps of `deploy/environments.toml` in order. One line per
 * step, then the JSON record. With `--json`, the step lines go to stderr and stdout holds the record.
 */
async function runCmd(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const [environment, extra] = f.positional;
  if (environment === undefined) return usage(opts, 'run needs the environment');
  if (extra !== undefined) return usage(opts, `unexpected argument ${extra}`);
  const { only, skip, from, commit, to } = f.values;
  if (to !== undefined && !f.rollback) return usage(opts, '--to goes with --rollback');
  if (f.rollback && (only !== undefined || skip !== undefined || from !== undefined)) return usage(opts, '--rollback runs the release and verify steps; it takes no --only, --skip or --from');
  const svc = opts.app.get(DEPLOY);
  // The run only registers the app, and the release env of each app comes from the env registry.
  await bindEnvRegistry(opts.app);
  const onlyNames = names(only);
  const skipNames = names(skip);
  const git = opts.git ?? execGit(svc.root);
  const section = opts.app.get(CONFIG).section<DeployConfig>('deploy');
  const { heartbeatMs, flushMs, progressMs, keepRuns } = section.runStore;
  // A plan run takes no lock and writes nothing, so it builds no store that could fail to start.
  const store = opts.runStore ?? (f.apply || f.rollback ? runStoreOf(section.runStore, opts.app, { git, root: svc.root }) : undefined);
  const outcome = await deployRun({
    environment,
    apply: f.apply,
    select: { ...(onlyNames ? { only: onlyNames } : {}), ...(skipNames ? { skip: skipNames } : {}), ...(from !== undefined ? { from } : {}) },
    ...(f.rollback ? { rollback: to !== undefined ? { to } : {} } : {}),
    ...(commit !== undefined ? { commit } : {}),
    allowUnpushed: f.allowUnpushed,
    breakLock: f.breakLock,
    allowEmptyState: f.allowEmptyState,
    keys: opts.runKeys ?? { values: {}, operatorKeys: [] },
    root: svc.root,
    targetsFile: section.file,
    lockTimeoutMs: section.lockTimeoutMs,
    steps: opts.app.get(DEPLOY_STEPS),
    git,
    ...(store ? { store } : {}),
    live: { heartbeatMs, flushMs, progressMs, keepRuns },
    clock: opts.app.get(CLOCK),
    hostname: opts.hostname ?? hostname(),
    out: f.json ? opts.err : opts.out,
    err: opts.err,
  });
  opts.out(JSON.stringify(outcome.record));
  return outcome.code;
}

/** The terminal prompt, when stdin is a terminal. */
function terminalPrompt(): ((question: string) => Promise<string>) | undefined {
  if (process.stdin.isTTY !== true) return undefined;
  return async (question) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  };
}

/**
 * The confirmation of `state restore`, or a usage problem. `--yes` answers it without a terminal.
 * `--force` asks on the terminal, unless `--yes` comes with `--confirm-lineage`, which names the
 * lineage that the primary holds now, so no forced push overwrites a state that nobody looked at.
 */
function restoreConfirm(f: Flags, opts: DeployCommandOptions): (() => Promise<boolean>) | string {
  if (f.values['confirm-lineage'] !== undefined && !(f.force && f.yes)) return '--confirm-lineage goes with --force --yes';
  if (f.yes && (!f.force || f.values['confirm-lineage'] !== undefined)) return async () => true;
  const prompt = opts.prompt ?? terminalPrompt();
  if (prompt === undefined) return f.force ? 'state restore --force needs the confirmation on a terminal, or --yes with --confirm-lineage <primary lineage|none>' : 'state restore needs a terminal for the confirmation, or --yes';
  const question = f.force ? 'Replace the primary state with -force? Type yes: ' : 'Push this state to the primary? Type yes: ';
  return async () => (await prompt(question)).trim() === 'yes';
}

/** The source of `state restore`, or a usage problem. */
function restoreSource(f: Flags, opts: DeployCommandOptions, root: string): StateRestoreSource | string {
  const { from, file, serial } = f.values;
  if ((from === undefined) === (file === undefined)) return 'state restore needs --from <mirror> or --file <path>, and not both';
  if (serial !== undefined && from === undefined) return '--serial goes with --from';
  if (serial !== undefined && !/^\d+$/.test(serial)) return '--serial must be a whole number';
  if (file !== undefined) return { file: isAbsolute(file) ? file : join(opts.cwd ?? root, file) };
  return { mirror: from as string, ...(serial !== undefined ? { serial: Number(serial) } : {}) };
}

function stateRow(r: StateStatusRow): string {
  const serial = r.serial === null ? 'no state' : `serial ${r.serial}, lineage ${r.lineage}${r.time ? `, at ${r.time}` : ''}`;
  return `${r.root} ${r.store}${r.required && r.role === 'mirror' ? ' (required)' : ''}: ${r.status}, ${serial}${r.error ? ` (${r.error})` : ''}`;
}

/** `lw deploy state restore`: exit 0 pushed, 1 cancelled, 2 a usage error. */
async function stateRestoreCmd(name: string, f: Flags, base: StateCommandOptions, opts: DeployCommandOptions): Promise<number> {
  const root = f.values.root;
  if (root === undefined) return usage(opts, 'state restore needs --root <root>');
  const source = restoreSource(f, opts, base.root);
  if (typeof source === 'string') return usage(opts, source);
  const confirm = restoreConfirm(f, opts);
  if (typeof confirm === 'string') return usage(opts, confirm);
  const expect = f.values['confirm-lineage'];
  const r = await restoreState(name, { root, source, force: f.force, confirm, ...(expect !== undefined ? { expectPrimary: expect } : {}) }, base);
  if (r.status === 'cancelled') {
    opts.err('state restore: not confirmed, nothing was pushed');
    return 1;
  }
  for (const w of r.writes) base.log(`mirror ${w.mirror}: ${w.status} serial ${w.serial}${w.code ? ` (${w.code})` : ''}`);
  if (f.json) opts.out(JSON.stringify(r));
  return 0;
}

/** The runs that `lw deploy runs` prints per environment when no `--limit` is given. */
const RUNS_LIMIT = 10;

interface RunsQuery {
  environment?: string;
  run?: string;
  log?: string;
  limit: number;
  json: boolean;
  /** `--milestones`: every milestone of each step of the run, read from its step logs. */
  milestones: boolean;
}

/** The query of `lw deploy runs`, or a usage problem. */
function runsQuery(f: Flags): RunsQuery | string {
  const [environment, extra] = f.positional;
  if (extra !== undefined) return `unexpected argument ${extra}`;
  const { run, log, limit } = f.values;
  if (log !== undefined && run === undefined) return '--log needs --run';
  if (run !== undefined && environment === undefined) return '--run needs the environment';
  if (log !== undefined && f.json) return '--log prints the stored log as text; it takes no --json';
  if (f.milestones && run === undefined) return '--milestones needs --run';
  if (f.milestones && log !== undefined) return '--milestones and --log do not go together';
  if (limit !== undefined && !/^[1-9][0-9]*$/.test(limit)) return `--limit must be a whole number above 0, got ${limit}`;
  return {
    ...(environment !== undefined ? { environment } : {}),
    ...(run !== undefined ? { run } : {}),
    ...(log !== undefined ? { log } : {}),
    limit: limit === undefined ? RUNS_LIMIT : Number(limit),
    json: f.json,
    milestones: f.milestones,
  };
}

/** Prints the stored log of one step, or names what the store lacks. Exit 1 when it holds no log. */
async function printStepLog(store: RunStore, environment: string, run: string, step: string, opts: DeployCommandOptions): Promise<number> {
  const text = await store.stepLog(environment, run, step);
  if (text === null) {
    opts.err(`run store ${store.name} holds no log of step ${step} of run ${run} in ${environment}`);
    return 1;
  }
  if (text !== '') for (const line of text.replace(/\n$/, '').split('\n')) opts.out(line);
  return 0;
}

/** Prints the runs of the query: one line per run, the step lines of `--run`, or the JSON array. */
async function printRuns(store: RunStore, q: RunsQuery, cfg: DeployConfig['runStore'], opts: DeployCommandOptions): Promise<number> {
  const now = opts.app.get(CLOCK).date();
  if (q.environment !== undefined && q.run !== undefined) {
    if (q.log !== undefined) return printStepLog(store, q.environment, q.run, q.log, opts);
    const found = await storeRun(store, q.environment, q.run, cfg.keepRuns);
    if (found === undefined) {
      opts.err(`run store ${store.name} holds no run ${q.run} in ${q.environment}`);
      return 1;
    }
    const viewed = withVerdicts([found], now, cfg.lostMs);
    const milestones = q.milestones ? await runMilestones(store, found) : undefined;
    if (q.json) opts.out(JSON.stringify(milestones ? withMilestones(viewed, milestones) : viewed));
    else for (const line of [...viewed.map((r) => runLine(r, now)), ...runStepLines(found, milestones)]) opts.out(line);
    return 0;
  }
  const viewed = withVerdicts(await storeRuns(store, q.environment, q.limit), now, cfg.lostMs);
  if (q.json) opts.out(JSON.stringify(viewed));
  else if (viewed.length === 0) opts.out(`run store ${store.name} holds no run${q.environment === undefined ? '' : ` of ${q.environment}`}`);
  else for (const r of viewed) opts.out(runLine(r, now));
  return 0;
}

/**
 * `lw deploy state status|restore <environment|target>`. The store keys and the seal key come from
 * the run key set. Exit 1 for a required mirror that is not ok, a Terraform failure, or a failed
 * required mirror after a push.
 */
async function stateCmd(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const [sub, name, extra] = f.positional;
  if (sub !== 'status' && sub !== 'restore') return usage(opts, sub === undefined ? 'state needs a subcommand: status or restore' : `unknown state subcommand ${sub}`);
  if (name === undefined) return usage(opts, `state ${sub} needs an environment or an aws target`);
  if (extra !== undefined) return usage(opts, `unexpected argument ${extra}`);
  const svc = opts.app.get(DEPLOY);
  const base: StateCommandOptions = {
    root: svc.root,
    env: opts.runKeys?.values ?? {},
    run: runId(opts.app.get(CLOCK).date()),
    log: f.json ? opts.err : opts.out,
    awsTarget: (target) => awsTargetOf(svc, target),
    ...opts.stateOptions,
  };
  try {
    if (sub === 'restore') return await stateRestoreCmd(name, f, base, opts);
    const { rows, ok } = await stateStatus(name, base);
    if (f.json) opts.out(JSON.stringify({ name, ok, rows }));
    else for (const r of rows) opts.out(stateRow(r));
    return ok ? 0 : 1;
  } catch (e) {
    if (!(e instanceof LaunchwrightError) || !(e.code.startsWith('deploy.terraform.') || e.code === 'deploy.state.mirror')) throw e;
    opts.err(`${e.code}: ${e.message}`);
    return 1;
  }
}

/**
 * `lw deploy runs [environment]`: the runs of the run store with a verdict, newest first.
 * `--run` adds the step lines of one run, `--milestones` the milestones of each of its steps,
 * `--log` prints a stored step log, `--json` prints the records with `verdict`. Exit 1 when the store cannot be built or read; the error names it.
 */
async function runsCmd(f: Flags, opts: DeployCommandOptions): Promise<number> {
  const q = runsQuery(f);
  if (typeof q === 'string') return usage(opts, q);
  const section = opts.app.get(CONFIG).section<DeployConfig>('deploy');
  let store: RunStore | undefined = opts.runStore;
  try {
    if (store === undefined) {
      const root = opts.app.get(DEPLOY).root;
      store = runStoreOf(section.runStore, opts.app, { git: opts.git ?? execGit(root), root });
    }
    return await printRuns(store, q, section.runStore, opts);
  } catch (e) {
    // A bad name is the caller's input: the command handler gives it exit 2.
    if (!(e instanceof LaunchwrightError) || !e.code.startsWith('deploy.run.') || e.code === 'deploy.run.store-name') throw e;
    const name = store?.name ?? section.runStore.default;
    opts.err(`${e.code}: ${e.message.startsWith('run store ') ? e.message : `run store ${name}: ${e.message}`}`);
    return 1;
  }
}

async function run(args: string[], opts: DeployCommandOptions): Promise<number> {
  const [verb, ...rest] = args;
  const f = parse(rest);
  if (typeof f === 'string') return usage(opts, f);
  if (verb === 'tenant') return tenant(f, opts);
  if (verb === 'static') return staticSite(f, opts);
  if (verb === 'node') return nodeCmd(f, opts);
  if (verb === 'run') return runCmd(f, opts);
  if (verb === 'runs') return runsCmd(f, opts);
  if (verb === 'backup' && f.positional[0] === 'restore') return restoreCmd(f, opts);
  if (verb === 'state') return stateCmd(f, opts);
  const svc = opts.app.get(DEPLOY);
  if (verb === 'cloudflare-ips') {
    const r = await svc.cloudflareIps(opts.fetch ?? globalFetch, f.check);
    if (f.check) {
      opts.out(r.same ? `${r.path} matches the list of Cloudflare` : `${r.path} is stale or missing: run lw deploy cloudflare-ips`);
      return r.same ? 0 : 1;
    }
    opts.out(r.same ? `${r.path} is current` : `wrote ${r.path}`);
    return 0;
  }
  const [targetName, extra] = f.positional;
  if (extra !== undefined) return usage(opts, `unexpected argument ${extra}`);
  const progress = { onEvent: f.json ? undefined : (e: Parameters<typeof renderEvent>[0]) => opts.out(renderEvent(e)) };
  const env = opts.runKeys ? { env: opts.runKeys.values } : {};

  if (verb === 'plan' || verb === 'apply') {
    const input = release(f);
    if (typeof input === 'string') return usage(opts, input);
    const scope = { ...env, ...(f.allowEmptyState ? { allowEmptyState: true } : {}) };
    if (verb === 'plan') {
      const { plan, tenants } = await svc.plan(targetName, input, scope);
      if (f.json) opts.out(planJson(plan, tenants));
      else for (const line of renderPlan(plan, tenants)) opts.out(line);
      return 0;
    }
    const { plan, result } = await svc.apply(targetName, input, { ...(progress.onEvent ? { onEvent: progress.onEvent } : {}), ...scope });
    if (f.json) opts.out(JSON.stringify({ release: withoutEnv(plan.release), result }));
    else for (const line of renderResult(result)) opts.out(line);
    return result.status === 'applied' ? 0 : 1;
  }
  if (verb === 'apps') {
    // Standard output stays `<app> <folder>`: the build step of deploy.yml reads it with `read -r app path`.
    for (const a of await svc.targetApps(targetName)) {
      opts.out(`${a.name} ${a.path}`);
      if (a.processes) opts.err(`${a.name}: processes ${a.processes.join(', ')} (of ${a.all?.join(', ')})`);
    }
    return 0;
  }
  if (verb === 'services') {
    const list = await svc.services(targetName);
    if (f.json) opts.out(JSON.stringify(list));
    else for (const line of renderServiceList(list)) opts.out(line);
    return 0;
  }
  if (verb === 'backup') {
    const r = await svc.installBackup(targetName);
    opts.out(`installed ${r.unit}.timer on ${r.nodes.join(', ')} of ${r.target}`);
    return 0;
  }
  if (verb === 'status') {
    const { target, nodes, last } = await svc.status(targetName, env);
    const verdict = statusVerdict(nodes, last);
    if (f.json) opts.out(JSON.stringify({ target, nodes: nodes.map((n) => ({ ...n, verdict: nodeVerdict(n, last) })), last: last ?? null, ...verdict }));
    else for (const line of renderStatus(target, nodes, last)) opts.out(line);
    return verdict.ok ? 0 : 1;
  }
  if (verb === 'rollback') {
    const { record, result } = await svc.rollback(targetName, f.values.to, { ...(progress.onEvent ? { onEvent: progress.onEvent } : {}), ...env });
    if (f.json) opts.out(JSON.stringify({ to: record, result }));
    else for (const line of renderResult(result)) opts.out(line);
    return result.status === 'applied' ? 0 : 1;
  }
  return usage(opts);
}

/**
 * The command spec. The CLI registers it under its name. `run` returns the exit code:
 * 0 done, 1 a stopped rollout, a status that is not ok or a run store that `lw deploy runs` cannot
 * read, 2 a usage error or a setup error
 * (`deploy.targets.*`, `deploy.target.*`, `deploy.release.*`, `deploy.apps.*`, `deploy.tenant.*`, `deploy.releases.*`,
 * `deploy.run.*`, `deploy.environments.*`, `deploy.step.*`, `deploy.restore.*`, `deploy.state.*`, `env.ci-secrets.*`).
 */
export const deployCommand = {
  name: 'deploy',
  summary: 'Plan, apply, read and roll back deploy targets; turn tenants on and off',
  app: 'boot' as const,
  subcommands: {
    static: { withModules: ['edge'], optionalModules: ['storage'], needs: [{ need: 'edge', as: 'staticSite' }, 'archive'] },
    // Register only: a boot builds every target driver, and the run names a missing key first.
    run: { app: 'register' as const, needs: ['runKeyConfig', { need: 'runKeySet', as: 'runKeys' }] },
    // Register only: a reader builds no target driver and needs no target key.
    runs: { app: 'register' as const },
    backup: { needs: [{ need: 'envFileValues', as: 'envValues' }] },
    // The run key set gives the store keys and the seal key, as for `run`.
    state: { app: 'register' as const, needs: ['runKeyConfig', { need: 'runKeySet', as: 'runKeys' }] },
    // The config keeps the env file of `--env`, which holds the target credentials. The run key set
    // gives the state store keys and the seal key of an aws target.
    plan: { needs: [{ need: 'runKeySet', as: 'runKeys' }] },
    apply: { needs: [{ need: 'runKeySet', as: 'runKeys' }] },
    rollback: { needs: [{ need: 'runKeySet', as: 'runKeys' }] },
    status: { needs: [{ need: 'runKeySet', as: 'runKeys' }] },
  },
  async run(args: string[], opts: DeployCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (e) {
      if (e instanceof LaunchwrightError && /^(deploy\.(targets|target|release|releases|apps|tenant|env|aws\.state|aws\.local-state|cloudflare|run|environments|step|restore|state)|env\.ci-secrets)\b/.test(e.code)) {
        opts.err(`${e.code}: ${e.message}`);
        return 2;
      }
      throw e;
    }
  },
};

export default deployCommand;
