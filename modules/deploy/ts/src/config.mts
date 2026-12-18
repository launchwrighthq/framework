import { z } from '@launchwrighthq/kernel';
import { KEEP_RUNS, RUN_FLUSH_MS, RUN_HEARTBEAT_MS, RUN_LOST_MS, RUN_PROGRESS_MS } from './drivers/run-store/contract.mts';
import { gitRunStoreConfig } from './drivers/run-store/git.mts';
import { localRunStoreConfig } from './drivers/run-store/local.mts';
import { s3RunStoreConfig } from './drivers/run-store/s3.mts';
import { LOCK_TIMEOUT_MS } from './services/run-record.mts';
import { HOLD_MAX_MINUTES } from './services/scale-hold.mts';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).prefault({});

const runStoreConfig = z
  .strictObject({
    default: z.enum(['git', 's3', 'local', 'fake']).default('git'),
    heartbeatMs: z.number().int().positive().default(RUN_HEARTBEAT_MS),
    flushMs: z.number().int().positive().default(RUN_FLUSH_MS),
    /** The most time between a milestone and the live record write that holds it. */
    progressMs: z.number().int().positive().default(RUN_PROGRESS_MS),
    lostMs: z.number().int().positive().default(RUN_LOST_MS),
    keepRuns: z.number().int().positive().default(KEEP_RUNS),
    drivers: z
      .strictObject({
        git: gitRunStoreConfig.prefault({}),
        s3: s3RunStoreConfig.prefault({}),
        local: localRunStoreConfig.prefault({}),
      })
      .prefault({}),
  })
  .prefault({});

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
 * - `runStore`: where `lw deploy run --apply` keeps its lock, records and step logs (`default`),
 *   the live write intervals, the heartbeat age of a lost run, the runs that each environment
 *   keeps, and the settings of each store (`drivers.git.remote`, `drivers.local.dir`, and
 *   `drivers.s3` with `prefix` and the keys of the storage `s3` driver).
 */
export const deployConfig = z.strictObject({
  root: z.string().min(1).default('.'),
  file: z.string().min(1).default('deploy/targets.toml'),
  target: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
  server: z.strictObject({ default: z.string().min(1).default('fake'), drivers: driverMap }).prefault({}),
  lockTimeoutMs: z.number().int().positive().default(LOCK_TIMEOUT_MS),
  holdMaxMinutes: z.number().int().positive().default(HOLD_MAX_MINUTES),
  runStore: runStoreConfig,
});
export type DeployConfig = z.infer<typeof deployConfig>;
export type RunStoreConfig = DeployConfig['runStore'];
