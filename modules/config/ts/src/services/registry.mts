// The config registry: which keys exist, how each value validates, its default and its flags.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { FAMILY_PATTERN, type FamilyParts, familyRegex, isFamilyKey } from './families.mts';
import { flagValueSchema } from './flag-value.mts';
import { keyScopeProblem } from './scopes.mts';

type ZodType = z.ZodType;

/** The document scope of a key. `tenant`: a tenant row beats the global row. */
export type KeyScope = 'global' | 'tenant';

/**
 * The flags of a key. Set them with zod `.meta()` on the key's schema, and the summary with
 * `.describe()`: `z.number().int().describe('Most sign-ups per hour').meta({ scope: 'tenant' })`.
 */
export interface ConfigKeyMeta {
  /** Default `global`. `tenant` is the same as `scopes: ['tenant']`. */
  scope?: KeyScope;
  /** The scopes besides `global` and `machine` whose rows override the key: `environment`, `tenant` or a custom scope of the `config` section. */
  scopes?: string[];
  /** A secret key is never overridable: `set` refuses it, stored rows are ignored, and no output shows its value. */
  secret?: boolean;
  /** The service reads the key once at start. A change takes effect after a restart. */
  bootOnly?: boolean;
  /** Treat a plain `z.object()` as one value, not as a section of keys. */
  leaf?: boolean;
  /** A feature flag. `defineFlag` sets it; the default must be a flag value. */
  flag?: boolean;
  /** The public route serves the value to any client. A secret key cannot be public. */
  public?: boolean;
  /** The default of some member keys of a family, by member key. The family default covers the other members. */
  defaults?: Record<string, unknown>;
  /** A number key only: a read takes the least (`min`) or the greatest (`max`) value of the rows that apply. */
  merge?: ConfigMerge;
}

/** How a read joins the rows of a key: the least or the greatest value. */
export type ConfigMerge = 'min' | 'max';

/** One key of the registry. */
export interface ConfigEntry {
  /** `<module>.<name>`, for example `abuse.signup_limit_per_hour`. */
  readonly key: string;
  /** The first segment of the key. */
  readonly module: string;
  readonly schema: ZodType;
  /** The JSON Schema of the input value, without the registry flags. */
  readonly jsonSchema: Record<string, unknown>;
  /** The value when no row applies. Already parsed with `schema`. */
  readonly default: unknown;
  /** The default as JSON input, before zod transforms. The exported document holds it. */
  readonly defaultInput: unknown;
  readonly summary: string;
  /** `tenant` when `scopes` holds `tenant`, else `global`. */
  readonly scope: KeyScope;
  /** The scopes besides `global` and `machine` that take a row of the key, sorted. */
  readonly scopes: readonly string[];
  /** True for a key family: `key` holds `{name}` segments, and each member key uses this entry. */
  readonly family: boolean;
  readonly secret: boolean;
  readonly bootOnly: boolean;
  /** A feature flag (`defineFlag`). `Flags.enabled` reads it. */
  readonly flag: boolean;
  /** `GET /v1/config/public` serves the value in force. */
  readonly public: boolean;
  /** True for a key that Python declares: the config provider reads it from the config document. */
  readonly python?: true;
  /** The allowed values of some parts of a family, from the `parts` of a Python entry. */
  readonly parts?: FamilyParts;
  /** The default of some member keys of a family, parsed with `schema`. `defaultOf` reads it. */
  readonly defaults?: Readonly<Record<string, unknown>>;
  /** The member defaults as JSON input, before zod transforms. The exported document holds them. */
  readonly defaultsInput?: Readonly<Record<string, unknown>>;
  /** A read takes the least or the greatest valid value of the rows that apply. */
  readonly merge?: ConfigMerge;
}

