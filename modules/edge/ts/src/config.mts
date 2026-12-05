import { z } from '@launchwrighthq/kernel';
import { ASSET_PREFIX } from './services/asset-config.mts';
import { CAPABILITIES } from './services/capabilities.mts';
import { PROBE_TIMEOUT_MS } from './services/probe.mts';

/** A provider for a capability: its name, or a table with `provider` and keys for that capability only. */
const selection = z.union([z.string().min(1), z.looseObject({ provider: z.string().min(1) })]);

/** A relative path of one or more segments, with no `.` or `..` segment and no `/` at either end. */
const relativePath = z.string().regex(/^(?!\.\.?(?:\/|$))[\w.-]+(?:\/(?!\.\.?(?:\/|$))[\w.-]+)*$/, 'must be a relative path with no . or .. segment');

/** The hashed asset folder of a client deploy. */
const assets = z
  .strictObject({
    /** The URL prefix of the hashed assets. A path under it never runs the Worker. */
    prefix: z.string().regex(ASSET_PREFIX, 'must start and end with / and name a folder, for example /assets/').default('/assets/'),
    /** The base URLs that `lw edge probe` checks after a client deploy. */
    probe: z.array(z.url()).default([]),
    /** The time limit of one probe request, in milliseconds. */
    probeTimeoutMs: z.number().int().positive().default(PROBE_TIMEOUT_MS),
  })
  .prefault({});

/** Chunk retention. */
const retention = z
  .strictObject({
    /** Unset: on when the `storage` module is installed or `required` is true. */
    enabled: z.boolean().optional(),
    /** True: a skipped or failed merge fails the deploy before upload. */
    required: z.boolean().default(false),
    /** The key prefix in the object store. Keys are `<prefix>/<site>/<generation>/<path>`. */
    prefix: relativePath.default('chunk-archive'),
    /** The asset folder inside the deploy folder. */
    dir: relativePath.default('assets'),
    days: z.number().int().positive().default(14),
    deploys: z.number().int().positive().default(10),
  })
  .prefault({});

/**
 * Config section `edge`.
 *
 * - `providers.<name>` holds the keys that every capability driver of a provider shares: the API
 *   token or key, the account, zone, service or pull zone id.
 * - `capabilities.<capability>` picks the provider that the app uses at run time, for example
 *   `purge = "cloudflare"`, or `kv = { provider = "cloudflare", namespaceId = "..." }`.
 * - `dir` is the folder of the desired-state files of `lw edge plan` and `lw edge apply`.
 * - `assets` and `retention` cover the client deploy: the asset prefix, the probe URLs and the
 *   chunk archive.
 */
export const edgeConfig = z.strictObject({
  providers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  capabilities: z.partialRecord(z.enum(CAPABILITIES), selection).default({}),
  dir: z.string().min(1).default('deploy/edge'),
  /**
   * The Workers of each tenant for `lw edge deploy --tenant`: the driver options (ids such as
   * `accountId`, as stack options) and the plain text vars of the tenant.
   */
  tenants: z
    .record(
      z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}$/, 'must be lower case letters, digits and dashes'),
      z.strictObject({ options: z.record(z.string(), z.unknown()).default({}), vars: z.record(z.string(), z.string()).default({}) }),
    )
    .default({}),
  assets,
  retention,
});
export type EdgeConfig = z.infer<typeof edgeConfig>;
