// The `status` alert sink: OPS_ALERTS.raise() and clear() in any app become status events,
// which the queue job `ops.status.event` carries to the status app.
import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { type Alert, ALERTS_SPEC_VERSION, type AlertSink } from '../../drivers/alerts/contract.mts';
import type { StatusEvent } from './event.mts';

/** The source of the events that the sink gives. */
export const APP_SOURCE = 'app';

/** Hands one event to the queue, for example `queue.dispatch(statusEventJob, event)`. */
export type EventDispatch = (event: StatusEvent) => Promise<unknown>;

/**
 * The event of one alert. The first line of the message is the title, the rest is the body.
 * Labels: `app` (the app that raised it, when known), `raisedAt`, and `suppressed` when the relay
 * held raises back.
 */
export function alertEvent(alert: Alert, app?: string): StatusEvent {
  const [first = '', ...rest] = alert.message.split('\n');
  const body = rest.join('\n');
  return {
    source: APP_SOURCE,
    key: alert.key,
    severity: alert.severity,
    state: 'firing',
    title: first.trim() === '' ? alert.key : first,
    ...(body === '' ? {} : { body }),
    labels: {
      ...(app === undefined ? {} : { app }),
      raisedAt: alert.at.toISOString(),
      ...(alert.suppressed > 0 ? { suppressed: String(alert.suppressed) } : {}),
    },
  };
}

/** The resolved event of a cleared key. */
export function clearedEvent(key: string, at: Date, app?: string): StatusEvent {
  return {
    source: APP_SOURCE,
    key,
    severity: 'info',
    state: 'resolved',
    title: `${key} is over`,
    labels: { ...(app === undefined ? {} : { app }), resolvedAt: at.toISOString() },
  };
}

/** The alert sink `status`. A failed dispatch rejects with `ops.alerts.deliver`. */
export class StatusAlertSink extends BaseDriver implements AlertSink {
  constructor(
    private readonly dispatch: EventDispatch,
    private readonly app?: string,
  ) {
    super('status', ALERTS_SPEC_VERSION, []);
  }

  async deliver(alert: Alert): Promise<void> {
    await this.send(alertEvent(alert, this.app));
  }

  async resolve(key: string, at: Date): Promise<void> {
    await this.send(clearedEvent(key, at, this.app));
  }

  private async send(event: StatusEvent): Promise<void> {
    try {
      await this.dispatch(event);
    } catch (cause) {
      throw new LaunchwrightError('ops.alerts.deliver', `status sink: the queue refused the event of ${event.key}`, {
        cause,
        context: { sink: 'status', key: event.key },
      });
    }
  }
}
