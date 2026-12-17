import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import type { ReleaseInput } from '../../services/deployer.mts';
import { eventMilestone } from '../../services/render.mts';
import { APP_NAME, type ApplyHooks, type ApplyResult, type MigrateRun, type MirrorBehind, type NodeStatus, type Plan, type ReleaseMigrate, type RolloutEvent, type TargetCapability } from '../target/contract.mts';
import { type DeployStep, outputsOf, type RecordedRelease, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

/** The image of one app that the `images` step gives. */
export interface StepImage {
  /** `<registry>/<project>-<app>:in-<12 hex>`. */
  ref: string;
  digest: string;
  action: 'reuse' | 'build';
}

/**
 * The calls of the deploy service that the release step makes. `DeployService` has them. `scope`
 * gives a target with `nodesFrom` its nodes of this run.
 */
export interface ReleaseService {
  targetApps(name: string): Promise<Array<{ name: string }>>;
  /** The extra images of the target. Absent: none. */
  targetImages?(name: string): Promise<string[]>;
  /** False for a target with no compose stack, which the step skips. Absent: every target runs one. */
  hasStack?(name: string, scope?: TargetScope): Promise<boolean>;
  /** True when the driver of the target has `capability`. The step reads it when it has a `migrate` table. */
  supports?(name: string, capability: TargetCapability, scope?: TargetScope): Promise<boolean>;
  plan(name: string, input: ReleaseInput, scope?: TargetScope): Promise<{ plan: Plan }>;
  apply(name: string, input: ReleaseInput, scope?: TargetScope & ApplyHooks): Promise<{ result: ApplyResult }>;
  status(name: string, scope?: TargetScope): Promise<{ nodes: NodeStatus[] }>;
  rollback(name: string, to: string, scope?: TargetScope & ApplyHooks): Promise<{ result: ApplyResult }>;
  /** The app services and the extra services of a compose target. The step reads it when it sets `services`. */
  services?(name: string): Promise<{ services: Readonly<Record<string, unknown>>; extras: Readonly<Record<string, unknown>> }>;
  /** The compute outputs that the computed release keys wait for in a plan run. Absent: none. */
  computedWaits?(scope?: TargetScope): Promise<string[]>;
}

/** The time limit of a migration when the `migrate` table names none: 30 minutes. */
const MIGRATE_TIMEOUT_MS = 1_800_000;

export const releaseStepConfig = z.strictObject({
  /**
   * The services of each target that the step pulls, starts and gates. The other services run on
   * as they are. Absent: every service. A later release step without the key starts the rest.
   */
  services: z
    .array(z.string().regex(APP_NAME))
    .min(1)
    .optional(),
  /**
   * A command that the release runs once in a one-off container of app service `service`, on
   * `node` (else the first node to update), before the first node starts the release.
   */
  migrate: z
    .strictObject({
      service: z.string().regex(APP_NAME),
      command: z.array(z.string()).min(1),
      node: z.string().min(1).optional(),
      timeoutMs: z.number().int().positive().default(MIGRATE_TIMEOUT_MS),
    })
    .optional(),
});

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
 * the first. A stopped rollout fails the step, and the targets after it stay as they were. With
 * `services`, a release starts those services of each target only. A rollback returns the whole target.
 * With `migrate`, the rollout of each target runs the command once before its first node switches.
 * A rollback runs no migration.
 */
export class ReleaseStep extends BaseDriver implements DeployStep {
  readonly title = 'Releasing';
  private readonly deploy: ReleaseService;
  private readonly services: string[] | undefined;
  private readonly migrate: ReleaseMigrate | undefined;
  private planned: TargetPlan[] = [];

  constructor(settings: Record<string, unknown>, opts: { deploy: ReleaseService }) {
    super('release', STEP_SPEC_VERSION, []);
    const parsed = releaseStepConfig.parse(settings);
    this.services = parsed.services;
    if (parsed.migrate) {
      const { node, ...rest } = parsed.migrate;
      this.migrate = { ...rest, ...(node !== undefined ? { node } : {}) };
    }
    this.deploy = opts.deploy;
  }

  /** The target drivers name their own keys, and the run adds them. */
  requires(): string[] {
    return [];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    // Before the stack filter: a target with no compose stack, such as ssh-nodes, refuses the table too.
    if (this.migrate !== undefined && !ctx.rollback) for (const name of ctx.targets) await this.checkOnce(name, ctx);
    const targets = await stackTargets(this.deploy, ctx);
    this.planned = ctx.rollback ? await this.planRollback(ctx, targets, ctx.rollback.releases) : await this.planRelease(ctx, targets);
    const changed = this.planned.filter((t) => t.change).map((t) => t.name);
    return {
      state: changed.length > 0 ? 'planned' : 'unchanged',
      summary: changed.length > 0 ? `${ctx.rollback ? 'roll back' : 'release'} ${changed.join(', ')}${this.phase(ctx)}` : 'every target runs the release',
      record: { targets: Object.fromEntries(this.planned.map((t) => [t.name, t.change ? t.id : 'keep'])), ...(this.services && !ctx.rollback ? { services: [...this.services] } : {}) },
    };
  }

  private async planRelease(ctx: RunContext, targets: readonly string[]): Promise<TargetPlan[]> {
    // Every target of the step has no compose stack: no image to release.
    if (targets.length === 0 && ctx.targets.length > 0) return [];
    const images = imagesOf(ctx);
    const id = commitReleaseId(ctx.commit);
    const waits = (await this.deploy.computedWaits?.({ earlier: ctx.earlier })) ?? [];
    const out: TargetPlan[] = [];
    for (const name of targets) {
      const input = await this.inputFor(name, images, id, ctx.commit);
      if (this.services !== undefined) {
        await this.checkServices(name);
        input.services = [...this.services];
        ctx.log(`${name}: start ${this.services.join(', ')} only; the other services run on`);
      }
      if (this.migrate !== undefined) {
        await this.checkMigrate(name, this.migrate, ctx);
        input.migrate = this.migrate;
      }
      // A plan run has no digest for an image that the images step builds, and a target refuses a release without one.
      const unbuilt = Object.entries(input.apps ?? {}).filter(([, a]) => a.digest === '').map(([app]) => app);
      const wait = unbuilt.length > 0 ? `the build of ${unbuilt.join(', ')}` : waits.join(', ');
      if (wait !== '') {
        ctx.log(`${name}: the release of ${id} waits for ${wait}`);
        if (this.migrate !== undefined) ctx.log(migrateLine(name, this.migrate, null));
        out.push({ name, input, id, change: true });
        continue;
      }
      const { plan } = await this.deploy.plan(name, input, planScope(ctx));
      const update = plan.nodes.filter((n) => n.action === 'update').length;
      ctx.log(`${name}: ${update} of ${plan.nodes.length} nodes to update to ${id}`);
      for (const note of plan.notes) ctx.log(`${name}: ${note}`);
      if (this.migrate !== undefined) ctx.log(migrateLine(name, this.migrate, plan));
      out.push({ name, input, id, change: update > 0 });
    }
    return out;
  }

  private async planRollback(ctx: RunContext, targets: readonly string[], releases: Record<string, string>): Promise<TargetPlan[]> {
    const out: TargetPlan[] = [];
    // The run gives a rollback its targets last first already.
    for (const name of targets) {
      const id = releases[name];
      if (id === undefined) {
        ctx.log(`${name}: run ${ctx.rollback?.run ?? ''} released nothing on it; it stays`);
        continue;
      }
      const { nodes } = await this.deploy.status(name, { earlier: ctx.earlier, env: ctx.env });
      const change = nodes.length === 0 || nodes.some((n) => n.release !== id);
      ctx.log(`${name}: ${change ? `return to ${id}` : `runs ${id}`}`);
      // The log ref holds the images of the run, so a checkout without deploy/releases/ can return to it.
      const recorded = ctx.rollback?.inputs?.[name];
      const input = recorded?.id === id ? { id, apps: recorded.apps, build: { version: null, commit: recorded.commit } } : undefined;
      out.push({ name, id, change, ...(input ? { input } : {}) });
    }
    return out;
  }

  /** The services of the step in a summary, or nothing when it starts every service. */
  private phase(ctx: RunContext): string {
    return this.services === undefined || ctx.rollback ? '' : ` (services ${this.services.join(', ')})`;
  }

  /** Throws `deploy.step.release.services` when target `name` has no app service or extra service of a name in `services`. */
  private async checkServices(name: string): Promise<void> {
    const wanted = this.services ?? [];
    const list = await this.serviceNames(name, 'deploy.step.release.services', 'names services');
    const known = [...list.services, ...list.extras];
    const unknown = wanted.filter((s) => !known.includes(s));
    if (unknown.length > 0) {
      throw new LaunchwrightError('deploy.step.release.services', `target ${name} has no service ${unknown.join(', ')} (services: ${known.join(', ') || 'none'})`, { context: { target: name, services: unknown } });
    }
  }

  /** Throws `deploy.step.config` when target `name` cannot run a one-off container. */
  private async checkOnce(name: string, ctx: RunContext): Promise<void> {
    if (this.deploy.supports === undefined || !(await this.deploy.supports(name, 'once', { earlier: ctx.earlier }))) {
      throw new LaunchwrightError('deploy.step.config', `target ${name} cannot run a one-off container (capability once), so it cannot run the migration of the release step`, { context: { target: name } });
    }
  }

  /** Throws `deploy.step.config` when target `name` has no one-off runs, or no app service of the name in `migrate`. */
  private async checkMigrate(name: string, migrate: ReleaseMigrate, ctx: RunContext): Promise<void> {
    const { service } = migrate;
    await this.checkOnce(name, ctx);
    const known = (await this.serviceNames(name, 'deploy.step.config', 'has a migrate table')).services;
    if (!known.includes(service)) {
      throw new LaunchwrightError('deploy.step.config', `target ${name} has no app service ${service} for the migration (app services: ${known.join(', ') || 'none'})`, { context: { target: name, service } });
    }
  }

  /** The app services and the extra services of target `name`. Throws `code` when the deploy service cannot list them; `why` names the setting that needs them. */
  private async serviceNames(name: string, code: string, why: string): Promise<{ services: string[]; extras: string[] }> {
    if (this.deploy.services === undefined) {
      throw new LaunchwrightError(code, `the release step ${why}, and the deploy service cannot list the services of target ${name}`, { context: { target: name } });
    }
    const list = await this.deploy.services(name).catch((cause: unknown) => {
      throw new LaunchwrightError(code, `the release step ${why}, and it cannot list the services of target ${name}: ${messageOf(cause)}`, { cause, context: { target: name } });
    });
    return { services: Object.keys(list.services), extras: Object.keys(list.extras) };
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
    const behind: Array<MirrorBehind & { target: string }> = [];
    const migrations: Array<MigrateRun & { target: string }> = [];
    for (const t of this.planned) {
      if (t.change) {
        // Migration output goes to the masked step log; every other event is a progress milestone.
        const onEvent = (e: RolloutEvent): void => (e.step === 'migrate' ? logMigrate(t.name, e, ctx) : ctx.progress(eventMilestone(t.name, e)));
        const { result } = t.input
          ? await this.deploy.apply(t.name, t.input, { ...planScope(ctx), onEvent })
          : await this.deploy.rollback(t.name, t.id, { earlier: ctx.earlier, env: ctx.env, onEvent });
        for (const n of result.nodes) ctx.log(`${t.name}: ${n.node} ${n.outcome}${n.detail ? ` (${n.detail})` : ''}`);
        behind.push(...(result.mirrorsBehind ?? []).map((m) => ({ target: t.name, ...m })));
        if (result.migrate) migrations.push({ target: t.name, ...result.migrate });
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
    // A state mirror that an apply left behind keeps the step changed, as in the infra step.
    const lines = behind.map((m) => `mirror ${m.mirror} behind at serial ${m.serial}`);
    return {
      state: 'changed',
      summary: [`${ctx.rollback ? 'returned' : 'released'} ${Object.entries(releases).map(([n, id]) => `${n} ${id}`).join(', ')}`, ...lines].join('; '),
      releases,
      record: { inputs: recordedInputs(this.planned, releases), ...(behind.length > 0 ? { mirrorsBehind: behind } : {}), ...(migrations.length > 0 ? { migrate: migrations } : {}) },
    };
  }

  /** Prints one line per node of `name`, and returns the release id that every node runs, or null. */
  private async printStatus(name: string, ctx: RunContext): Promise<string | null> {
    const { nodes } = await this.deploy.status(name, { earlier: ctx.earlier, env: ctx.env });
    for (const n of nodes) ctx.log(`${name}: ${n.node} runs ${n.release ?? 'nothing'}${n.healthy ? '' : ', unhealthy'}`);
    const ids = new Set(nodes.map((n) => n.release));
    const [only] = [...ids];
    return ids.size === 1 && only !== undefined ? only : null;
  }
}

/**
 * The plan line of the migration on target `name`, or for a plan that waits (`plan` null) on the
 * node it names. Throws `deploy.step.config` for a migrate node that the plan lacks.
 */
function migrateLine(name: string, migrate: ReleaseMigrate, plan: Plan | null): string {
  const what = `${migrate.service} ${migrate.command.join(' ')}`;
  if (plan === null) return `migrate on ${migrate.node ?? 'the first node to update'}: ${what}`;
  const nodes = plan.nodes.map((n) => n.node);
  if (migrate.node !== undefined && !nodes.includes(migrate.node)) {
    throw new LaunchwrightError('deploy.step.config', `the migrate table names node ${migrate.node}, which target ${name} lacks (nodes: ${nodes.join(', ')})`, { context: { target: name, node: migrate.node } });
  }
  const first = plan.nodes.find((n) => n.action === 'update');
  if (first === undefined) return `migrate on ${name}: nothing to update, no migration`;
  return `migrate on ${migrate.node ?? first.node}: ${what}`;
}

/** Prints one migration event of target `name` in the step log, which the run masks. */
function logMigrate(name: string, e: RolloutEvent, ctx: RunContext): void {
  ctx.log(`${name}: migrate on ${e.node ?? name}: ${e.detail ?? (e.ok ? 'ok' : 'failed')}`);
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

/** The scope of a target plan: the earlier steps, the run env and `--allow-empty-state`, for a target that keeps Terraform state. */
function planScope(ctx: RunContext): TargetScope {
  return { earlier: ctx.earlier, env: ctx.env, ...(ctx.allowEmptyState === true ? { allowEmptyState: true } : {}) };
}

/** The targets of the step that run a compose stack. Each other target gets the line `<target>: no compose stack`. */
async function stackTargets(deploy: Pick<ReleaseService, 'hasStack'>, ctx: RunContext): Promise<string[]> {
  if (deploy.hasStack === undefined) return [...ctx.targets];
  const out: string[] = [];
  for (const name of ctx.targets) {
    if (await deploy.hasStack(name, { earlier: ctx.earlier })) out.push(name);
    else ctx.log(`${name}: no compose stack`);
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
