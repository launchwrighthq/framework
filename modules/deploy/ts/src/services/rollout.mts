import { LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { type ApplyHooks, type ApplyResult, missingKeys, type NodeResult, type Plan, type Release, type RolloutEvent } from '../drivers/target/contract.mts';
import { sameDigest } from './digest.mts';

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
  /** One health probe of the node. */
  healthy(node: string): Promise<boolean>;
  /** The digest the node's app containers run, or null when they differ or none runs. */
  runningDigest(node: string): Promise<string | null>;
  /** Puts the node back on the release it ran before the switch. Returns that release id, or null when there was none. */
  revert(node: string): Promise<string | null>;
  /** The key names of the env file the node keeps itself. Names only, never a value. */
  keyNames?(node: string): Promise<string[]>;
  /** For a release with `apps`: the digest the node pulled for the image of each app, by app. */
  pulledDigests?(node: string, release: Release): Promise<Record<string, string | null>>;
  /** For a release with `apps`: the digest the containers of each app run, by app. */
  runningDigests?(node: string): Promise<Record<string, string | null>>;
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
}

/**
 * Runs a plan one node at a time.
 *
 * 0. Keys: with `release.requiredKeys`, each node to update must hold every key in the release
 *    env or in its own host env. One that lacks a key stops the rollout before any write.
 * 1. Prepare: every node to update writes the release and pulls its images. Nothing stops.
 * 2. Digest: every node's pulled digest must equal the built digest, for the image of each app
 *    too. One that differs stops the rollout here, before the first node changes.
 * 3. Roll: node by node, switch, then the health gate, then the running digest. The first node that
 *    fails goes back to its earlier release, and the rollout stops. The nodes after it are not
 *    touched and run the release they ran before.
 *
 * A stopped rollout returns `status: 'stopped'` with a code and a reason. It does not throw.
 */
