import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { failureLine, type ProcessRunner, type ProcessResult, spawnProcess } from '../../services/process-runner.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from './contract.mts';

/** The key of the tailnet auth key. */
export const TAILSCALE_KEY = 'TAILSCALE_AUTHKEY';

export const networkStepConfig = z.strictObject({
  driver: z.literal('tailscale').default('tailscale'),
  /** The tailscale command and its leading arguments, for example `["sudo", "-n", "tailscale"]` on a CI runner. */
  tailscale: z.array(z.string().min(1)).min(1).default(['tailscale']),
  /** The machine name on the tailnet. Default: the name that tailscale picks. */
  hostname: z.string().min(1).optional(),
});

export interface NetworkStepOptions {
  run?: ProcessRunner;
}

/**
 * The `network` step with driver `tailscale`. The plan asks `tailscale status` whether this machine
 * is on the tailnet. The apply joins with `TAILSCALE_AUTHKEY`, which reaches tailscale through a
 * file of mode 0600, never argv. A CI run that joined leaves the tailnet when the run ends.
 */
export class TailscaleStep extends BaseDriver implements DeployStep {
  readonly title = 'Network';
  private readonly cfg: z.infer<typeof networkStepConfig>;
  private readonly run: ProcessRunner;
  /** True after this step joined the tailnet in this run. */
  private joined = false;

  constructor(settings: Record<string, unknown> = {}, opts: NetworkStepOptions = {}) {
    super('network', STEP_SPEC_VERSION, []);
    this.cfg = networkStepConfig.parse(settings);
    this.run = opts.run ?? spawnProcess;
  }

  requires(): string[] {
    return [TAILSCALE_KEY];
  }

  private tailscale(ctx: RunContext, args: string[]): Promise<ProcessResult> {
    const [command, ...lead] = this.cfg.tailscale as [string, ...string[]];
    return this.run({ command, args: [...lead, ...args], cwd: ctx.root, env: ctx.env }, (line) => ctx.log(line));
  }

  /** True when tailscale reports this machine connected. Throws `deploy.step.network.status` when tailscale cannot answer. */
  private async online(ctx: RunContext): Promise<boolean> {
    const r = await this.tailscale(ctx, ['status', '--json']);
    if (r.code !== 0) {
      throw new LaunchwrightError('deploy.step.network.status', `tailscale status failed (exit ${r.code}): ${failureLine(r)}. Start tailscaled on this machine.`, { context: { code: r.code } });
    }
    try {
      return (JSON.parse(r.stdout) as { BackendState?: unknown }).BackendState === 'Running';
    } catch (cause) {
      throw new LaunchwrightError('deploy.step.network.status', `tailscale status --json printed no JSON: ${messageOf(cause)}`, { cause });
    }
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    return (await this.online(ctx)) ? { state: 'unchanged', summary: 'on the tailnet' } : { state: 'planned', summary: 'join the tailnet' };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const key = ctx.env[TAILSCALE_KEY] ?? '';
    if (key === '') throw new LaunchwrightError('deploy.step.network.key', `${TAILSCALE_KEY} is empty: the run cannot join the tailnet`, { context: { key: TAILSCALE_KEY } });
    const dir = await mkdtemp(join(tmpdir(), 'lw-tailnet-'));
    try {
      const file = join(dir, 'authkey');
      await writeFile(file, key, { mode: 0o600 });
      const r = await this.tailscale(ctx, ['up', `--auth-key=file:${file}`, ...(this.cfg.hostname ? [`--hostname=${this.cfg.hostname}`] : [])]);
      if (r.code !== 0) throw new LaunchwrightError('deploy.step.network.join', `tailscale up failed (exit ${r.code}): ${failureLine(r)}`, { context: { code: r.code } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    this.joined = true;
    return { state: 'changed', summary: ctx.ci ? 'joined the tailnet until the run ends' : 'joined the tailnet' };
  }

  /** A CI runner that this run joined leaves the tailnet. A laptop stays on it. */
  async finish(ctx: RunContext): Promise<void> {
    if (!ctx.ci || !this.joined) return;
    const r = await this.tailscale(ctx, ['logout']);
    if (r.code !== 0) throw new LaunchwrightError('deploy.step.network.leave', `tailscale logout failed (exit ${r.code}): ${failureLine(r)}`, { context: { code: r.code } });
    this.joined = false;
  }
}
