import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { masker } from '../../services/mask.mts';
import { failureLine, type ProcessRunner, spawnProcess } from '../../services/process-runner.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from './contract.mts';

export const commandStepConfig = z.strictObject({
  /** A shell line that `sh -c` runs in the project root. */
  run: z.string().min(1),
  /** The keys that the command reads. The run refuses to start when one is missing. */
  requires: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'must be an env key in upper snake case')).default([]),
});

export interface CommandStepOptions {
  run?: ProcessRunner;
}

/**
 * The `command` step: a project shell line. The plan prints the line. The apply runs it once per
 * run in the project root with the run env, and exit 0 is `changed`. Each output line goes through
 * the run log, and the step masks the values of its own keys in it too.
 */
export class CommandStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof commandStepConfig>;
  private readonly spawn: ProcessRunner;
  /** True after the command ran in this run: a later plan says `unchanged`. */
  private ran = false;

  constructor(settings: Record<string, unknown> = {}, opts: CommandStepOptions = {}) {
    super('command', STEP_SPEC_VERSION, []);
    this.cfg = commandStepConfig.parse(settings);
    this.spawn = opts.run ?? spawnProcess;
  }

  requires(): string[] {
    return [...this.cfg.requires];
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    if (this.ran) return { state: 'unchanged', summary: 'ran in this run' };
    ctx.log(`$ ${this.cfg.run}`);
    return { state: 'planned', summary: this.cfg.run };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const mask = masker(this.cfg.requires.flatMap((k) => ctx.env[k] ?? []));
    const r = await this.spawn({ command: 'sh', args: ['-c', this.cfg.run], cwd: ctx.root, env: ctx.env }, (line) => ctx.log(mask(line)));
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.step.command', mask(`${this.cfg.run} exited ${r.code}: ${failureLine(r)}`), { context: { code: r.code } });
    }
    this.ran = true;
    return { state: 'changed', summary: this.cfg.run };
  }
}
