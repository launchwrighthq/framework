import { z } from '@launchwrighthq/kernel';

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
 */
export const deployConfig = z.strictObject({
  root: z.string().min(1).default('.'),
  file: z.string().min(1).default('deploy/targets.toml'),
  target: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
  server: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
});
export type DeployConfig = z.infer<typeof deployConfig>;
