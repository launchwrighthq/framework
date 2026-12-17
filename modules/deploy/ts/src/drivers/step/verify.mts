import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { TARGETS_FILE } from '../../services/deploy-folder.mts';
import { sameDigest } from '../../services/digest.mts';
import { type FetchLike, globalFetch } from '../../services/http.mts';
import { dockerRegistry, type Registry, type RegistryOpener, withRegistry } from '../../services/registry.mts';
import { type ReleaseApps, readReleaseApps } from '../../services/release-apps.mts';
import { type NodeStatus, repositoryOf } from '../target/contract.mts';
import { imagesOutputs } from './images.mts';
import { type DeployStep, outputsOf, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

export const verifyStepConfig = z.strictObject({
  /** URLs that must answer 200. */
  health: z.array(z.url()).default([]),
  /** The tag that moves to each released digest. Default: the environment name. */
  tag: z
    .string()
    .regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/)
    .optional(),
  targetsFile: z.string().min(1).default(TARGETS_FILE),
});

export interface VerifyStepDeps {
  /** What the nodes of a target run: the `status()` of its target driver. */
  status(target: string, scope?: TargetScope): Promise<NodeStatus[]>;
  /** False for a target with no compose stack, which the step skips. Absent: every target runs one. */
  stack?(target: string, scope?: TargetScope): Promise<boolean>;
  releaseApps?: (ctx: RunContext, targetsFile: string) => Promise<ReleaseApps>;
  registry?: RegistryOpener;
  fetch?: FetchLike;
}

/** What the nodes of one target must run: a digest per app, or the release id of a rollback. */
interface Want {
  digests?: Record<string, string>;
  release?: string;
}

/** One tag that verify points at a released digest. */
interface TagMove {
  app: string;
  repository: string;
  digest: string;
}

interface Check {
  /** Each node, health URL or release problem, as one line. */
  findings: string[];
  /** The tags that do not name their released digest yet. */
  moves: TagMove[];
}

/**
 * The `verify` step. Every node of each target must run the release digest of each of its apps,
 * and each health URL must answer 200. Then the environment tag moves to each released digest.
 * The plan reads the same facts and says `unchanged` when all of them hold.
 */
export class VerifyStep extends BaseDriver implements DeployStep {
  readonly title = 'Verifying the release';
  private readonly cfg: z.infer<typeof verifyStepConfig>;
  /** The targets whose `no compose stack` line the step printed. */
  private readonly told = new Set<string>();

  constructor(
    cfg: Record<string, unknown>,
    private readonly deps: VerifyStepDeps,
  ) {
    super('verify', STEP_SPEC_VERSION, []);
    this.cfg = verifyStepConfig.parse(cfg);
  }

  requires(): string[] {
    return [];
  }

  private tagOf(ctx: RunContext): string {
    return this.cfg.tag ?? ctx.environment;
  }

  /**
   * What each target must run: the `digests` output of `release` (target, then app), else the
   * images of `images`, else in a rollback run the release id it returns to.
   */
  private async expected(ctx: RunContext): Promise<{ byTarget: Record<string, Want>; findings: string[] }> {
    const fromRelease = outputsOf(ctx, 'release')?.digests as Record<string, Record<string, string>> | undefined;
    const images = imagesOutputs(outputsOf(ctx, 'images'))?.images;
    const byTarget: Record<string, Want> = {};
    const findings: string[] = [];
    let apps: ReleaseApps | undefined;
    for (const target of await this.stackTargets(ctx)) {
      const rollbackId = ctx.rollback?.releases[target];
      if (fromRelease?.[target] !== undefined) {
        byTarget[target] = { digests: fromRelease[target] };
      } else if (images !== undefined) {
        apps ??= await (this.deps.releaseApps ?? ((c, f) => readReleaseApps(c.root, f, c.targets)))(ctx, this.cfg.targetsFile);
        const digests = Object.fromEntries([...(apps.byTarget[target] ?? []), ...(apps.images?.[target] ?? [])].map((app) => [app, images[app]?.digest ?? '']));
        const unknown = Object.entries(digests).filter(([, d]) => d === '').map(([app]) => app);
        if (unknown.length > 0) findings.push(`target ${target}: no step of this run gives the release digest of ${unknown.join(', ')}`);
        byTarget[target] = { digests };
      } else if (rollbackId !== undefined) {
        byTarget[target] = { release: rollbackId };
      } else if (ctx.rollback === undefined) {
        findings.push(`target ${target}: no step of this run gives its release digests`);
      }
    }
    return { byTarget, findings };
  }

  /** The targets of the step that run a compose stack. Each other target gets the line `<target>: no compose stack` once. */
  private async stackTargets(ctx: RunContext): Promise<string[]> {
    const out: string[] = [];
    for (const target of ctx.targets) {
      if (this.deps.stack === undefined || (await this.deps.stack(target, { earlier: ctx.earlier }))) {
        out.push(target);
      } else if (!this.told.has(target)) {
        this.told.add(target);
        ctx.log(`${target}: no compose stack`);
      }
    }
    return out;
  }

