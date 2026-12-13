// Builds the inbound services of the status app from the container: the uptime batches, the
// Worker mail, the Alertmanager webhook, the silence checks and the mail pull.
import { DB } from '@launchwrighthq/db';
import { CLOCK, CONFIG, type Container, LaunchwrightError, LOGGER } from '@launchwrighthq/kernel';
import { SECRETS } from '@launchwrighthq/secrets';
import type { OpsStatusConfig } from '../config.mts';
import { OPS_STATUS_ROUTER } from '../tokens.mts';
import { type InboundDeps, type SecretRef, StatusInbound } from './inbound.mts';
import { inboxManagerOf, MailPull } from './mail-pull.mts';
import { StatusUptime, type UptimeDeps } from './uptime.mts';

/** Reads a secret value from the secrets store at each call, so a rotated value needs no restart. */
export async function readStatusSecret(c: Container, ref: SecretRef): Promise<string> {
  const value = await c.get(SECRETS).driver(ref.driver).get(ref.secret);
  if (!value) {
    throw new LaunchwrightError('ops.status.secret', `the secret "${ref.secret}" is not in the secrets store`, {
      context: { secret: ref.secret, driver: ref.driver ?? 'default' },
    });
  }
  return value;
}

const configOf = (c: Container): OpsStatusConfig => c.get(CONFIG).section<OpsStatusConfig>('opsStatus');
const logOf = (c: Container) => c.get(LOGGER).child({ module: 'ops.status' });

/** The uptime service. `overrides` replaces a part, for example the fetch of the own checks. */
export function statusUptimeFrom(c: Container, overrides: Partial<UptimeDeps> = {}): StatusUptime {
  return new StatusUptime({ config: configOf(c), db: c.get(DB), router: c.get(OPS_STATUS_ROUTER), clock: c.get(CLOCK), log: logOf(c), ...overrides });
}

/** The inbound service of the three routes. `overrides` replaces a part. */
export function statusInboundFrom(c: Container, overrides: Partial<InboundDeps> = {}): StatusInbound {
  return new StatusInbound({
    config: configOf(c),
    db: c.get(DB),
    router: c.get(OPS_STATUS_ROUTER),
    uptime: overrides.uptime ?? statusUptimeFrom(c),
    clock: c.get(CLOCK),
    log: logOf(c),
    secret: (ref) => readStatusSecret(c, ref),
    ...overrides,
  });
}

/** The mail pull of `opsStatus.mail.inbox`, or undefined when no inbox is set. */
export function mailPullFrom(c: Container): MailPull | undefined {
  const config = configOf(c);
  const inbox = inboxManagerOf(config, c)?.driver();
  if (inbox === undefined) return undefined;
  return new MailPull({ config, inbox, router: c.get(OPS_STATUS_ROUTER), log: logOf(c) });
}
