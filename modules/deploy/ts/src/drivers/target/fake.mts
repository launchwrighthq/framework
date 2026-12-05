import { BaseDriver, LaunchwrightError, NO_VERSION, type Stamp, z } from '@launchwrighthq/kernel';
import { checkPlanTarget, type NodeOps, rollout } from '../../services/rollout.mts';
import { type ApplyHooks, type ApplyResult, checkRelease, type DeployTarget, type NodeStatus, type Plan, type Release, TARGET_SPEC_VERSION } from './contract.mts';
import { sameDigest } from '../../services/digest.mts';
import { releaseEnvDigest } from '../../services/env-digest.mts';

/** The env digest of a release with no services: the digest of its `.env`, the primary env values. */
function fakeEnvDigest(release: Release): string {
  return releaseEnvDigest({ services: {}, extraEnv: {} }, release);
}

export const fakeTargetConfig = z.object({
  target: z.string().min(1).default('fake'),
  nodes: z.array(z.string().min(1)).min(1).default(['fake-1', 'fake-2', 'fake-3']),
});

interface FakeNode {
  release: string | null;
  digest: string | null;
  /** The env digest the node stores for its current release, or null before the first switch. */
  envDigest: string | null;
  /** The stamp that the app of the node answers on `GET /version`, or null before the first switch. */
  stamp: Stamp | null;
  previous: { release: string; digest: string; envDigest: string | null; stamp: Stamp | null } | null;
  pulled: Map<string, string>;
}

/** The build time that a fake node reports when the release names none. */
const FAKE_BUILT_AT = '2026-01-01T00:00:00.000Z';

/** The stamp that the image of `release` holds. */
function stampOf(release: Release): Stamp {
  return { version: release.version ?? NO_VERSION, release: release.id, commit: release.commit ?? null, builtAt: release.createdAt ?? FAKE_BUILT_AT };
}

/**
 * A target that keeps its nodes in memory and runs the real rollout engine. Tests steer it:
 * `pullAs` makes every node pull another digest than the build (a moved tag or a bad mirror),
 * `unhealthy` names nodes that fail the health gate after a switch, and `reportAs` sets the release
 * id that the app of a node answers on `GET /version` (null: no answer).
 */
export class FakeTarget extends BaseDriver implements DeployTarget {
  readonly target: string;
  readonly nodes = new Map<string, FakeNode>();
  /** When set, every pull yields this digest instead of the release digest. */
  pullAs: string | null = null;
  /** Nodes that fail the health gate after a switch. */
  readonly unhealthy = new Set<string>();
  /** Node name to the release id its app reports, or null for no answer. */
  readonly reportAs = new Map<string, string | null>();
  /** Every switch, in order: `node:release`. */
  readonly switches: string[] = [];

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', TARGET_SPEC_VERSION, ['rolling', 'digest', 'rollback', 'env']);
    const parsed = fakeTargetConfig.parse(cfg);
    this.target = parsed.target;
    for (const n of parsed.nodes) this.nodes.set(n, { release: null, digest: null, envDigest: null, stamp: null, previous: null, pulled: new Map() });
  }

  /** The stamp that the app of a node answers, after the `reportAs` steer. */
  private reports(name: string, n: FakeNode): Stamp | null {
    if (!this.reportAs.has(name)) return n.stamp;
    const release = this.reportAs.get(name) ?? null;
    return release === null || n.stamp === null ? null : { ...n.stamp, release };
  }

  private node(name: string): FakeNode {
    const n = this.nodes.get(name);
    if (!n) throw new LaunchwrightError('deploy.target.node', `fake: no node ${name}`, { context: { node: name } });
    return n;
  }

  private ops(): NodeOps {
    return {
      prepare: async (name, release) => void this.node(name).pulled.set(release.id, this.pullAs ?? release.digest),
      pulledDigest: async (name, release) => this.node(name).pulled.get(release.id) ?? null,
      switchTo: async (name, release) => {
        const n = this.node(name);
        if (n.release && n.digest) n.previous = { release: n.release, digest: n.digest, envDigest: n.envDigest, stamp: n.stamp };
        n.release = release.id;
        n.digest = n.pulled.get(release.id) ?? null;
        n.envDigest = fakeEnvDigest(release);
        n.stamp = stampOf(release);
        this.switches.push(`${name}:${release.id}`);
      },
      healthy: async (name) => !this.unhealthy.has(name),
      runningDigest: async (name) => this.node(name).digest,
      revert: async (name) => {
        const n = this.node(name);
        if (!n.previous) return null;
        n.release = n.previous.release;
        n.digest = n.previous.digest;
        n.envDigest = n.previous.envDigest;
        n.stamp = n.previous.stamp;
        return n.release;
      },
    };
  }

  async plan(release: Release): Promise<Plan> {
    checkRelease(release);
    const wantEnv = fakeEnvDigest(release);
    const nodes = [...this.nodes.entries()].map(([node, n]) => {
      const envSame = n.envDigest != null && sameDigest(n.envDigest, wantEnv);
      const keep = sameDigest(n.digest, release.digest) && !this.unhealthy.has(node) && envSame;
      return { node, action: keep ? ('keep' as const) : ('update' as const), from: n.digest, to: release.digest, envFrom: n.envDigest };
    });
    return { target: this.target, driver: this.name, release, nodes, notes: [`${nodes.filter((n) => n.action === 'update').length} of ${nodes.length} nodes to update`], envDigest: wantEnv };
  }

  async apply(plan: Plan, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    checkPlanTarget(plan, this.target, this.name);
    checkRelease(plan.release);
    const result = await rollout(plan, this.ops(), { attempts: 2, intervalMs: 0, sleep: async () => undefined }, hooks);
    return plan.envDigest ? { ...result, envDigest: plan.envDigest } : result;
  }

  async status(): Promise<NodeStatus[]> {
    return [...this.nodes.entries()].map(([node, n]) => ({
      node,
      release: n.release,
      digest: n.digest,
      envDigest: n.envDigest,
      healthy: n.digest !== null && !this.unhealthy.has(node),
      containers: n.digest ? [{ service: 'app', state: 'running', health: this.unhealthy.has(node) ? 'unhealthy' : 'healthy', digest: n.digest }] : [],
      reports: this.reports(node, n),
    }));
  }

  async rollback(to: Release, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    return this.apply(await this.plan(to), hooks);
  }
}
