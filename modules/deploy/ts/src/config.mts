import { z } from '@launchwrighthq/kernel';
import { LOCK_TIMEOUT_MS } from './services/run-record.mts';
import { HOLD_MAX_MINUTES } from './services/scale-hold.mts';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).prefault({});

/**
 * Config section `deploy`. It holds credentials and paths. The fleet itself (targets, servers,
 * pools, origins, the secret backend) is in the targets file, which holds no credential.
 *
 * - `root`: the project root. The targets file and the tenant folders sit under it.
 * - `file`: the targets file, relative to `root`. The release log (`releases/`) and
 *   `cloudflare-ips.json` sit in its folder.
 * - `target.drivers.<driver>`: the credentials of a target driver (`compose-ssh`, `aws`,
 *   `digitalocean`, `fake`). Boot builds each listed driver, so a missing key fails boot.
 * - `server.drivers.<provider>`: the credentials of a server provider (`hetzner`, `digitalocean`,
 *   `contabo`, `aws`, `fake`).
 * - `lockTimeoutMs`: the age past which `--break-lock` deletes the run lock of an environment.
 * - `holdMaxMinutes`: the longest hold of scale-in. A rollout holds its pools for this time.
 */
export const deployConfig = z.strictObject({
  root: z.string().min(1).default('.'),
  file: z.string().min(1).default('deploy/targets.toml'),
  target: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
  server: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
  lockTimeoutMs: z.number().int().positive().default(LOCK_TIMEOUT_MS),
  holdMaxMinutes: z.number().int().positive().default(HOLD_MAX_MINUTES),
});
export type DeployConfig = z.infer<typeof deployConfig>;
