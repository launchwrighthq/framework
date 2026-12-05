import { BufferedMetricsDriver, type Series } from '../../services/aggregate.mts';

/** Keeps the series of every flush in memory. For tests. */
export class FakeMetricsDriver extends BufferedMetricsDriver {
  readonly series: Series[] = [];

  constructor(_cfg: Record<string, unknown> = {}) {
    super('fake', ['export']);
  }

  protected async send(series: Series[]): Promise<void> {
    this.series.push(...series);
  }
}