/** The keys of one or more modules. Build it with `defineConfigRegistry`. */
export interface ConfigRegistry {
  /** The plain keys and the families (by their pattern), sorted by key. */
  readonly entries: ReadonlyMap<string, ConfigEntry>;
  /** The entry of a plain key, a family pattern, or the family that holds a member key. Throws `config.key.unknown`. */
  entry(key: string): ConfigEntry;
  /** Like `entry`, but undefined for an unknown key. A plain key wins over a family. */
  find(key: string): ConfigEntry | undefined;
  has(key: string): boolean;
}

/** The pattern that `contracts/config.schema.json` sets for a key. */
export const KEY_PATTERN = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_]*)+$/;

/** The registry flags that `.meta()` adds. They are not part of the value's JSON Schema. */
const FLAG_KEYS = ['scope', 'scopes', 'secret', 'bootOnly', 'leaf', 'flag', 'public', 'defaults', 'merge'] as const;

/** True when a row of `scope` can override `entry`. Every key takes `global` and `machine` rows. */
export function entryTakes(entry: ConfigEntry, scope: string): boolean {
  return scope === 'global' || scope === 'machine' || entry.scopes.includes(scope);
}

/** The value of `key` when no row applies: the default of the member key, else the default of `entry`. */
export function defaultOf(entry: ConfigEntry, key: string): unknown {
  return entry.defaults !== undefined && Object.hasOwn(entry.defaults, key) ? entry.defaults[key] : entry.default;
}

/**
 * The member defaults of `key` parsed with `schema`, sorted by member key. Throws
 * `config.registry.defaults` for a plain key, a key that is not a member, or a value that fails the schema.
 */
export function memberDefaults(key: string, schema: ZodType, raw: Record<string, unknown> | undefined, parts?: FamilyParts): Record<string, unknown> | undefined {
  if (raw === undefined) return undefined;
  const members = isFamilyKey(key) ? familyRegex(key, parts) : undefined;
  const out: Record<string, unknown> = {};
  for (const member of Object.keys(raw).sort()) {
    const parsed = schema.safeParse(raw[member]);
    if (members?.test(member) !== true || !parsed.success) {
      const why = parsed.success ? 'it is not a member key of the family' : zodMessage(parsed.error);
      throw new LaunchwrightError('config.registry.defaults', `Config key "${key}" gives a default to "${member}": ${why}. Name a member key and give a value that passes the schema.`, {
        context: { key, member },
      });
    }
    out[member] = parsed.data;
  }
  return out;
}

/** `merge` when it is `min` or `max` on a number schema. Throws `config.registry.merge` otherwise. */
export function mergeOf(key: string, jsonSchema: Record<string, unknown>, merge: unknown): ConfigMerge | undefined {
  if (merge === undefined) return undefined;
  const type = jsonSchema.type;
  const types = Array.isArray(type) ? type : type === undefined ? [] : [type];
  if ((merge === 'min' || merge === 'max') && types.length > 0 && types.every((t) => t === 'integer' || t === 'number')) return merge;
  throw new LaunchwrightError('config.registry.merge', `Config key "${key}" has merge "${String(merge)}". Use "min" or "max" on a key whose schema type is "integer" or "number".`, {
    context: { key },
  });
}

function metaOf(schema: ZodType): ConfigKeyMeta & { description?: string } {
  return (schema.meta() ?? {}) as ConfigKeyMeta & { description?: string };
}

/** A plain `z.object()` is a section of keys. A refined object, or one with `leaf: true`, is one value. */
function isSection(schema: ZodType): schema is z.ZodObject {
  return schema instanceof z.ZodObject && !(schema.def.checks?.length ?? 0) && metaOf(schema).leaf !== true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The zod issues as one line, each with its path when it has one. */
export function zodMessage(error: z.ZodError): string {
  return error.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
}

function jsonSchemaOf(key: string, schema: ZodType): Record<string, unknown> {
  let out: Record<string, unknown>;
  try {
    out = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'throw' }) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('config.registry.type', `Config key "${key}" has a type that JSON cannot hold. Use JSON types only.`, {
      cause,
      context: { key },
    });
  }
  delete out.$schema;
  for (const flag of FLAG_KEYS) delete out[flag];
  return out;
}

