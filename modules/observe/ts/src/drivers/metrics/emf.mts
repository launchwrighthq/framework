import { z } from '@launchwrighthq/kernel';
import { BufferedMetricsDriver, type Series } from '../../services/aggregate.mts';

export const emfConfig = z.strictObject({
  /** The CloudWatch namespace of every metric. */
  namespace: z.string().min(1).default('app'),
  /** Milliseconds between two timed flushes. 0 turns the timer off. */
  intervalMs: z.number().int().nonnegative().default(60_000),
});
export type EmfConfig = z.infer<typeof emfConfig>;

/** CloudWatch takes at most 100 values in one metric array. */
const MAX_VALUES = 100;

/**
 * Writes each series as one CloudWatch embedded metric format (EMF) line to stdout.
 * The tag names are the dimensions. A counter has unit `Count` and its sum. A gauge has unit
 * `None` and its last value. A histogram has unit `None` and an array of its values, in lines of
 * at most 100 values. The CloudWatch agent or Lambda turns the lines into metrics.
 */
export class EmfMetricsDriver extends BufferedMetricsDriver {
  private readonly cfg: EmfConfig;
  private readonly out: (line: string) => void;

  constructor(cfg: Record<string, unknown>, opts: { write?: (line: string) => void } = {}) {
    const parsed = emfConfig.parse(cfg);
    super('emf', ['export'], parsed.intervalMs);
    this.cfg = parsed;
    this.out = opts.write ?? ((line) => void process.stdout.write(`${line}\n`));
  }

  protected async send(series: Series[]): Promise<void> {
    for (const s of series) {
      const unit = s.type === 'counter' ? 'Count' : 'None';
      const values: Array<number | number[]> = [];
      if (s.type === 'histogram') {
        for (let i = 0; i < s.values.length; i += MAX_VALUES) values.push(s.values.slice(i, i + MAX_VALUES));
      } else {
        values.push(s.value);
      }
      for (const value of values) {
        const doc = {
          _aws: {
            Timestamp: s.end,
            CloudWatchMetrics: [
              { Namespace: this.cfg.namespace, Dimensions: [Object.keys(s.tags)], Metrics: [{ Name: s.name, Unit: unit }] },
            ],
          },
          ...s.tags,
          [s.name]: value,
        };
        this.out(JSON.stringify(doc));
      }
    }
  }
}
