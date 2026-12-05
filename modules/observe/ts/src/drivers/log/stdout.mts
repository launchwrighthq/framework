import { BaseDriver, z } from '@launchwrighthq/kernel';
import { budgetLine } from '../../services/line-budget.mts';
import { toLine } from '../../services/records.mts';
import { type DriverStamp, type StampOption, stampOf } from '../../services/stamp.mts';
import { LOG_SPEC_VERSION, type LogDriver, type LogRecord } from './contract.mts';

export const stdoutConfig = z.strictObject({
  /** The most bytes of one line. A longer line becomes a smaller valid line. No value: no limit. */
  maxLineBytes: z.number().int().min(256).optional(),
  /** The stack frames that an over-budget line keeps in `err` and `error`. */
  stackFrames: z.number().int().min(0).default(10),
});

/**
 * Writes one JSON object per line to stdout: `level`, `time`, `msg`, `version`, `release`, then the fields.
 * The format is the same as the kernel's jsonLogger. With `maxLineBytes`, a longer line passes
 * `budgetLine` and stays valid JSON with `truncated: true` and `origBytes`.
 */
export class StdoutLogDriver extends BaseDriver implements LogDriver {
  private readonly out: (line: string) => void;
  private readonly cfg: z.infer<typeof stdoutConfig>;
  private readonly stamp: DriverStamp;

  constructor(cfg: Record<string, unknown> = {}, opts: { write?: (line: string) => void } & StampOption = {}) {
    super('stdout', LOG_SPEC_VERSION, []);
    this.cfg = stdoutConfig.parse(cfg);
    this.stamp = stampOf(opts);
    this.out = opts.write ?? ((line) => void process.stdout.write(`${line}\n`));
  }

  async write(record: LogRecord): Promise<void> {
    const line = toLine(record, this.stamp);
    // level, time and msg come first, and a field of the same name does not replace them.
    const out: Record<string, unknown> = { level: line.level, time: line.time, msg: line.msg };
    for (const [k, v] of Object.entries(line.fields)) if (!(k in out)) out[k] = v;
    const text = JSON.stringify(out);
    this.out(this.cfg.maxLineBytes === undefined ? text : budgetLine(text, this.cfg.maxLineBytes, this.cfg.stackFrames));
  }

  async flush(): Promise<void> {
    return undefined;
  }
}