/** Throws `config.registry.key` for a key or a family pattern outside the key grammar. */
export function checkKey(key: string): void {
  const family = isFamilyKey(key);
  if ((family ? FAMILY_PATTERN : KEY_PATTERN).test(key)) return;
  throw new LaunchwrightError(
    'config.registry.key',
    `Config key "${key}" must be <module>.<name> in lower case with "_", and a family segment is {name} or prefix_{name} (pattern ${(family ? FAMILY_PATTERN : KEY_PATTERN).source}).`,
    { context: { key } },
  );
}

/** The sorted scopes of a key besides `global` and `machine`, from `scope` and `scopes`. */
function scopesOf(key: string, meta: ConfigKeyMeta): string[] {
  if (meta.scope !== undefined && meta.scope !== 'global' && meta.scope !== 'tenant') {
    throw new LaunchwrightError('config.registry.scope', `Config key "${key}" has scope "${String(meta.scope)}". Use "global" or "tenant".`, { context: { key } });
  }
  const names = new Set([...(meta.scope === 'tenant' ? ['tenant'] : []), ...(meta.scopes ?? [])]);
  for (const name of names) {
    const problem = keyScopeProblem(name);
    if (problem !== undefined) throw new LaunchwrightError('config.registry.scope', `Config key "${key}" has the scope ${problem}.`, { context: { key, scope: name } });
  }
  return [...names].sort();
}

function entryOf(key: string, schema: ZodType, defaults: unknown, hasDefault: boolean): ConfigEntry {
  checkKey(key);
  const meta = metaOf(schema);
  let raw = defaults;
  if (!hasDefault) {
    const fromSchema = schema.safeParse(undefined);
    if (!fromSchema.success || fromSchema.data === undefined) {
      throw new LaunchwrightError('config.registry.default', `Config key "${key}" has no default. Add it to the defaults object.`, { context: { key } });
    }
    raw = fromSchema.data;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new LaunchwrightError('config.registry.default', `The default of config key "${key}" fails its own schema: ${zodMessage(parsed.error)}`, {
      cause: parsed.error,
      context: { key },
    });
  }
  const secret = meta.secret === true;
  const summary = (meta.description ?? '').trim();
  if (!secret && (summary === '' || /[\r\n]/.test(summary))) {
    throw new LaunchwrightError('config.registry.summary', `Config key "${key}" needs a one-line summary. Add .describe('...') to its schema.`, {
      context: { key },
    });
  }
  const scopes = scopesOf(key, meta);
  const family = isFamilyKey(key);
  if (family && (meta.flag === true || meta.public === true)) {
    throw new LaunchwrightError('config.registry.family', `Config key "${key}" is a family, so it cannot be a flag or public.`, { context: { key } });
  }
  const flag = meta.flag === true;
  if (flag && !flagValueSchema.safeParse(parsed.data).success) {
    throw new LaunchwrightError('config.registry.flag', `Config key "${key}" is a flag, so its default must be a flag value. Declare it with defineFlag().`, {
      context: { key },
    });
  }
  if (secret && meta.public === true) {
    throw new LaunchwrightError('config.registry.public', `Config key "${key}" is secret, so it cannot be public.`, { context: { key } });
  }
  const jsonSchema = jsonSchemaOf(key, schema);
  const members = memberDefaults(key, schema, meta.defaults);
  const merge = mergeOf(key, jsonSchema, meta.merge);
  return {
    key,
    module: key.slice(0, key.indexOf('.')),
    schema,
    jsonSchema,
    ...(members === undefined ? {} : { defaults: members, defaultsInput: Object.fromEntries(Object.keys(members).map((m) => [m, meta.defaults?.[m]])) }),
    ...(merge === undefined ? {} : { merge }),
    default: parsed.data,
    defaultInput: raw,
    summary,
    scope: scopes.includes('tenant') ? 'tenant' : 'global',
    scopes,
    family,
    secret,
    bootOnly: meta.bootOnly === true,
    flag,
    public: meta.public === true,
  };
}