  /** The node findings of every target. With `report`, each target gives the milestone `<target>: healthy`, else one per finding. */
  private async nodeFindings(byTarget: Record<string, Want>, ctx: RunContext, report?: (text: string) => void): Promise<string[]> {
    const findings: string[] = [];
    for (const [target, want] of Object.entries(byTarget)) {
      const found = await this.targetFindings(target, want, ctx);
      if (report !== undefined) {
        if (found.length === 0) report(`${target}: healthy`);
        for (const f of found) report(`${target}: ${f}`);
      }
      findings.push(...found.map((f) => `target ${target} ${f}`));
    }
    return findings;
  }

  /** The problems of the nodes of one target, each without the target name. */
  private async targetFindings(target: string, want: Want, ctx: RunContext): Promise<string[]> {
    const findings: string[] = [];
    const nodes = await this.deps.status(target, { earlier: ctx.earlier });
    if (nodes.length === 0) findings.push('reports no node');
    const digests = Object.entries(want.digests ?? {}).filter(([, d]) => d !== '');
    const single = Object.keys(want.digests ?? {}).length === 1;
    for (const node of nodes) {
      if (want.release !== undefined && node.release !== want.release) findings.push(`node ${node.node} runs release ${node.release ?? 'none'}, and the rollback release is ${want.release}`);
      for (const [app, digest] of digests) {
        const runs = node.digests?.[app] ?? (single ? node.digest : null);
        if (!sameDigest(runs, digest)) findings.push(`node ${node.node} runs ${app} at ${runs ?? 'no digest'}, and the release is ${digest}`);
      }
    }
    return findings;
  }

  private async healthFindings(): Promise<string[]> {
    const fetchFn = this.deps.fetch ?? globalFetch;
    const findings: string[] = [];
    for (const url of this.cfg.health) {
      try {
        const res = await fetchFn(url, { method: 'GET', headers: {}, redirect: 'manual' });
        if (res.status !== 200) findings.push(`health ${url} gave ${res.status}`);
      } catch (cause) {
        findings.push(`health ${url} gave no answer: ${messageOf(cause)}`);
      }
    }
    return findings;
  }

  /** The tags of the released images that do not name their digest. */
  private async pendingMoves(ctx: RunContext, registry: Registry): Promise<TagMove[]> {
    const images = imagesOutputs(outputsOf(ctx, 'images'))?.images ?? {};
    const moves: TagMove[] = [];
    for (const [app, image] of Object.entries(images)) {
      if (image.digest === '') continue;
      const repository = repositoryOf(image.ref);
      const now = await registry.lookup(`${repository}:${this.tagOf(ctx)}`);
      if (now === null || !sameDigest(now.digest, image.digest)) moves.push({ app, repository, digest: image.digest });
    }
    return moves;
  }

  /** Runs `fn` with the registry of the images step, or with none when this run built no image. */
  private async withImagesRegistry<T>(ctx: RunContext, fn: (r: Registry | null) => Promise<T>): Promise<T> {
    const images = imagesOutputs(outputsOf(ctx, 'images'));
    if (images === undefined || Object.keys(images.images).length === 0) return fn(null);
    return withRegistry(this.deps.registry ?? dockerRegistry(), images.registry, ctx.env, (s) => fn(s.registry));
  }

  /** The findings and the tag moves. With `report`, the node check of each target gives milestones. */
  private async check(ctx: RunContext, registry: Registry | null, report?: (text: string) => void): Promise<Check> {
    const expected = await this.expected(ctx);
    const findings = [...expected.findings, ...(await this.nodeFindings(expected.byTarget, ctx, report)), ...(await this.healthFindings())];
    return { findings, moves: registry === null ? [] : await this.pendingMoves(ctx, registry) };
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const { findings, moves } = await this.withImagesRegistry(ctx, (r) => this.check(ctx, r));
    const done = findings.length === 0 && moves.length === 0;
    const summary = done ? `${ctx.targets.length} targets on release, tag ${this.tagOf(ctx)} in place` : [`check ${ctx.targets.length} targets and ${this.cfg.health.length} health URLs`, ...(moves.length > 0 ? [`move tag ${this.tagOf(ctx)} for ${moves.map((m) => m.app).join(', ')}`] : [])].join('; ');
    return { state: done ? 'unchanged' : 'planned', summary };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const tag = this.tagOf(ctx);
    const moved = await this.withImagesRegistry(ctx, async (registry) => {
      const { findings, moves } = await this.check(ctx, registry, (text) => ctx.progress(text));
      if (findings.length > 0) throw new LaunchwrightError('deploy.verify.failed', findings.join('; '), { context: { findings } });
      if (registry === null) ctx.log(`no images step in this run: tag ${tag} stays`);
      for (const m of moves) {
        const got = await (registry as Registry).copy(`${m.repository}@${m.digest}`, `${m.repository}:${tag}`);
        if (!sameDigest(got, m.digest)) {
          throw new LaunchwrightError('deploy.verify.tag', `tag ${m.repository}:${tag} names ${got} after the copy, and the release digest is ${m.digest}`, { context: { tag: `${m.repository}:${tag}`, app: m.app } });
        }
        ctx.progress(`tag ${m.repository}:${tag} -> ${m.digest}`);
      }
      return moves;
    });
    return { state: 'changed', summary: moved.length > 0 ? `tag ${tag} on ${moved.map((m) => m.app).join(', ')}` : `${ctx.targets.length} targets on release` };
  }
}
