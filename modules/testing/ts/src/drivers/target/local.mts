import { BaseDriver, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { type ExecResult, TARGET_SPEC_VERSION, type TargetResult, type TargetRunOptions, type TestTarget } from './contract.mts';
import { type DevboxRun, devboxClientConfig, devboxHere, type Exec, planDevbox, runDevbox, spawnExec } from './devbox-client.mts';
import { isRecordLine, named, resultOf } from './record-line.mts';

export interface LocalIo {
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

/**
 * Runs `lw test --direct --args-from-env` on this machine with `args` in `LW_TEST_ARGS`, and
 * returns its exit code. The run prints its record line last.
 */
export type LocalCommand = (args: string[], io: LocalIo) => Promise<number>;

/**
 * This machine. With a devbox client and a `.devbox/steps`, it runs `devbox verify --local`, the
 * same selection as on a devbox host. Without them, it runs `lw test --direct` in this process.
 */
export class LocalTarget extends BaseDriver implements TestTarget {
  readonly stops = true;
  private readonly cfg: z.infer<typeof devboxClientConfig>;
  private readonly command: LocalCommand;
  private readonly spawn: Exec;
  private readonly clock: Clock;

  constructor(cfg: Record<string, unknown> = {}, deps: { local?: LocalCommand; exec?: Exec; clock?: Clock } = {}) {
    super('local', TARGET_SPEC_VERSION, ['services', 'reports']);
    this.cfg = devboxClientConfig.parse(cfg);
    this.command = deps.local ?? defaultCommand;
    this.spawn = deps.exec ?? spawnExec;
    this.clock = deps.clock ?? systemClock;
  }

  async run(args: string[], opts: TargetRunOptions): Promise<TargetResult> {
    if (devboxHere(opts.cwd)) return named(await runDevbox(args, opts, this.devboxRun()), this.name);
    const lines: string[] = [];
    const keep = (line: string): void => {
      lines.push(line);
      if (!isRecordLine(line)) opts.onLine(line);
    };
    const code = await this.command(args, { cwd: opts.cwd, out: keep, err: keep });
    return named(resultOf(code, lines), this.name);
  }

  plan(args: string[], opts: TargetRunOptions): Promise<ExecResult> {
    return planDevbox(args, opts, this.devboxRun());
  }

  private devboxRun(): DevboxRun {
    return { verifyArgs: ['--local'], client: this.cfg, env: {}, exec: this.spawn, clock: this.clock };
  }
}

/** `lw test` of this module with no project config. `lw test` and the provider give one with config. */
async function defaultCommand(args: string[], io: LocalIo): Promise<number> {
  const { testCommand } = await import('../../commands/test.command.mts');
  return testCommand.run(['--direct', '--args-from-env'], { ...io, env: { ...process.env, LW_TEST_ARGS: JSON.stringify(args) } });
}