function collect(schema: z.ZodObject, defaults: Record<string, unknown>, prefix: string, out: Map<string, ConfigEntry>): void {
  for (const [name, child] of Object.entries(schema.shape as Record<string, ZodType>)) {
    const key = prefix ? `${prefix}.${name}` : name;
    const has = Object.hasOwn(defaults, name);
    if (isSection(child)) {
      const sub = has ? defaults[name] : {};
      if (!isRecord(sub)) {
        throw new LaunchwrightError('config.registry.default', `The default of config section "${key}" must be an object.`, { context: { key } });
      }
      collect(child, sub, key, out);
      continue;
    }
    if (!prefix) {
      throw new LaunchwrightError('config.registry.key', `Config key "${key}" has no module. Put it in a section: { <module>: z.object({ ${key}: ... }) }.`, {
        context: { key },
      });
    }
    out.set(key, entryOf(key, child, defaults[name], has));
  }
}

function registryOf(entries: Map<string, ConfigEntry>): ConfigRegistry {
  const sorted = new Map([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const families = [...sorted.values()].filter((e) => e.family).map((e) => [familyRegex(e.key, e.parts), e] as const);
  const find = (key: string): ConfigEntry | undefined => sorted.get(key) ?? families.find(([regex]) => regex.test(key))?.[1];
  return {
    entries: sorted,
    find,
    has: (key) => find(key) !== undefined,
    entry(key) {
      const found = find(key);
      if (!found) throw new LaunchwrightError('config.key.unknown', `Unknown config key "${key}".`, { context: { key } });
      return found;
    },
  };
}

/**
 * Builds a registry from a zod object with one section per module and the defaults in the same
 * shape: `defineConfigRegistry(z.object({ abuse: z.object({ signup_limit_per_hour: ... }) }), { abuse: { signup_limit_per_hour: 20 } })`.
 * Each leaf is one key. A leaf without a default in `defaults` takes the zod `.default()`.
 * Throws `config.registry.*` for a bad key, a missing or invalid default, a missing summary, or a
 * type that JSON cannot hold.
 */
export function defineConfigRegistry(schema: z.ZodObject, defaults: Record<string, unknown> = {}): ConfigRegistry {
  const entries = new Map<string, ConfigEntry>();
  collect(schema, defaults, '', entries);
  return registryOf(entries);
}

function duplicateError(key: string, first: ConfigEntry, second: ConfigEntry): LaunchwrightError {
  if (first.python === true || second.python === true) {
    return new LaunchwrightError('config.key.duplicate', `Config key "${key}" is declared in TS and in Python. Declare it in one language, then run lw config export.`, {
      context: { key },
    });
  }
  return new LaunchwrightError('config.registry.duplicate', `Config key "${key}" is in two registries.`, { context: { key } });
}

/** A registry of ready entries. A key twice throws `config.registry.duplicate`, or `config.key.duplicate` when one entry is from Python. */
export function entriesRegistry(entries: Iterable<ConfigEntry>): ConfigRegistry {
  const byKey = new Map<string, ConfigEntry>();
  for (const entry of entries) {
    const known = byKey.get(entry.key);
    if (known) throw duplicateError(entry.key, known, entry);
    byKey.set(entry.key, entry);
  }
  return registryOf(byKey);
}

/**
 * Joins the registries of several modules. A key in two registries throws
 * `config.registry.duplicate`, or `config.key.duplicate` when TS and Python both declare it.
 */
export function mergeConfigRegistries(...registries: ConfigRegistry[]): ConfigRegistry {
  return entriesRegistry(registries.flatMap((registry) => [...registry.entries.values()]));
}
