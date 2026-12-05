import { BufferedMetricsDriver } from '../../services/aggregate.mts';

/** Checks each call and drops the series. It has no config keys. */
export class NoneMetricsDriver extends BufferedMetricsDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('none', []);
  }

  protected async send(): Promise<void> {
    return undefined;
  }
}
