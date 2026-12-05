import { LaunchwrightError, z } from '@launchwrighthq/kernel';

/**
 * Config section `env`: the env.toml files to merge, in order (the project file comes last), and
 * `selector`, the variable that names the environment. The Python loader reads the same keys.
 * `publicKeys` goes to `[env] publicKeys` of `.agents/harness.toml` only.
 * `store` and `stores` go to `[env.store]` and `[[env.stores]]` of that file only.
 */
const storeValue = z.union([z.string(), z.boolean(), z.array(z.string())]);
const storeKind = z.string().min(1);

/** One secret store of the agent-harness engine. The engine owns the kind names and the keys of each kind. */
export const envStore = z.strictObject({ kind: storeKind }).catchall(storeValue);
export type EnvStore = z.infer<typeof envStore>;

/** One entry of `stores`: a store with a name. */
export const envNamedStore = z.strictObject({ name: z.string().min(1), kind: storeKind }).catchall(storeValue);
export type EnvNamedStore = z.infer<typeof envNamedStore>;

/** The limit of one run of the env engine. The engine edits local files only, in well under a second. */
const ENGINE_TIMEOUT_MS = 60_000;

export const envConfig = z.strictObject({
  files: z.array(z.string()).default(['env.toml']),
  /** The limit of one run of the env engine of `lw env`, in milliseconds. */
  engineTimeoutMs: z.number().int().positive().default(ENGINE_TIMEOUT_MS),
  selector: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]*$/, 'must be an UPPER_SNAKE_CASE variable name')
    .default('LW_ENV'),
  publicKeys: z.array(z.string().min(1)).optional(),
  store: envStore.optional(),
  stores: z.array(envNamedStore).optional(),
});
export type EnvConfig = z.infer<typeof envConfig>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The selector of a project config or of its sections: `env.selector`, over `modules.env.selector`,
 * default `LW_ENV`. Throws `env.config.invalid` for a selector that is not a variable name.
 */
export function envSelector(config: Record<string, unknown>): string {
  const modules = isObject(config.modules) ? config.modules : {};
  const section = { ...(isObject(modules.env) ? modules.env : {}), ...(isObject(config.env) ? config.env : {}) };
  const parsed = envConfig.shape.selector.safeParse(section.selector);
  if (parsed.success) return parsed.data;
  throw new LaunchwrightError('env.config.invalid', `Config key env.selector ${parsed.error.issues[0]?.message ?? 'is invalid'}.`, { context: { key: 'env.selector' } });
}
