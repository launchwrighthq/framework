import type { ZodType } from 'zod';
import { closestKey, knownKeys } from './services/config-keys.mts';
import { type BootError, bootError, envFileFor, LaunchwrightError } from './services/errors.mts';
import { z } from './services/zod-mode.mts';

/** The validated project config, one section per module. */
export interface ConfigStore {
  /** The parsed section. Throws LaunchwrightError('kernel.config.missing') for an unknown section. */
  section<T>(name: string): T;
  /** The environment name that createApp received, for example `local` or `production`. */
  readonly env: string | undefined;
  /** The env file that a boot failure names: `.env.<env>`, or `.env`. */
  readonly envFile: string;
}

/** The parts of a process: `web` serves HTTP, `worker` runs queue workers, `all` runs both. */
export const PROCESS_ROLES = ['all', 'web', 'worker'] as const;
export type ProcessRole = (typeof PROCESS_ROLES)[number];

/**
 * Config section `kernel`.
 * - `lifecycle`: the times of `app.stop()`: the lame-duck window in which the health
 *   check fails while the app still serves, then the longest drain. The defaults (5 s and 20 s) fit
 *   inside the 30 s that Kubernetes and ECS give between SIGTERM and SIGKILL.
 * - `role`: the parts that this process runs. Default `all`.
 * - `remoteDb`: true when the process uses a database that a deployed environment shares, such as
 *   a laptop on the staging database. It then runs no scheduled job. Default false.
 * - `deployedEnvs`: the environment names that count as deployed. Default none.
 * - `localDrivers`: the driver names that a deployed environment refuses. Default `fake`, `log` and
 *   `memory`. A driver with `allowsReplicaLocal` passes all the same.
 * - `allowLocalDrivers`: `<kind>.<driver>` entries that a deployed environment accepts all the same.
 * - `dev`: true in a `lw dev` process. `projectSections` sets it from `LW_DEV=1`. Default false.
 * - `sync.timeoutSeconds`: Python only. The longest blocking call through `to_sync`.
 * - `logLevel`: Python only. The level of the Python logger. Default `info`.
 */
export const kernelConfig = z.strictObject({
  lifecycle: z
    .strictObject({
      lameDuckMs: z.number().int().nonnegative().default(5_000),
      drainMs: z.number().int().positive().default(20_000),
    })
    .prefault({}),
  role: z.enum(PROCESS_ROLES).default('all'),
  remoteDb: z.boolean().default(false),
  dev: z.boolean().default(false),
  deployedEnvs: z.array(z.string().min(1)).default([]),
  localDrivers: z.array(z.string().min(1)).default(['fake', 'log', 'memory']),
  allowLocalDrivers: z.array(z.string().regex(/^[a-z0-9_.-]+\.[a-z0-9_-]+$/, 'must be <kind>.<driver>')).default([]),
  sync: z.strictObject({ timeoutSeconds: z.number().positive().optional() }).prefault({}),
  /** Python only: the level of the Python logger. */
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).optional(),
});
export type KernelConfig = z.infer<typeof kernelConfig>;

/** A config section that a provider declares. */
export interface ConfigSection {
  module: string;
  section: string;
  schema: ZodType;
}

/**
 * The BootError `config.key.unknown` for the first unknown key of `error`, naming the key, the
 * section and the closest known key. `envFile` is the file that the message tells the user to
 * check. Undefined when no issue is about an unknown key.
 */
export function unknownKeyError(s: ConfigSection, error: z.ZodError, envFile: string): BootError | undefined {
  const issue = error.issues.find((i) => i.code === 'unrecognized_keys');
  if (issue?.code !== 'unrecognized_keys') return undefined;
  const path = issue.path.map(String);
  const name = issue.keys[0] ?? '';
  const key = [s.section, ...path, name].join('.');
  const closest = closestKey(name, knownKeys(s.schema, issue.path));
  const closestFull = closest === undefined ? undefined : [s.section, ...path, closest].join('.');
  const hint = closestFull === undefined ? 'it has no keys' : `the closest known key is "${closestFull}"`;
  const unknown = issue.keys.map((k) => [s.section, ...path, k].join('.'));
  const others = unknown.length > 1 ? `; other unknown keys: ${unknown.slice(1).map((k) => `"${k}"`).join(', ')}` : '';
  return bootError(
    'config.key.unknown',
    { module: s.module, key, envFile, reason: `is not a key of section "${s.section}"; ${hint}${others}. Remove it or fix its name` },
    { cause: error, context: { section: s.section, closest: closestFull, unknown } },
  );
}

/**
 * Validates each declared section with its zod schema and returns the store.
 * A section that is absent from `raw` is parsed as `{}`, so a schema with defaults needs no entry.
 * Throws BootError `config.key.unknown` for a key that a section does not declare, else
 * `kernel.config.invalid`. Each names the module, the first bad key and the env file.
 */
export function createConfigStore(raw: Record<string, unknown>, sections: ConfigSection[], env?: string): ConfigStore {
  const envFile = envFileFor(env);
  const parsed = new Map<string, unknown>();
  for (const s of sections) {
    const result = s.schema.safeParse(raw[s.section] ?? {});
    if (!result.success) {
      const unknown = unknownKeyError(s, result.error, envFile);
      if (unknown) throw unknown;
      const issue = result.error.issues[0];
      const path = (issue?.path ?? []).map(String);
      const key = [s.section, ...path].join('.');
      const others = result.error.issues.slice(1).map((i) => [s.section, ...i.path.map(String)].join('.'));
      throw bootError(
        'kernel.config.invalid',
        {
          module: s.module,
          key,
          envFile,
          reason: `is invalid (${issue?.message ?? 'invalid value'})${others.length > 0 ? `; other bad keys: ${others.join(', ')}` : ''}`,
        },
        { cause: result.error, context: { section: s.section } },
      );
    }
    parsed.set(s.section, result.data);
  }
  return {
    env,
    envFile,
    section<T>(name: string): T {
      if (parsed.has(name)) return parsed.get(name) as T;
      if (name in raw) return raw[name] as T;
      throw new LaunchwrightError('kernel.config.missing', `No config section "${name}". Add it to the project config.`, {
        context: { section: name, envFile },
      });
    },
  };
}
