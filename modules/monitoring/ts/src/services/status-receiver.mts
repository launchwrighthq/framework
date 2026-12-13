// The Alertmanager receiver `status`: the webhook of the status app of the `ops` module. The
// monitoring module reads the raw `opsStatus` config section, so it needs no import of `ops`.
import { z } from '@launchwrighthq/kernel';
import type { SecretRef } from '../config.mts';

/** The receiver name. A configured receiver may not take it. */
export const STATUS_RECEIVER = 'status';
/** The webhook path of the status app, as `ALERTMANAGER_PATH` of `@launchwrighthq/ops/status` serves it. */
export const STATUS_ALERTMANAGER_PATH = '/ops/status/alertmanager';
/**
 * How often Alertmanager sends the firing `Watchdog` alert to the status app again. The status app
 * alerts after 10 minutes without one (`opsStatus.alertmanager.watchdogMs`), so 5 minutes leaves
 * one lost send of slack.
 */
export const WATCHDOG_REPEAT = '5m';

/** The status app as a receiver: its webhook URL and the secrets key of its bearer token. */
export interface StatusReceiver {
  url: string;
  token: SecretRef;
}

const opsStatusPart = z.object({
  appUrl: z.url({ protocol: /^https?$/ }),
  alertmanager: z.object({ token: z.object({ secret: z.string().min(1) }) }),
});

/**
 * The receiver of a project that runs the status app: config `opsStatus` with `appUrl` and
 * `alertmanager.token`. Undefined when the section is missing or lacks either.
 */
export function statusReceiverOf(opsStatus: unknown): StatusReceiver | undefined {
  const parsed = opsStatusPart.safeParse(opsStatus);
  if (!parsed.success) return undefined;
  return { url: `${parsed.data.appUrl.replace(/\/+$/, '')}${STATUS_ALERTMANAGER_PATH}`, token: { secret: parsed.data.alertmanager.token.secret } };
}
