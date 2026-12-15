import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { failureLine, type ProcessResult, type ProcessRunner, spawnProcess } from '../../services/process-runner.mts';
import { type DeployStep, outputsOf, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

/** The exit code of `lw db pending` when the database holds a migration that the checkout lacks. */
export const DB_UNKNOWN_EXIT = 3;

export const migrateStepConfig = z.strictObject({
  /** The `lw` command and its leading arguments. */
  lw: z.array(z.string().min(1)).min(1).default(['npx', '--no-install', 'lw']),
  /** An output of the `infra` step that holds the database URL, for example `infra.data.database_url`. Default: the `DATABASE_URL` key. */
  database: z.string().regex(/^infra\.[^.]+\..+$/, 'must name an infra output: infra.<root>.<output>').optional(),
});

export interface MigrateStepOptions {
  run?: ProcessRunner;
  /** False for a target with no compose stack. Absent: every target runs one. */
  stack?: (target: string, scope?: TargetScope) => Promise<boolean>;
}

/**
 * The `migrate` step. The plan runs `lw db pending`, and the apply runs `lw db migrate`, each as a
 * child process in the project root with the run env. The plan refuses a database that holds a
 * migration that the deploy commit lacks: `lw db pending` exits 3 for it. A step whose targets all
 * have no compose stack runs nothing.
 */
export class MigrateStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof migrateStepConfig>;
  private readonly spawn: ProcessRunner;
  private readonly stack: MigrateStepOptions['stack'];

  constructor(settings: Record<string, unknown> = {}, opts: MigrateStepOptions = {}) {
    super('migrate', STEP_SPEC_VERSION, []);
    this.cfg = migrateStepConfig.parse(settings);
    this.spawn = opts.run ?? spawnProcess;
    this.stack = opts.stack;
  }

  /** True when no target of the step runs a compose stack. Each such target gets the line `<target>: no compose stack`. */
  private async noStack(ctx: RunContext): Promise<boolean> {
    if (this.stack === undefined || ctx.targets.length === 0) return false;
    let stacks = 0;
    for (const target of ctx.targets) {
      if (await this.stack(target, { earlier: ctx.earlier })) stacks += 1;
      else ctx.log(`${target}: no compose stack`);
    }
    return stacks === 0;
  }

  requires(): string[] {
    return this.cfg.database === undefined ? ['DATABASE_URL'] : [];
  }

  /** The run env, with `DATABASE_URL` from the infra output when the step names one. */
  private env(ctx: RunContext): Readonly<Record<string, string>> {
    const name = this.cfg.database;
    if (name === undefined) return ctx.env;
    const value = outputsOf(ctx, 'infra')?.[name];
    if (typeof value !== 'string' || value === '') {
      throw new LaunchwrightError('deploy.step.migrate.database', `the infra step gave no output ${name} for the database URL`, { context: { output: name } });
    }
    return { ...ctx.env, DATABASE_URL: value };
  }

  private lw(ctx: RunContext, args: string[]): Promise<ProcessResult> {
    const [command, ...lead] = this.cfg.lw as [string, ...string[]];
    return this.spawn({ command, args: [...lead, ...args], cwd: ctx.root, env: this.env(ctx) }, (line) => ctx.log(line));
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    if (await this.noStack(ctx)) return { state: 'unchanged', summary: 'no target runs a compose stack' };
    const r = await this.lw(ctx, ['db', 'pending']);
    if (r.code === 0) return { state: 'unchanged', summary: 'no pending migrations' };
    if (r.code === DB_UNKNOWN_EXIT) {
      throw new LaunchwrightError('deploy.step.migrate.unknown', `the database holds a migration that commit ${ctx.commit.slice(0, 12)} lacks: ${failureLine(r)}`, { context: { commit: ctx.commit } });
    }
    if (r.code !== 1) throw new LaunchwrightError('deploy.step.migrate.pending', `lw db pending failed (exit ${r.code}): ${failureLine(r)}`, { context: { code: r.code } });
    const pending = r.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '');
    return { state: 'planned', summary: `${pending.length} pending: ${pending.join(', ')}`, record: { pending } };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const r = await this.lw(ctx, ['db', 'migrate']);
    if (r.code !== 0) throw new LaunchwrightError('deploy.step.migrate.apply', `lw db migrate failed (exit ${r.code}): ${failureLine(r)}`, { context: { code: r.code } });
    return { state: 'changed', summary: r.stdout.trim().split('\n').at(-1) ?? 'migrated' };
  }
}
