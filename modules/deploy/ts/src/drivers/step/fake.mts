import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from './contract.mts';

export const fakeStepConfig = z.strictObject({
  /** The keys that requires() names. */
  requires: z.array(z.string().min(1)).default([]),
  /** The call that throws `deploy.step.fake`. */
  fail: z.enum(['plan', 'apply']).optional(),
  /** The message of that error. */
  message: z.string().min(1).default('the fake step failed'),
  /** Always plan `unchanged`, also before the first apply. */
  unchanged: z.boolean().default(false),
  /** Each plan prints these lines through the run logger. */
  print: z.array(z.string()).default([]),
  /** Each apply reports these milestones through the run, in order. */
  progress: z.array(z.string()).default([]),
  /** Outputs of the apply. */
  outputs: z.record(z.string(), z.unknown()).default({}),
  /** The release id per target that the apply reports. */
  releases: z.record(z.string(), z.string()).default({}),
});

/**
 * A step that changes nothing outside itself. It plans `planned` until its first apply and
 * `unchanged` after it. Tests read `calls` and `contexts`, and steer it with its settings.
 */
export class FakeStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof fakeStepConfig>;
  /** Every call in order: `plan` or `apply`. */
  readonly calls: Array<'plan' | 'apply'> = [];
  /** The context of each plan, in order. */
  readonly contexts: RunContext[] = [];
  applied = 0;
  /** The number of finish calls: one per run whose plan ran. */
  finished = 0;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', STEP_SPEC_VERSION, []);
    this.cfg = fakeStepConfig.parse(cfg);
  }

  requires(): string[] {
    return [...this.cfg.requires];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    this.calls.push('plan');
    this.contexts.push(ctx);
    for (const line of this.cfg.print) ctx.log(line);
    if (this.cfg.fail === 'plan') throw new LaunchwrightError('deploy.step.fake', this.cfg.message);
    const unchanged = this.cfg.unchanged || this.applied > 0;
    return unchanged ? { state: 'unchanged', summary: 'nothing to do' } : { state: 'planned', summary: 'one change' };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    this.calls.push('apply');
    for (const text of this.cfg.progress) ctx.progress(text);
    if (this.cfg.fail === 'apply') throw new LaunchwrightError('deploy.step.fake', this.cfg.message);
    this.applied++;
    return { state: 'changed', outputs: { ...this.cfg.outputs }, ...(Object.keys(this.cfg.releases).length > 0 ? { releases: { ...this.cfg.releases } } : {}) };
  }

  async finish(_ctx: RunContext): Promise<void> {
    this.finished++;
  }
}
