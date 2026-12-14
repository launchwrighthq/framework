import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { ReleaseInput } from '../../services/deployer.mts';
import type { ApplyResult, NodeStatus, Plan } from '../target/contract.mts';
import { type DeployStep, outputsOf, type RecordedRelease, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from './contract.mts';

/** The image of one app that the `images` step gives. */
export interface StepImage {
  /** `<registry>/<project>-<app>:in-<12 hex>`. */
  ref: string;
  digest: string;
  action: 'reuse' | 'build';
}

/** The calls of the deploy service that the release step makes. `DeployService` has them. */
export interface ReleaseService {
  targetApps(name: string): Promise<Array<{ name: string }>>;
  /** The extra images of the target. Absent: none. */
  targetImages?(name: string): Promise<string[]>;
  plan(name: string, input: ReleaseInput): Promise<{ plan: Plan }>;
  apply(name: string, input: ReleaseInput): Promise<{ result: ApplyResult }>;
  status(name: string): Promise<{ nodes: NodeStatus[] }>;
  rollback(name: string, to: string): Promise<{ result: ApplyResult }>;
}

export const releaseStepConfig = z.strictObject({});

/** The release id of a deploy commit: one id for every target and app of the run. */
export function commitReleaseId(commit: string): string {
  return `c-${commit.slice(0, 12)}`;
}

/** What the plan found for one target. */
interface TargetPlan {
  name: string;
  input?: ReleaseInput;
  /** The release id that apply or rollback puts on the target. */
  id: string;
  change: boolean;
}

/**
 * The `release` step. For each target of the environment, in order, it plans the release of the
 * deploy commit with the image digests of the `images` step, applies it, and prints the status. A
 * rollback run returns each target to its release of the rollback run, from the last target to
 * the first. A stopped rollout fails the step, and the targets after it stay as they were.
 */
export class ReleaseStep extends BaseDriver implements DeployStep {
  private readonly deploy: ReleaseService;
  private planned: TargetPlan[] = [];

  constructor(settings: Record<string, unknown>, opts: { deploy: ReleaseService }) {
    super('release', STEP_SPEC_VERSION, []);
    releaseStepConfig.parse(settings);
    this.deploy = opts.deploy;
  }

  /** The target drivers name their own keys, and the run adds them. */
  requires(): string[] {
    return [];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    this.planned = ctx.rollback ? await this.planRollback(ctx, ctx.rollback.releases) : await this.planRelease(ctx);
    const changed = this.planned.filter((t) => t.change).map((t) => t.name);
    return {
      state: changed.length > 0 ? 'planned' : 'unchanged',
      summary: changed.length > 0 ? `${ctx.rollback ? 'roll back' : 'release'} ${changed.join(', ')}` : 'every target runs the release',
      record: { targets: Object.fromEntries(this.planned.map((t) => [t.name, t.change ? t.id : 'keep'])) },
    };
  }

  private async planRelease(ctx: RunContext): Promise<TargetPlan[]> {
    const images = imagesOf(ctx);
    const id = commitReleaseId(ctx.commit);
    const out: TargetPlan[] = [];
    for (const name of ctx.targets) {
      const input = await this.inputFor(name, images, id, ctx.commit);
      // A plan run has no digest for an image that the images step builds, and a target refuses a release without one.
      const unbuilt = Object.entries(input.apps ?? {}).filter(([, a]) => a.digest === '').map(([app]) => app);
      if (unbuilt.length > 0) {
        ctx.log(`${name}: the release of ${id} waits for the build of ${unbuilt.join(', ')}`);
        out.push({ name, input, id, change: true });
        continue;
      }
      const { plan } = await this.deploy.plan(name, input);
      const update = plan.nodes.filter((n) => n.action === 'update').length;
      ctx.log(`${name}: ${update} of ${plan.nodes.length} nodes to update to ${id}`);
      for (const note of plan.notes) ctx.log(`${name}: ${note}`);
      out.push({ name, input, id, change: update > 0 });
    }
    return out;
  }

  private async planRollback(ctx: RunContext, releases: Record<string, string>): Promise<TargetPlan[]> {
    const out: TargetPlan[] = [];
    // The run gives a rollback its targets last first already.
    for (const name of ctx.targets) {
      const id = releases[name];
      if (id === undefined) {
        ctx.log(`${name}: run ${ctx.rollback?.run ?? ''} released nothing on it; it stays`);
        continue;
      }
      const { nodes } = await this.deploy.status(name);
      const change = nodes.length === 0 || nodes.some((n) => n.release !== id);
      ctx.log(`${name}: ${change ? `return to ${id}` : `runs ${id}`}`);
      // The log ref holds the images of the run, so a checkout without deploy/releases/ can return to it.
      const recorded = ctx.rollback?.inputs?.[name];
      const input = recorded?.id === id ? { id, apps: recorded.apps, build: { version: null, commit: recorded.commit } } : undefined;
      out.push({ name, id, change, ...(input ? { input } : {}) });
    }
    return out;
  }

  /** The release of `name`: the image and digest of each of its apps. Throws `deploy.step.release.image` for an app with no image. */
  private async inputFor(name: string, images: Record<string, StepImage>, id: string, commit: string): Promise<ReleaseInput> {
    const apps: NonNullable<ReleaseInput['apps']> = {};
    const names = [...(await this.deploy.targetApps(name)).map((a) => a.name), ...((await this.deploy.targetImages?.(name)) ?? [])];
    for (const app of names) {
      const image = images[app];
      if (image === undefined) {
        throw new LaunchwrightError('deploy.step.release.image', `target ${name} runs app ${app}, and the images step gave no image for it (images: ${Object.keys(images).join(', ') || 'none'})`, {
          context: { target: name, app },
        });
      }
      apps[app] = { image: image.ref, digest: image.digest };
    }
    return { id, apps, build: { version: null, commit } };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const releases: Record<string, string> = {};
    for (const t of this.planned) {
      if (t.change) {
        const { result } = t.input ? await this.deploy.apply(t.name, t.input) : await this.deploy.rollback(t.name, t.id);
        for (const n of result.nodes) ctx.log(`${t.name}: ${n.node} ${n.outcome}${n.detail ? ` (${n.detail})` : ''}`);
        if (result.status === 'stopped') {
          throw new LaunchwrightError('deploy.step.release.stopped', `target ${t.name} stopped the rollout of ${t.id}: ${result.code ?? 'stopped'}: ${result.reason ?? 'no reason given'}`, {
            context: { target: t.name, release: t.id, code: result.code },
          });
        }
      }
      const running = await this.printStatus(t.name, ctx);
      const id = t.change ? t.id : running;
      if (id !== null) releases[t.name] = id;
    }
    return {
      state: 'changed',
      summary: `${ctx.rollback ? 'returned' : 'released'} ${Object.entries(releases).map(([n, id]) => `${n} ${id}`).join(', ')}`,
      releases,
      record: { inputs: recordedInputs(this.planned, releases) },
    };
  }

  /** Prints one line per node of `name`, and returns the release id that every node runs, or null. */
  private async printStatus(name: string, ctx: RunContext): Promise<string | null> {
    const { nodes } = await this.deploy.status(name);
    for (const n of nodes) ctx.log(`${name}: ${n.node} runs ${n.release ?? 'nothing'}${n.healthy ? '' : ', unhealthy'}`);
    const ids = new Set(nodes.map((n) => n.release));
    const [only] = [...ids];
    return ids.size === 1 && only !== undefined ? only : null;
  }
}

/** The release input of each target that runs the release of its plan, for a later rollback. */
function recordedInputs(planned: TargetPlan[], releases: Record<string, string>): Record<string, RecordedRelease> {
  const out: Record<string, RecordedRelease> = {};
  for (const t of planned) {
    if (t.input?.apps === undefined || releases[t.name] !== t.id) continue;
    const apps = Object.fromEntries(Object.entries(t.input.apps).map(([app, a]) => [app, { image: a.image, digest: a.digest }]));
    out[t.name] = { id: t.id, commit: t.input.build?.commit ?? '', apps };
  }
  return out;
}

/** The images of the last `images` step. Throws `deploy.step.release.images` when no images step ran before. */
function imagesOf(ctx: RunContext): Record<string, StepImage> {
  const images = outputsOf(ctx, 'images')?.images as Record<string, StepImage> | undefined;
  if (images === undefined) {
    throw new LaunchwrightError('deploy.step.release.images', 'the release step needs the images step before it in the environment: no step of kind images ran', { context: { environment: ctx.environment } });
  }
  return images;
}
