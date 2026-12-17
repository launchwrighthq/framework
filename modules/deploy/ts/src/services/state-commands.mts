// `lw deploy state status` and `lw deploy state restore`: compare the primary store of each Terraform
// root with its mirrors, and push a mirror copy or a file back to the primary. No state body reaches
// a log line or a return value.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { errorCode, LaunchwrightError } from '@launchwrighthq/kernel';
import { infraStepConfig, projectName } from '../drivers/step/infra.mts';
import type { MirrorWrite, StateMirror, StateRef, StateVersion } from '../drivers/tfstate/contract.mts';
import { type AwsTargetConfig, namesStateDriver } from './aws-target-config.mts';
import { DeferredAwsTarget } from './aws-target-deferred.mts';
import { awsStateDriver, awsStateRef, awsTerraformEnv, awsWorkDir, copyAwsRoots } from './aws-target-state.mts';
import type { DeployService } from './deployer.mts';
import { ENVIRONMENTS_FILE, loadEnvironments, type StepEntry } from './environments.mts';
import { parseState, type StateFacts, withSerial } from './state-file.mts';
import { stateSealOf, syncMirrors } from './state-mirrors.mts';
import { type MirrorBuilders, StateRun, stateMirrors } from './state-run.mts';
import { CliTerraformRunner, type TerraformRunner } from './terraform.mts';
import { stateDriverFor } from './tfstate-config.mts';
import type { StateDriverOptions } from './tfstate-settings.mts';

/** How a store compares with the primary state of a root. */
export type StoreStatus = 'ok' | 'behind' | 'diverged' | 'lineage' | 'missing';

/** One row of `lw deploy state status`: one store of one root. */
export interface StateStatusRow {
  root: string;
  /** `primary`, or the name of the mirror. */
  store: string;
  role: 'primary' | 'mirror';
  required: boolean;
  lineage: string | null;
  serial: number | null;
  /** When the store wrote the newest copy, in ISO 8601. The primary row has none: `terraform state pull` gives no time. */
  time?: string;
  status: StoreStatus;
  /** The error code of a mirror that could not be read. */
  error?: string;
}

export interface StateCommandOptions {
  /** The project root. */
  root: string;
  /** The run env: the store keys and the seal key. */
  env: Readonly<Record<string, string>>;
  /** The run id that each mirror copy of a restore records. */
  run: string;
  /** Prints one line for the operator. */
  log(line: string): void;
  /** The settings of the aws target of a name, or undefined when no aws target has that name. */
  awsTarget(name: string): Promise<AwsTargetConfig | undefined>;
  /** The Terraform runner of each `state` table. Default: the `terraform` CLI. Tests pass a fake. */
  terraform?: (env: Readonly<Record<string, string>>) => TerraformRunner;
  /** The mirror builders and the HCP API fetch. Tests pass fakes. */
  state?: MirrorBuilders & Pick<StateDriverOptions, 'request'>;
}

/** The roots of one `state` table, with its primary, its mirrors and its Terraform runner. */
interface StateScope {
  run: StateRun;
  tf: TerraformRunner;
  roots: Array<{ ref: StateRef; dir: string }>;
  /** Makes the root folders ready for `init`: the aws target copies its Terraform roots. */
  prepare(): Promise<void>;
}

/** The source of a restore: the newest or one serial of a mirror, or a state file. */
export type StateRestoreSource = { mirror: string; serial?: number } | { file: string };

export interface StateRestoreInput {
  /** The folder name of the root. */
  root: string;
  source: StateRestoreSource;
  /** Passes `-force` to `terraform state push`. */
  force: boolean;
  /** Asks the operator after the summary lines. False stops the restore before the push. */
  confirm(): Promise<boolean>;
  /** The lineage that the primary must hold now, or `none` for an empty primary. Another one stops the restore. */
  expectPrimary?: string;
}

export interface StateRestoreResult {
  status: 'pushed' | 'cancelled';
  root: string;
  /** The serial that the primary holds after the push. */
  serial?: number;
  writes: MirrorWrite[];
}

