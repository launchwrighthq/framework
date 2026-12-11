import { z } from '@launchwrighthq/kernel';
import { readinessConfig } from './services/readiness.mts';

/**
 * Config section `tunnel`. `default` names the driver that `driver()` gives: `cloudflared`,
 * `ngrok`, `tailscale` or `fake`. It is `cloudflared` when absent, because a
 * cloudflared quick tunnel needs no account and no driver config. `drivers` holds the config of
 * each driver. `readiness` is the readiness check of each tool driver that sets no `readiness` of
 * its own. `targetHost` is the host that each tool driver points its tunnel at.
 */
export const tunnelConfig = z.strictObject({
  default: z.string().min(1).default('cloudflared'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  readiness: readinessConfig.optional(),
  targetHost: z.string().min(1).default('127.0.0.1'),
});
export type TunnelConfig = z.infer<typeof tunnelConfig>;
