import { BaseDriver } from '@launchwrighthq/kernel';
import { TARGET_SPEC_VERSION, type TargetResult, type TargetRunOptions, type TestTarget } from './contract.mts';
import { isRecordLine, named, resultOf } from './record-line.mts';

export interface LocalIo {
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

/**
 * Runs `lw test --target local --args-from-env` on this machine with `args` in `LW_TEST_ARGS`,
 * and returns its exit code. The run prints its record line last.
 */
export type LocalCommand = (args: string[], io: LocalIo) => Promise<number>;

/** This machine. It runs `lw test` in this process and reads the record line of the run. */
export class LocalTarget extends BaseDriver implements TestTarget {
  private readonly command: LocalCommand;

  constructor(_cfg: Record<string, unknown> = {}, deps: { local?: LocalCommand } = {}) {
    super('local', TARGET_SPEC_VERSION, ['services', 'reports']);
    this.command = deps.local ?? defaultCommand;
  }

  async run(args: string[], opts: TargetRunOptions): Promise<TargetResult> {
    const lines: string[] = [];
    const keep = (line: string): void => {
      lines.push(line);
      if (!isRecordLine(line)) opts.onLine(line);
    };
    const code = await this.command(args, { cwd: opts.cwd, out: keep, err: keep });
    return named(resultOf(code, lines), this.name);
  }
}

/** `lw test` of this module with no project config. `lw test` and the provider give one with config. */
async function defaultCommand(args: string[], io: LocalIo): Promise<number> {
  const { testCommand } = await import('../../commands/test.command.mts');
  return testCommand.run(['--target', 'local', '--args-from-env'], { ...io, env: { ...process.env, LW_TEST_ARGS: JSON.stringify(args) } });
}
