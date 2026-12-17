import type { ApplyResult, NodeStatus, Plan, RolloutEvent } from '../drivers/target/contract.mts';
import { withoutEnv } from '../drivers/target/contract.mts';
import type { ReleaseRecord } from './releases.mts';
import { sameDigest } from './digest.mts';

const short = (digest: string | null): string => (digest ? digest.replace(/^sha256:/, '').slice(0, 12) : '-');

/** The text of a plan. It shows the env digest change, and never an env value. */
export function renderPlan(plan: Plan, tenants: string[]): string[] {
  const lines = [`target ${plan.target} (${plan.driver}): release ${plan.release.id} ${plan.release.image} ${short(plan.release.digest)}`];
  for (const [app, p] of Object.entries(plan.release.apps ?? {})) lines.push(`  app    ${app.padEnd(24)} ${p.image} ${short(p.digest)}`);
  for (const n of plan.nodes) {
    const env = plan.envDigest && n.envFrom !== undefined && !sameDigest(n.envFrom, plan.envDigest) ? ` env ${short(n.envFrom)} -> ${short(plan.envDigest)}` : '';
    lines.push(`  ${n.action.padEnd(6)} ${n.node.padEnd(24)} ${short(n.from)} -> ${short(n.to)}${env}`);
  }
  for (const note of plan.notes) lines.push(`  note: ${note}`);
  lines.push(`  tenants on: ${tenants.length ? tenants.join(', ') : 'none'}`);
  return lines;
}

/** One progress line of a rollout. */
export function renderEvent(e: RolloutEvent): string {
  return `  ${e.ok ? 'ok  ' : 'FAIL'} ${(e.node ?? '*').padEnd(24)} ${e.step}${e.detail ? `: ${e.detail}` : ''}`;
}

/**
 * The milestone of a rollout event in a deploy run: `<target>/<node>: <step> ok`, or
 * `<step> failed: <detail>`. An event of the whole target names the target only.
 */
export function eventMilestone(target: string, e: RolloutEvent): string {
  const where = e.node === null ? target : `${target}/${e.node}`;
  return `${where}: ${e.step} ${e.ok ? 'ok' : `failed${e.detail ? `: ${e.detail}` : ''}`}`;
}

/** The text of an apply or rollback result. */
export function renderResult(r: ApplyResult): string[] {
  const lines = [`${r.status === 'applied' ? 'applied' : 'STOPPED'} release ${r.release} on ${r.target}${r.code ? ` (${r.code})` : ''}`];
  if (r.reason) lines.push(`  ${r.reason}`);
  for (const n of r.nodes) lines.push(`  ${n.outcome.padEnd(9)} ${n.node}${n.detail ? `: ${n.detail}` : ''}`);
  return lines;
}

/**
 * The verdict of one node. `drift`: its app answers `GET /version` with another release than the
 * last applied release in the log. `unknown`: the node gives no stamp, or no release is in the log
 * to compare with. A node whose driver cannot read the stamp is `ok` when it is healthy.
 */
export type NodeVerdict = 'ok' | 'unhealthy' | 'drift' | 'unknown';

export function nodeVerdict(n: NodeStatus, last: ReleaseRecord | undefined): NodeVerdict {
  if (!n.healthy) return 'unhealthy';
  if (n.reports === undefined) return 'ok';
  if (n.reports === null || !last) return 'unknown';
  return n.reports.release === last.id ? 'ok' : 'drift';
}

/**
 * The verdict of a status read: the containers win over the release log. It is not ok when a node
 * is unhealthy, when the nodes run different digests, when they run another digest than the last
 * applied release in the log, or when a node reports another release (`drift`).
 */
export function statusVerdict(nodes: NodeStatus[], last: ReleaseRecord | undefined): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  for (const n of nodes) if (!n.healthy) problems.push(`${n.node} is not healthy${n.detail ? `: ${n.detail}` : ''}`);
  for (const n of nodes) {
    if (last && nodeVerdict(n, last) === 'drift') problems.push(`${n.node} reports release ${n.reports?.release}, the release log says ${last.id}: drift`);
  }
  const app = nodes.filter((n) => n.containers.length > 0);
  const digests = new Set(app.map((n) => n.digest));
  if (digests.size > 1) problems.push(`the nodes run ${digests.size} digests: ${[...digests].map(short).join(', ')}`);
  if (last && app.some((n) => !sameDigest(n.digest, last.digest))) problems.push(`the release log says ${last.id} (${short(last.digest)}), the containers disagree`);
  if (last?.envDigest) {
    for (const n of nodes) {
      if (n.envDigest && !sameDigest(n.envDigest, last.envDigest)) problems.push(`${n.node} stores env ${short(n.envDigest)}, the release log says ${last.id} (${short(last.envDigest)}): env drift`);
    }
  }
  problems.push(...appProblems(nodes, last));
  return { ok: problems.length === 0, problems };
}

/** A line for each node and app whose containers run another digest than the release log names for that app. */
function appProblems(nodes: NodeStatus[], last: ReleaseRecord | undefined): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (!n.digests || !last?.apps) continue;
    for (const [app, p] of Object.entries(last.apps)) {
      const got = n.digests[app] ?? null;
      if (!sameDigest(got, p.digest)) out.push(`${n.node} runs ${short(got)} for app ${app}, the release log says ${last.id} (${short(p.digest)})`);
    }
  }
  return out;
}

const VERDICT_LABEL: Record<NodeVerdict, string> = { ok: 'healthy  ', unhealthy: 'UNHEALTHY', drift: 'DRIFT    ', unknown: 'unknown  ' };

/** The release of the last applied record, with its version, commit and env digest when the log has them. */
function recordLine(last: ReleaseRecord): string {
  const build = [last.version, last.commit?.slice(0, 12)].filter((v) => v !== null && v !== undefined).join(' ');
  return `${last.id}${build ? ` (${build})` : ''} ${short(last.digest)}${last.envDigest ? ` env ${short(last.envDigest)}` : ''} at ${last.at}`;
}

export function renderStatus(target: string, nodes: NodeStatus[], last: ReleaseRecord | undefined): string[] {
  const lines = [`target ${target}: last applied ${last ? recordLine(last) : 'none in the release log'}`];
  for (const n of nodes) {
    const reports = n.reports === undefined ? '' : ` reports ${n.reports?.release ?? '-'}`;
    const env = n.envDigest ? ` env ${short(n.envDigest)}` : '';
    lines.push(`  ${VERDICT_LABEL[nodeVerdict(n, last)]} ${n.node.padEnd(24)} release ${n.release ?? '-'}${reports} digest ${short(n.digest)}${env}${n.detail ? ` (${n.detail})` : ''}`);
    for (const c of n.containers) lines.push(`      ${c.service.padEnd(16)} ${c.state}${c.health ? `/${c.health}` : ''} ${short(c.digest)}`);
  }
  const v = statusVerdict(nodes, last);
  for (const p of v.problems) lines.push(`  problem: ${p}`);
  return lines;
}

/** A plan as JSON without the release env. The env digest is a content address, so it stays. */
export function planJson(plan: Plan, tenants: string[]): string {
  return JSON.stringify({ target: plan.target, driver: plan.driver, release: withoutEnv(plan.release), nodes: plan.nodes, notes: plan.notes, tenants, ...(plan.envDigest ? { envDigest: plan.envDigest } : {}) });
}
