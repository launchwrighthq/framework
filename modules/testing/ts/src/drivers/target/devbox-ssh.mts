import { BaseDriver, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { type ExecResult, TARGET_SPEC_VERSION, type TargetResult, type TargetRunOptions, type TestTarget } from './contract.mts';
import { type DevboxRun, devboxClientConfig, type Exec, execDevbox, planDevbox, runDevbox, spawnExec } from './devbox-client.mts';
import { named } from './record-line.mts';

export const devboxSshConfig = devboxClientConfig.extend({
  /**
   * A deployed target of the developer's `DEVBOX_TARGETS`, passed as `--target <name>`. Without it,
   * devbox picks one of `DEVBOX_TARGETS`.
   */
  target: z
    .string()
    .regex(/^[a-z0-9]+$/, 'is a devbox target name: lowercase letters and digits')
    .refine((name) => !['runpod', 'hetzner', 'local'].includes(name), 'names a rented target or this machine; use the devbox-runpod target')
    .optional(),
});

/**
 * The self-hosted devbox servers: `devbox verify` in strict mode on a deployed target. The empty
 * `DEVBOX_RENT` keeps devbox from renting a machine when no deployed target can take the gate.
 */
export class DevboxSshTarget extends BaseDriver implements TestTarget {
  readonly stops = true;
  private readonly cfg: z.infer<typeof devboxSshConfig>;
  private readonly spawn: Exec;
  private readonly clock: Clock;

  constructor(cfg: Record<string, unknown> = {}, deps: { exec?: Exec; clock?: Clock } = {}) {
    super('devbox-ssh', TARGET_SPEC_VERSION, ['services', 'reports', 'isolated']);
    this.cfg = devboxSshConfig.parse(cfg);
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
    return this.cfg.target === undefined ? '' : `devbox target ${this.cfg.target}`;
  }

  private devboxRun(): DevboxRun {
    const verifyArgs = this.cfg.target === undefined ? [] : ['--target', this.cfg.target];
    return { verifyArgs, client: this.cfg, env: { DEVBOX_RENT: '' }, exec: this.spawn, clock: this.clock };
  }
}
