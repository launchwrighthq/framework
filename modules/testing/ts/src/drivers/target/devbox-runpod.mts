import { BaseDriver, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { type ExecResult, TARGET_SPEC_VERSION, type TargetResult, type TargetRunOptions, type TestTarget } from './contract.mts';
import { type DevboxRun, devboxClientConfig, type Exec, execDevbox, planDevbox, runDevbox, spawnExec } from './devbox-client.mts';
import { named } from './record-line.mts';

export const devboxRunpodConfig = devboxClientConfig.extend({
  cpus: z.union([z.literal(4), z.literal(8), z.literal(16), z.literal(32)]).optional(),
  /** USD per hour, at most 5. */
  maxHourly: z.number().positive().max(5).optional(),
  idleSeconds: z.number().int().positive().optional(),
  regions: z.array(z.string().min(1)).optional(),
  /** The image goes to `.devbox/config.env` through `lw test targets sync`. */
  image: z.string().min(1).optional(),
  /** The provisioning command goes to `.devbox/config.env` through `lw test targets sync`. */
  provision: z.string().min(1).optional(),
});

/**
 * A rented RunPod CPU pod: `devbox verify --target runpod` in strict mode. The pod settings are
 * environment variables of the call, because `.devbox/config.env` refuses them, and strict mode puts
 * them over the developer's file. `RUNPOD_KEY` stays in the developer's `.devbox.env`.
 */
export class DevboxRunpodTarget extends BaseDriver implements TestTarget {
  readonly stops = true;
  private readonly cfg: z.infer<typeof devboxRunpodConfig>;
  private readonly spawn: Exec;
  private readonly clock: Clock;

  constructor(cfg: Record<string, unknown> = {}, deps: { exec?: Exec; clock?: Clock } = {}) {
    super('devbox-runpod', TARGET_SPEC_VERSION, ['services', 'reports', 'isolated', 'rented']);
    this.cfg = devboxRunpodConfig.parse(cfg);
    this.spawn = deps.exec ?? spawnExec;
    this.clock = deps.clock ?? systemClock;
  }

  async run(args: string[], opts: TargetRunOptions): Promise<TargetResult> {
    return named(await runDevbox(args, opts, this.devboxRun()), this.name);
  }

  plan(args: string[], opts: TargetRunOptions): Promise<ExecResult> {
    return planDevbox(args, opts, this.devboxRun());
  }

  exec(command: string, opts: TargetRunOptions): Promise<ExecResult> {
    return execDevbox(command, opts, this.devboxRun());
  }

  detail(): string {
    const { cpus, maxHourly } = this.cfg;
    return [cpus === undefined ? '' : `cpus ${cpus}`, maxHourly === undefined ? '' : `at most ${maxHourly} USD per hour`].filter(Boolean).join(', ');
  }

  private devboxRun(): DevboxRun {
    const env: Record<string, string> = {};
    if (this.cfg.cpus !== undefined) env.DEVBOX_RUNPOD_CPUS = String(this.cfg.cpus);
    if (this.cfg.maxHourly !== undefined) env.DEVBOX_RUNPOD_MAX_HOURLY = String(this.cfg.maxHourly);
    if (this.cfg.idleSeconds !== undefined) env.DEVBOX_RUNPOD_IDLE_SECONDS = String(this.cfg.idleSeconds);
    if (this.cfg.regions !== undefined) env.DEVBOX_RUNPOD_REGIONS = this.cfg.regions.join(',');
    return { verifyArgs: ['--target', 'runpod'], client: this.cfg, env, exec: this.spawn, clock: this.clock };
  }
}
