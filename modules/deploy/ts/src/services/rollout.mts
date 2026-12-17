import { LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { type ApplyHooks, type ApplyResult, type MigrateRun, missingKeys, type NodeResult, type OnceRequest, type OnceResult, type Plan, type Release, type RolloutEvent } from '../drivers/target/contract.mts';
import { sameDigest } from './digest.mts';

/**
 * What the digest gates of a rollout check. `primary`: the release digest. `release.apps`: the
 * image of each app it holds.
 */
export interface DigestGate {
  primary: boolean;
  release: Release;
}

/**
 * What the rollout needs from the nodes of one target. A target driver implements it over its own
 * transport (SSH for compose, a fake for tests).
 */
export interface NodeOps {
  /** Writes the release files and pulls the images. Stops nothing. */
  prepare(node: string, release: Release): Promise<void>;
  /** The digest of the image the node pulled for the release, or null when it has none. */
  pulledDigest(node: string, release: Release): Promise<string | null>;
  /** Stops the old containers and starts the release. */
  switchTo(node: string, release: Release): Promise<void>;
  /** One health probe of the node, after the switch to `release`. */
  healthy(node: string, release?: Release): Promise<boolean>;
  /** The digest the node's app containers run, or null when they differ or none runs. */
  runningDigest(node: string): Promise<string | null>;
  /** Puts the node back on the release it ran before the switch to `release`. Returns that release id, or null when there was none. */
  revert(node: string, release?: Release): Promise<string | null>;
  /** The key names of the env file the node keeps itself. Names only, never a value. */
  keyNames?(node: string): Promise<string[]>;
  /** For a release with `apps`: the digest the node pulled for the image of each app, by app. */
  pulledDigests?(node: string, release: Release): Promise<Record<string, string | null>>;
  /** For a release with `apps`: the digest the containers of each app run, by app. */
  runningDigests?(node: string): Promise<Record<string, string | null>>;
  /** The digest gates of a release that starts some services only. Absent: the release digest and the image of each app. */
  digestGate?(release: Release): DigestGate;
  /** Removes the unused images of a node after the rollout. */
  prune?(node: string): Promise<void>;
  /** Runs a command once in a one-off container of a service of `release`, on `node`. A target with the `once` capability has it. */
  runOnce?(node: string, release: Release, request: OnceRequest): Promise<OnceResult>;
}

/** The first app of a release whose digest in `found` differs from its build digest, or null. */
export function appMismatch(release: Release, found: Record<string, string | null>): { app: string; got: string | null; want: string } | null {
  for (const [app, part] of Object.entries(release.apps ?? {})) {
    const got = found[app] ?? null;
    if (!sameDigest(got, part.digest)) return { app, got, want: part.digest };
  }
  return null;
}

/** The digest check of one node for the images of each app: null when each matches, else the reason. */
async function appDigestProblem(node: string, release: Release, read: ((node: string, release: Release) => Promise<Record<string, string | null>>) | undefined, verb: string): Promise<string | null> {
  if (!release.apps || !read) return null;
  const bad = appMismatch(release, await read(node, release));
  return bad ? `${node} ${verb} ${bad.got ?? 'no image'} for app ${bad.app}, the build is ${bad.want}` : null;
}

/** The health gate: `attempts` probes, `intervalMs` apart. */
export interface GateOptions {
  attempts: number;
  intervalMs: number;
  sleep?: (ms: number) => Promise<void>;
  /** The clock of the migration run time, in milliseconds. Absent: the system clock. */
  now?: () => number;
}

/** Why a rollout stopped. */
interface Stop {
  code: string;
  reason: string;
}

/** The state of one rollout that its parts share. */
interface Run {
  plan: Plan;
  ops: NodeOps;
  gate: GateOptions;
  digests: DigestGate;
  results: Map<string, NodeResult>;
  /** The migration that ran to an exit code. */
  migrated?: MigrateRun;
  emit(e: RolloutEvent): void;
  fail(node: string, detail: string): void;
}

/**
 * Runs a plan one node at a time.
 *
 * 0. Keys: with `release.requiredKeys`, each node to update must hold every key in the release
 *    env or in its own host env. One that lacks a key stops the rollout before any write.
 * 1. Prepare: every node to update writes the release and pulls its images. Nothing stops.
 * 2. Digest: every node's pulled digest must equal the built digest, for the image of each app
 *    too. One that differs stops the rollout here, before the first node changes.
 * 3. Migrate: with `release.migrate`, one node runs the command once in a one-off container
 *    (`ops.runOnce`). A failed run stops the rollout here, before the first node changes.
 * 4. Roll: node by node, switch, then the health gate, then the running digest. The first node that
 *    fails goes back to its earlier release, and the rollout stops. The nodes after it are not
 *    touched and run the release they ran before.
 * 5. Prune: after the last node, each updated node removes its unused images, when its ops can.
 *
 * A migration that cannot run stops the rollout before step 0. No node to update runs no migration.
 * `ops.digestGate` narrows the digest checks of steps 2 and 4. A stopped rollout returns
 * `status: 'stopped'` with a code and a reason. It does not throw.
 */
export async function rollout(plan: Plan, ops: NodeOps, gate: GateOptions, hooks: ApplyHooks = {}): Promise<ApplyResult> {
  const results = new Map<string, NodeResult>(plan.nodes.map((n) => [n.node, { node: n.node, outcome: n.action === 'keep' ? 'unchanged' : 'skipped' }]));
  const run: Run = {
    plan,
    ops,
    gate,
    digests: ops.digestGate?.(plan.release) ?? { primary: true, release: plan.release },
    results,
    emit: (e) => hooks.onEvent?.(e),
    fail: (node, detail) => void results.set(node, { node, outcome: 'failed', detail }),
  };
  const done = (status: ApplyResult['status'], stop?: Stop): ApplyResult => ({
    target: plan.target,
    release: plan.release.id,
    status,
    nodes: plan.nodes.map((n) => results.get(n.node) as NodeResult),
    ...(stop ?? {}),
    ...(run.migrated ? { migrate: run.migrated } : {}),
  });
  const todo = plan.nodes.filter((n) => n.action === 'update').map((n) => n.node);
  const staged = stagedNodes(plan.release, todo);
  const stop = checkMigrate(run, todo) ?? (await checkKeys(run, staged)) ?? (await prepareNodes(run, staged)) ?? (await checkPulled(run, staged)) ?? (await migrateOnce(run, todo));
  if (stop) return done('stopped', stop);
  for (const node of todo) {
    const problem = await rollNode(run, node);
    if (problem) return done('stopped', { code: problem.code, reason: `${problem.reason}; the nodes after it were not changed` });
    results.set(node, { node, outcome: 'updated' });
  }
  await pruneNodes(run, todo);
  return done('applied');
}

/** Step 0: each node to update holds every required key. */
async function checkKeys(run: Run, todo: readonly string[]): Promise<Stop | null> {
  const release = run.plan.release;
  if ((release.requiredKeys ?? []).length === 0) return null;
  for (const node of todo) {
    let missing: string[];
    try {
      missing = missingKeys(release, run.ops.keyNames ? await run.ops.keyNames(node) : []);
    } catch (err) {
      run.emit({ node, step: 'keys', ok: false, detail: messageOf(err) });
      run.fail(node, messageOf(err));
      return { code: 'deploy.rollout.keys', reason: `${node}: cannot read its key names, no node changed: ${messageOf(err)}` };
    }
    if (missing.length > 0) {
      const reason = `${node} lacks ${missing.join(', ')} in the release env and its host env; no node changed`;
      run.emit({ node, step: 'keys', ok: false, detail: reason });
      run.fail(node, `lacks ${missing.join(', ')}`);
      return { code: 'deploy.rollout.keys', reason };
    }
    run.emit({ node, step: 'keys', ok: true });
  }
  return null;
}

/** Step 1: each node to update writes the release and pulls its images. */
async function prepareNodes(run: Run, todo: readonly string[]): Promise<Stop | null> {
  for (const node of todo) {
    try {
      await run.ops.prepare(node, run.plan.release);
      run.emit({ node, step: 'pull', ok: true });
    } catch (err) {
      run.emit({ node, step: 'pull', ok: false, detail: messageOf(err) });
      run.fail(node, messageOf(err));
      return { code: 'deploy.rollout.prepare', reason: `${node}: prepare failed, no node changed: ${messageOf(err)}` };
    }
  }
  return null;
}

/** Step 2: each node pulled the build digest of each image that the digest gate checks. */
async function checkPulled(run: Run, todo: readonly string[]): Promise<Stop | null> {
  const { release } = run.plan;
  const { primary } = run.digests;
  for (const node of todo) {
    let pulled: string | null = null;
    let appProblem: string | null = null;
    let error: string | null = null;
    try {
      if (primary) pulled = await run.ops.pulledDigest(node, release);
      appProblem = await appDigestProblem(node, run.digests.release, run.ops.pulledDigests?.bind(run.ops), 'pulled');
    } catch (err) {
      error = messageOf(err);
      run.emit({ node, step: 'digest', ok: false, detail: error });
    }
    if ((primary && !sameDigest(pulled, release.digest)) || appProblem !== null || error !== null) {
      const why = appProblem ?? (primary ? `${node} pulled ${pulled ?? 'no image'}, the build is ${release.digest}` : `${node}: ${error}`);
      run.emit({ node, step: 'digest', ok: false, detail: `${why}; no node changed` });
      run.fail(node, appProblem ?? (primary ? `pulled ${pulled ?? 'no image'}` : (error ?? '')));
      return { code: 'deploy.rollout.digest', reason: `${why}; no node changed` };
    }
    run.emit({ node, step: 'digest', ok: true, detail: primary ? release.digest : 'no release digest to check' });
  }
  return null;
}

/** The node of the migration: `migrate.node`, else the first node to update. */
function migrateNode(release: Release, todo: readonly string[]): string | undefined {
  return release.migrate?.node ?? todo[0];
}

/**
 * The nodes that get the key check, the release files and the pull: the nodes to update, and the
 * node of the migration when the plan keeps it. Its one-off container needs the files of the new
 * release, and the rollout never switches it.
 */
function stagedNodes(release: Release, todo: readonly string[]): readonly string[] {
  const node = release.migrate === undefined || todo.length === 0 ? undefined : migrateNode(release, todo);
  return node === undefined || todo.includes(node) ? todo : [...todo, node];
}

/** Before step 0: the migration names a node of the plan, and the ops can run a one-off container. */
function checkMigrate(run: Run, todo: readonly string[]): Stop | null {
  const { release, target } = run.plan;
  const node = migrateNode(release, todo);
  if (release.migrate === undefined || todo.length === 0 || node === undefined) return null;
  const nodes = run.plan.nodes.map((n) => n.node);
  if (!nodes.includes(node)) return { code: 'deploy.step.config', reason: `the migration names node ${node}, which target ${target} lacks (nodes: ${nodes.join(', ')}); no node changed` };
  if (run.ops.runOnce === undefined) return { code: 'deploy.step.config', reason: `target ${target} cannot run a one-off container, so it cannot run the migration; no node changed` };
  return null;
}

/** Step 3: the migration runs once on its node. Null when it exits 0, or when the release has none. */
async function migrateOnce(run: Run, todo: readonly string[]): Promise<Stop | null> {
  const { release } = run.plan;
  const migrate = release.migrate;
  const node = migrateNode(release, todo);
  if (migrate === undefined || todo.length === 0 || node === undefined || run.ops.runOnce === undefined) return null;
  const now = run.gate.now ?? (() => systemClock.now());
  const started = now();
  const log = (line: string): void => run.emit({ node, step: 'migrate', ok: true, detail: line });
  const request: OnceRequest = { service: migrate.service, command: migrate.command, name: `lw-migrate-${release.id}`, timeoutMs: migrate.timeoutMs, log };
  let result: OnceResult;
  try {
    result = await run.ops.runOnce(node, release, request);
  } catch (err) {
    run.emit({ node, step: 'migrate', ok: false, detail: messageOf(err) });
    run.fail(node, `migration failed: ${messageOf(err)}`);
    return { code: err instanceof LaunchwrightError ? err.code : 'deploy.release.migrate', reason: `${node}: the migration in service ${migrate.service} failed, no node changed: ${messageOf(err)}` };
  }
  const ms = now() - started;
  run.migrated = { node, service: migrate.service, exit: result.exit, ms };
  run.emit({ node, step: 'migrate', ok: result.exit === 0, detail: `${migrate.service} exited ${result.exit} after ${ms} ms` });
  if (result.exit === 0) return null;
  run.fail(node, `migration exited ${result.exit}`);
  return { code: 'deploy.release.migrate', reason: `${node}: the migration in service ${migrate.service} exited ${result.exit}, no node changed. Last lines:\n${result.tail.join('\n')}` };
}

/** Step 4 for one node: switch, health gate, running digest, and a revert when one of them fails. */
async function rollNode(run: Run, node: string): Promise<Stop | null> {
  const problem = await switchAndGate(run, node);
  if (!problem) return null;
  try {
    const back = await run.ops.revert(node, run.plan.release);
    run.emit({ node, step: 'revert', ok: back !== null, detail: back ?? 'no earlier release' });
    run.results.set(node, back === null ? { node, outcome: 'failed', detail: problem.reason } : { node, outcome: 'reverted', detail: `back on ${back}` });
  } catch (err) {
    run.emit({ node, step: 'revert', ok: false, detail: messageOf(err) });
    run.results.set(node, { node, outcome: 'failed', detail: `${problem.reason}; revert failed: ${messageOf(err)}` });
  }
  return problem;
}

/** The switch of one node, then its health gate and its running digest. Null when each passes. */
async function switchAndGate(run: Run, node: string): Promise<Stop | null> {
  const { release } = run.plan;
  try {
    await run.ops.switchTo(node, release);
    run.emit({ node, step: 'switch', ok: true });
  } catch (err) {
    run.emit({ node, step: 'switch', ok: false, detail: messageOf(err) });
    return { code: 'deploy.rollout.switch', reason: `${node}: switch failed: ${messageOf(err)}` };
  }
  const health = await healthGate(run, node);
  if (health) return health;
  const running = run.digests.primary ? await run.ops.runningDigest(node) : null;
  const appProblem = await appDigestProblem(node, run.digests.release, run.ops.runningDigests?.bind(run.ops), 'runs');
  const ok = (!run.digests.primary || sameDigest(running, release.digest)) && appProblem === null;
  run.emit({ node, step: 'verify', ok, detail: appProblem ?? running ?? 'no digest' });
  return ok ? null : { code: 'deploy.rollout.digest', reason: appProblem ?? `${node} runs ${running ?? 'no single digest'}, the build is ${release.digest}` };
}

/** The health gate of one node: `attempts` probes, `intervalMs` apart. Null when a probe passes. */
async function healthGate(run: Run, node: string): Promise<Stop | null> {
  const sleep = run.gate.sleep ?? ((ms: number) => systemClock.sleep(ms));
  let ok = false;
  let lastError: string | undefined;
  for (let i = 0; i < run.gate.attempts && !ok; i += 1) {
    if (i > 0) await sleep(run.gate.intervalMs);
    try {
      ok = await run.ops.healthy(node, run.plan.release);
    } catch (err) {
      // A probe that cannot run counts as a failed probe. The last reason goes into the result.
      lastError = messageOf(err);
    }
  }
  run.emit({ node, step: 'health', ok, ...(lastError && !ok ? { detail: lastError } : {}) });
  if (ok) return null;
  return { code: 'deploy.rollout.unhealthy', reason: `${node} did not pass the health gate after ${run.gate.attempts} probes${lastError ? ` (last error: ${lastError})` : ''}` };
}

/** Step 5: each updated node removes its unused images. A failed prune stays in the node detail; the release stands. */
async function pruneNodes(run: Run, todo: readonly string[]): Promise<void> {
  if (run.ops.prune === undefined) return;
  for (const node of todo) {
    try {
      await run.ops.prune(node);
    } catch (err) {
      run.results.set(node, { node, outcome: 'updated', detail: `image prune failed: ${messageOf(err)}` });
    }
  }
}

/** Throws `deploy.plan.stale` when a plan belongs to another target. */
export function checkPlanTarget(plan: Plan, target: string, driver: string): void {
  if (plan.target !== target || plan.driver !== driver) {
    throw new LaunchwrightError('deploy.plan.stale', `the plan is for ${plan.driver} target ${plan.target}, not ${driver} target ${target}`, {
      context: { plan: plan.target, target },
    });
  }
}