/** The settings of the aws target `name` of the deploy service, or undefined when it is no aws target. */
export async function awsTargetOf(svc: Pick<DeployService, 'file' | 'target'>, name: string): Promise<AwsTargetConfig | undefined> {
  let names: string[];
  try {
    names = Object.keys((await svc.file()).targets);
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'deploy.targets.missing') return undefined;
    throw err;
  }
  if (!names.includes(name)) return undefined;
  const { driver } = await svc.target(name);
  return driver instanceof DeferredAwsTarget ? driver.config : undefined;
}

function runnerOf(opts: StateCommandOptions, fallback: () => TerraformRunner): TerraformRunner {
  return opts.terraform?.(opts.env) ?? fallback();
}

/** The scope of one `infra` step entry, or undefined when the entry has no `state` table. */
async function infraScope(entry: StepEntry, environment: string, opts: StateCommandOptions): Promise<StateScope | undefined> {
  const parsed = infraStepConfig.safeParse(entry.settings);
  if (!parsed.success) {
    throw new LaunchwrightError('deploy.state.config', `step ${entry.name} of environment ${environment}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, {
      cause: parsed.error,
      context: { environment, step: entry.name },
    });
  }
  const cfg = parsed.data;
  const state = cfg.state;
  if (state === undefined) return undefined;
  const project = await projectName(opts.root, state);
  const request = opts.state?.request;
  const driver = stateDriverFor(state, { rootCount: cfg.roots.length, projectRoot: opts.root, ...(request ? { request } : {}) });
  const builders = opts.state ? { builders: opts.state } : {};
  const mirrors = stateMirrors(state.mirrors, { env: opts.env, project, environment, keep: state.keep, ...stateSealOf(state), ...builders });
  return {
    run: new StateRun({ driver, mirrors, env: opts.env, run: opts.run, log: opts.log }),
    tf: runnerOf(opts, () => new CliTerraformRunner({ env: { ...opts.env }, timeoutMs: cfg.terraformTimeoutMs })),
    roots: cfg.roots.map((r) => ({ ref: { project, environment, root: basename(r) }, dir: resolve(opts.root, r) })),
    prepare: async () => {},
  };
}

function awsScope(cfg: AwsTargetConfig, opts: StateCommandOptions): StateScope {
  const state = cfg.state;
  const ref = awsStateRef(cfg);
  const builders = opts.state ? { builders: opts.state } : {};
  const mirrors = stateMirrors(state.mirrors, { env: opts.env, project: ref.project, environment: ref.environment, keep: state.keep, ...stateSealOf(state), ...builders });
  const run = new StateRun({ driver: awsStateDriver(cfg, opts.state?.request), mirrors, env: opts.env, run: opts.run, log: opts.log, legacy: !namesStateDriver(state) });
  return {
    run,
    tf: runnerOf(opts, () => new CliTerraformRunner({ binary: cfg.terraformBinary, env: { ...run.childEnv(), ...awsTerraformEnv(cfg) }, timeoutMs: cfg.terraformTimeoutMs })),
    roots: [{ ref, dir: awsWorkDir(cfg) }],
    prepare: async () => {
      await copyAwsRoots(cfg);
    },
  };
}

/**
 * The scopes of `name`: the `infra` step entries with a `state` table of the environment of that
 * name, else the aws target of that name. Throws `deploy.state.unknown` when neither exists.
 */
async function stateScopes(name: string, opts: StateCommandOptions): Promise<StateScope[]> {
  const path = join(opts.root, ENVIRONMENTS_FILE);
  const file = existsSync(path) ? await loadEnvironments(path) : undefined;
  const environment = file !== undefined && Object.hasOwn(file.environments, name) ? file.environments[name] : undefined;
  const scopes: StateScope[] = [];
  for (const entry of environment?.steps ?? []) {
    const scope = entry.kind === 'infra' ? await infraScope(entry, name, opts) : undefined;
    if (scope !== undefined) scopes.push(scope);
  }
  if (scopes.length > 0) return scopes;
  const aws = await opts.awsTarget(name);
  if (aws !== undefined) return [awsScope(aws, opts)];
  throw new LaunchwrightError(
    'deploy.state.unknown',
    `${name} is neither an environment with an infra step that has a state table nor an aws target. Name one of them.`,
    { context: { name } },
  );
}

/** The state of the primary store of a root after `init`, or null when it holds none. */
async function pullPrimary(scope: StateScope, ref: StateRef, dir: string): Promise<{ bytes: Uint8Array; facts: StateFacts } | null> {
  await scope.run.init(scope.tf, dir, ref);
  const bytes = await scope.tf.statePull(dir);
  return bytes === null ? null : { bytes, facts: parseState(bytes) };
}

/** How the copies of a mirror, oldest first, compare with the primary state. */
export function compareCopies(primary: Pick<StateFacts, 'lineage' | 'serial' | 'sha256'> | null, versions: readonly StateVersion[]): StoreStatus {
  const newest = versions.at(-1);
  if (newest === undefined) return primary === null ? 'ok' : 'missing';
  if (primary === null) return 'diverged';
  if (newest.lineage !== primary.lineage) return 'lineage';
  const same = versions.findLast((v) => v.serial === primary.serial);
  if (same !== undefined && same.sha256 !== primary.sha256) return 'diverged';
  if (newest.serial < primary.serial) return 'behind';
  return newest.serial === primary.serial ? 'ok' : 'diverged';
}

/** The row of one mirror. A mirror that cannot be read is `missing`, with the error code. */
async function mirrorRow(mirror: StateMirror, ref: StateRef, primary: StateFacts | null): Promise<StateStatusRow> {
  const base = { root: ref.root, store: mirror.name, role: 'mirror' as const, required: mirror.required };
  let versions: StateVersion[];
  try {
    versions = await mirror.versions(ref);
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    return { ...base, lineage: null, serial: null, status: 'missing', error: errorCode(err) };
  }
  const newest = versions.at(-1);
  const time = newest?.time;
  return { ...base, lineage: newest?.lineage ?? null, serial: newest?.serial ?? null, ...(time !== undefined ? { time } : {}), status: compareCopies(primary, versions) };
}

/**
 * One row per root and store of `name`. It inits each root and pulls the primary state, lists the
 * copies of each mirror, and writes nothing to a store. `ok` is false when a required mirror is not `ok`.
 */
export async function stateStatus(name: string, opts: StateCommandOptions): Promise<{ rows: StateStatusRow[]; ok: boolean }> {
  const rows: StateStatusRow[] = [];
  for (const scope of await stateScopes(name, opts)) {
    try {
      await scope.prepare();
      for (const { ref, dir } of scope.roots) {
        const primary = (await pullPrimary(scope, ref, dir))?.facts ?? null;
        rows.push({ root: ref.root, store: 'primary', role: 'primary', required: true, lineage: primary?.lineage ?? null, serial: primary?.serial ?? null, status: primary === null ? 'missing' : 'ok' });
        for (const mirror of scope.run.mirrors) rows.push(await mirrorRow(mirror, ref, primary));
      }
    } finally {
      await scope.run.finish();
    }
  }
  return { rows, ok: rows.every((r) => r.role === 'primary' || !r.required || r.status === 'ok') };
}

/** The one root of that folder name. Throws `deploy.state.root` for no root or for two. */
function findRoot(scopes: readonly StateScope[], root: string): { scope: StateScope; ref: StateRef; dir: string } {
  const found = scopes.flatMap((scope) => scope.roots.filter((r) => r.ref.root === root).map((r) => ({ scope, ...r })));
  if (found.length === 1) return found[0] as { scope: StateScope; ref: StateRef; dir: string };
  const known = scopes.flatMap((s) => s.roots.map((r) => r.ref.root));
  const why = found.length === 0 ? `no root ${root} (known: ${known.join(', ')})` : `two state tables hold a root ${root}`;
  throw new LaunchwrightError('deploy.state.root', `state restore: ${why}`, { context: { root, known } });
}

/** The bytes of the restore source and a label for the summary. */
async function readSource(scope: StateScope, ref: StateRef, source: StateRestoreSource): Promise<{ bytes: Uint8Array; label: string }> {
  if ('file' in source) {
    try {
      return { bytes: await readFile(source.file), label: `file ${source.file}` };
    } catch (cause) {
      throw new LaunchwrightError('deploy.state.file', `cannot read the state file ${source.file}`, { cause, context: { file: source.file } });
    }
  }
  const mirror = scope.run.mirrors.find((m) => m.name === source.mirror);
  if (mirror === undefined) {
    const known = scope.run.mirrors.map((m) => m.name);
    throw new LaunchwrightError('deploy.state.unknown-mirror', `root ${ref.root} has no mirror ${source.mirror} (known: ${known.join(', ') || 'none'})`, {
      context: { root: ref.root, mirror: source.mirror, known },
    });
  }
  return { bytes: await mirror.read(ref, source.serial), label: `mirror ${mirror.name}` };
}

/** Why a push of `source` replaces content of the primary, or '' when it does not. */
function pushRisk(source: StateFacts, primary: StateFacts): string {
  if (source.lineage !== primary.lineage) return 'has another lineage than the primary';
  if (source.serial < primary.serial) return `has a lower serial than the primary (${primary.serial})`;
  if (source.serial === primary.serial && source.sha256 !== primary.sha256) return 'has the serial of the primary with other content';
  return '';
}

/**
 * Throws `deploy.state.restore` without `force` for a source of another lineage, a lower serial, or
 * the same serial with other content. The check reads the serial of the source, before restore
 * raises it, so the raised serial never hides a rollback.
 */
function checkPush(source: StateFacts, primary: StateFacts | null, ref: StateRef, force: boolean): void {
  if (force || primary === null) return;
  const why = pushRisk(source, primary);
  if (why === '') return;
  throw new LaunchwrightError('deploy.state.restore', `The copy of root ${ref.root} at serial ${source.serial} ${why}. Terraform refuses it: pass --force to replace the primary state.`, {
    context: { root: ref.root, serial: source.serial, primarySerial: primary.serial },
  });
}

/**
 * The newest serial of a mirror, or undefined when it holds none. An optional mirror that cannot be
 * listed logs a line and counts as empty. A required one throws.
 */
async function mirrorSerial(mirror: StateMirror, ref: StateRef, log: (line: string) => void): Promise<number | undefined> {
  try {
    return (await mirror.versions(ref)).at(-1)?.serial;
  } catch (err) {
    if (mirror.required || !(err instanceof LaunchwrightError)) throw err;
    log(`mirror ${mirror.name} cannot be listed (${errorCode(err)}): its serial is not counted`);
    return undefined;
  }
}

/**
 * The serial of the restored state: one above the highest serial of the primary and of each mirror,
 * or the serial of the source when that is higher. Each store then sees the restore as the newest
 * version, so no mirror holds a higher serial that reads as diverged.
 */
async function restoredSerial(scope: StateScope, ref: StateRef, source: StateFacts, primary: StateFacts | null, log: (line: string) => void): Promise<number> {
  let highest = primary?.serial ?? -1;
  for (const mirror of scope.run.mirrors) highest = Math.max(highest, (await mirrorSerial(mirror, ref, log)) ?? -1);
  return Math.max(source.serial, highest + 1);
}

/**
 * Pushes the restored state and returns what the primary then holds. Terraform gives a state that
 * it pushes into an empty store a new lineage and serial 1. A driver with a `seed` writes the first
 * state of an empty store through the API of the store instead, with the lineage of the source.
 * Another empty store keeps the pushed lineage only once it holds a state, so the restore pushes a
 * second time with -force.
 */
async function pushRestored(scope: StateScope, target: { ref: StateRef; dir: string }, body: Uint8Array, lineage: string, opts: { force: boolean; empty: boolean }): Promise<Uint8Array> {
  const { ref, dir } = target;
  if (opts.empty && (await scope.run.seed(ref, body))) {
    const held = (await scope.tf.statePull(dir)) ?? body;
    return checkLineage(held, lineage);
  }
  await scope.tf.statePush(dir, body, { force: opts.force });
  let pushed = (await scope.tf.statePull(dir)) ?? body;
  if (opts.empty && parseState(pushed).lineage !== lineage) {
    await scope.tf.statePush(dir, body, { force: true });
    pushed = (await scope.tf.statePull(dir)) ?? body;
  }
  return checkLineage(pushed, lineage);
}

/** The state the primary holds, or `deploy.state.restore` when it holds another lineage than the source. */
function checkLineage(pushed: Uint8Array, lineage: string): Uint8Array {
  const held = parseState(pushed).lineage;
  if (held !== lineage) {
    throw new LaunchwrightError('deploy.state.restore', `The primary holds lineage ${held} after the push, not the lineage ${lineage} of the source`, { context: { lineage, held } });
  }
  return pushed;
}

/**
 * Refuses a source of another lineage than a primary that keeps its lineage, such as an HCP
 * Terraform workspace, before any push. Its refusal would come after Terraform took the lock.
 */
function checkFixedLineage(scope: StateScope, ref: StateRef, source: StateFacts, primary: StateFacts | null): void {
  if (primary === null || primary.lineage === source.lineage || !scope.run.fixedLineage) return;
  throw new LaunchwrightError(
    'deploy.state.restore',
    `State of root ${ref.root}: the primary keeps lineage ${primary.lineage} and refuses lineage ${source.lineage} of the source, also with --force. Restore into a new empty workspace, which takes the lineage of the source.`,
    { context: { root: ref.root, lineage: source.lineage, primaryLineage: primary.lineage } },
  );
}

/**
 * Restores the state of one root: reads the source, prints the source and the primary lineage and
 * serial, asks for the confirmation, pushes the source with the next serial to the primary, then
 * writes the state that the primary holds to each mirror. The state goes to Terraform on stdin.
 */
export async function restoreState(name: string, input: StateRestoreInput, opts: StateCommandOptions): Promise<StateRestoreResult> {
  const { scope, ref, dir } = findRoot(await stateScopes(name, opts), input.root);
  try {
    const source = await readSource(scope, ref, input.source);
    const facts = parseState(source.bytes);
    await scope.prepare();
    const primary = (await pullPrimary(scope, ref, dir))?.facts ?? null;
    opts.log(`root ${ref.root}`);
    opts.log(`source ${source.label}: lineage ${facts.lineage}, serial ${facts.serial}`);
    opts.log(primary === null ? 'primary: no state' : `primary: lineage ${primary.lineage}, serial ${primary.serial}`);
    const held = primary?.lineage ?? 'none';
    if (input.expectPrimary !== undefined && input.expectPrimary !== held) {
      throw new LaunchwrightError('deploy.state.restore', `State of root ${ref.root}: the primary holds lineage ${held}, not the confirmed lineage ${input.expectPrimary}. Nothing was pushed.`, {
        context: { root: ref.root, held, confirmed: input.expectPrimary },
      });
    }
    checkPush(facts, primary, ref, input.force);
    checkFixedLineage(scope, ref, facts, primary);
    const next = await restoredSerial(scope, ref, facts, primary, opts.log);
    opts.log(`the restored state gets serial ${next} or above`);
    if (!(await input.confirm())) return { status: 'cancelled', root: ref.root, writes: [] };
    const body = next === facts.serial ? source.bytes : withSerial(source.bytes, next);
    const pushed = await pushRestored(scope, { ref, dir }, body, facts.lineage, { force: input.force, empty: primary === null });
    const serial = parseState(pushed).serial;
    opts.log(`pushed ${source.label} to the primary of root ${ref.root}: serial ${serial}`);
    const writes = await syncMirrors(scope.run.mirrors, ref, pushed, opts.run);
    return { status: 'pushed', root: ref.root, serial, writes };
  } finally {
    await scope.run.finish();
  }
}
