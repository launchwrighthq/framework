import { BaseDriver, z } from '@launchwrighthq/kernel';
import type { RunRecord } from '../../services/record.mts';
import { encodeRecordLine } from '../../services/report.mts';
import { type ExecResult, TARGET_CAPABILITIES, TARGET_SPEC_VERSION, type TargetResult, type TargetRunOptions, type TestTarget } from './contract.mts';
import { isRecordLine, named, resultOf } from './record-line.mts';

const infraResult = z.strictObject({ code: z.string().min(1), message: z.string().min(1) });

export const fakeTargetConfig = z.strictObject({
  /** The exit code of every run. */
  code: z.number().int().min(0).default(0),
  /** The lines every run prints. */
  output: z.array(z.string()).default([]),
  /** The record every run prints last. Without one, the run prints no record line. */
  record: z.unknown().optional(),
  /** The infra result of every run, such as `{ code: 'unreachable', message }`. It wins over `code` and `record`. */
  infra: infraResult.optional(),
});

/**
 * Runs nowhere: it prints `output`, then the record line of `record`, and exits with `code`. The
 * result follows the rules of a record line (`resultOf`). With `infra`, every run gives that infra result.
 */
export class FakeTarget extends BaseDriver implements TestTarget {
  readonly runs: Array<{ args: string[]; cwd: string }> = [];
  readonly execs: Array<{ command: string; cwd: string }> = [];
  code: number;
  output: string[];
  record: RunRecord | undefined;
  infra: z.infer<typeof infraResult> | undefined;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', TARGET_SPEC_VERSION, [...TARGET_CAPABILITIES]);
    const parsed = fakeTargetConfig.parse(cfg);
    this.code = parsed.code;
    this.output = parsed.output;
    this.record = parsed.record as RunRecord | undefined;
    this.infra = parsed.infra;
  }

  async run(args: string[], opts: TargetRunOptions): Promise<TargetResult> {
    this.runs.push({ args: [...args], cwd: opts.cwd });
    const lines = [...this.output, ...(this.record ? [encodeRecordLine(this.record)] : [])];
    for (const line of lines) if (!isRecordLine(line)) opts.onLine(line);
    if (this.infra !== undefined) return { kind: 'infra', ...this.infra };
    return named(resultOf(this.code, lines), this.name);
  }

  /** Records the command and prints `output`. It exits with `code`, or gives `infra`. */
  async exec(command: string, opts: TargetRunOptions): Promise<ExecResult> {
    this.execs.push({ command, cwd: opts.cwd });
    for (const line of this.output) opts.onLine(line);
    if (this.infra !== undefined) return { kind: 'infra', ...this.infra };
    return { kind: 'ran', code: this.code };
  }
}