export async function rollout(plan: Plan, ops: NodeOps, gate: GateOptions, hooks: ApplyHooks = {}): Promise<ApplyResult> {
  const release = plan.release;
  const emit = (e: RolloutEvent): void => hooks.onEvent?.(e);
  const sleep = gate.sleep ?? ((ms: number) => systemClock.sleep(ms));
  const results = new Map<string, NodeResult>(plan.nodes.map((n) => [n.node, { node: n.node, outcome: n.action === 'keep' ? 'unchanged' : 'skipped' }]));
  const todo = plan.nodes.filter((n) => n.action === 'update').map((n) => n.node);
  const done = (status: ApplyResult['status'], stop?: { code: string; reason: string }): ApplyResult => ({
    target: plan.target,
    release: release.id,
    status,
    nodes: plan.nodes.map((n) => results.get(n.node) as NodeResult),
    ...(stop ?? {}),
  });
  const fail = (node: string, detail: string): void => void results.set(node, { node, outcome: 'failed', detail });

  if ((release.requiredKeys ?? []).length > 0) {
    for (const node of todo) {
      let missing: string[];
      try {
        missing = missingKeys(release, ops.keyNames ? await ops.keyNames(node) : []);
      } catch (err) {
        emit({ node, step: 'keys', ok: false, detail: messageOf(err) });
        fail(node, messageOf(err));
        return done('stopped', { code: 'deploy.rollout.keys', reason: `${node}: cannot read its key names, no node changed: ${messageOf(err)}` });
      }
      if (missing.length > 0) {
        const reason = `${node} lacks ${missing.join(', ')} in the release env and its host env; no node changed`;
        emit({ node, step: 'keys', ok: false, detail: reason });
        fail(node, `lacks ${missing.join(', ')}`);
        return done('stopped', { code: 'deploy.rollout.keys', reason });
      }
      emit({ node, step: 'keys', ok: true });
    }
  }

  for (const node of todo) {
    try {
      await ops.prepare(node, release);
      emit({ node, step: 'pull', ok: true });
    } catch (err) {
      emit({ node, step: 'pull', ok: false, detail: messageOf(err) });
      fail(node, messageOf(err));
      return done('stopped', { code: 'deploy.rollout.prepare', reason: `${node}: prepare failed, no node changed: ${messageOf(err)}` });
    }
  }

  for (const node of todo) {
    let pulled: string | null;
    let appProblem: string | null = null;
    try {
      pulled = await ops.pulledDigest(node, release);
      appProblem = await appDigestProblem(node, release, ops.pulledDigests?.bind(ops), 'pulled');
    } catch (err) {
      pulled = null;
      emit({ node, step: 'digest', ok: false, detail: messageOf(err) });
    }
    if (!sameDigest(pulled, release.digest) || appProblem) {
      const reason = `${appProblem ?? `${node} pulled ${pulled ?? 'no image'}, the build is ${release.digest}`}; no node changed`;
      emit({ node, step: 'digest', ok: false, detail: reason });
      fail(node, appProblem ?? `pulled ${pulled ?? 'no image'}`);
      return done('stopped', { code: 'deploy.rollout.digest', reason });
    }
    emit({ node, step: 'digest', ok: true, detail: release.digest });
  }

  for (const node of todo) {
    let problem: { code: string; reason: string } | undefined;
    try {
      await ops.switchTo(node, release);
      emit({ node, step: 'switch', ok: true });
    } catch (err) {
      problem = { code: 'deploy.rollout.switch', reason: `${node}: switch failed: ${messageOf(err)}` };
      emit({ node, step: 'switch', ok: false, detail: messageOf(err) });
    }
    if (!problem) {
      let ok = false;
      let lastError: string | undefined;
      for (let i = 0; i < gate.attempts && !ok; i += 1) {
        if (i > 0) await sleep(gate.intervalMs);
        try {
          ok = await ops.healthy(node);
        } catch (err) {
          // A probe that cannot run counts as a failed probe. The last reason goes into the result.
          lastError = messageOf(err);
        }
      }
      emit({ node, step: 'health', ok, ...(lastError && !ok ? { detail: lastError } : {}) });
      if (!ok) problem = { code: 'deploy.rollout.unhealthy', reason: `${node} did not pass the health gate after ${gate.attempts} probes${lastError ? ` (last error: ${lastError})` : ''}` };
    }
    if (!problem) {
      const running = await ops.runningDigest(node);
      const appProblem = await appDigestProblem(node, release, ops.runningDigests?.bind(ops), 'runs');
      const ok = sameDigest(running, release.digest) && appProblem === null;
      emit({ node, step: 'verify', ok, detail: appProblem ?? running ?? 'no digest' });
      if (!ok) problem = { code: 'deploy.rollout.digest', reason: appProblem ?? `${node} runs ${running ?? 'no single digest'}, the build is ${release.digest}` };
    }
    if (problem) {
      try {
        const back = await ops.revert(node);
        emit({ node, step: 'revert', ok: back !== null, detail: back ?? 'no earlier release' });
        results.set(node, back === null ? { node, outcome: 'failed', detail: problem.reason } : { node, outcome: 'reverted', detail: `back on ${back}` });
      } catch (err) {
        emit({ node, step: 'revert', ok: false, detail: messageOf(err) });
        results.set(node, { node, outcome: 'failed', detail: `${problem.reason}; revert failed: ${messageOf(err)}` });
      }
      return done('stopped', { code: problem.code, reason: `${problem.reason}; the nodes after it were not changed` });
    }
    results.set(node, { node, outcome: 'updated' });
  }
  return done('applied');
}

/** Throws `deploy.plan.stale` when a plan belongs to another target. */
export function checkPlanTarget(plan: Plan, target: string, driver: string): void {
  if (plan.target !== target || plan.driver !== driver) {
    throw new LaunchwrightError('deploy.plan.stale', `the plan is for ${plan.driver} target ${plan.target}, not ${driver} target ${target}`, {
      context: { plan: plan.target, target },
    });
  }
}
