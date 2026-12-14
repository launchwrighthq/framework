import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { type Alert, ALERTS_SPEC_VERSION, type AlertSink } from './contract.mts';

/** Keeps each alert in memory. `failing` makes deliver() reject, to test a broken channel. */
export class FakeAlertSink extends BaseDriver implements AlertSink {
  readonly delivered: Alert[] = [];
  /** The keys that resolve() got. `failing` makes it reject too. */
  readonly resolved: Array<{ key: string; at: Date }> = [];
  failing = false;

  constructor(_cfg: Record<string, unknown> = {}) {
    super('fake', ALERTS_SPEC_VERSION, []);
  }

  async deliver(alert: Alert): Promise<void> {
    if (this.failing) throw new LaunchwrightError('ops.alerts.deliver', 'fake: the channel is down', { context: { sink: 'fake', key: alert.key } });
    this.delivered.push({ ...alert });
  }

  async resolve(key: string, at: Date): Promise<void> {
    if (this.failing) throw new LaunchwrightError('ops.alerts.deliver', 'fake: the channel is down', { context: { sink: 'fake', key } });
    this.resolved.push({ key, at });
  }
}
