// Feature flags: config keys whose value is a flag value. `defineFlag` declares one, `defineFlags`
// makes a registry of them, and `Flags.enabled` reads the value in force and applies the rollout.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FlagActor, flagOn, type FlagRollout, type FlagValue, flagValueSchema } from './flag-value.mts';
import { type ConfigRegistry, defineConfigRegistry, KEY_PATTERN, type KeyScope } from './registry.mts';
import type { ConfigService } from './service.mts';

export interface FlagOptions {
  /** On (true) or off (false) when no override applies. */
  default: boolean;
  /** Narrows an enabled flag to a share of the tenants or users, or to listed ids. */
  rollout?: FlagRollout;
  /** One line for the console editor. */
  summary: string;
  /** `tenant`: a tenant row can override the global row. Default `global`. */
  scope?: KeyScope;
}

/** One flag. Put it in a registry with `defineFlags`. */
export interface FlagDef {
  readonly key: string;
  /** The zod schema of the value, with the summary and the flags of the key. */
  readonly schema: z.ZodType<FlagValue>;
  readonly default: FlagValue;
}

/**
 * Declares feature flag `key` (`<module>.<name>`). The flag is a config key, so it has the
 * overrides, scopes, audit, history and console editor of every key.
 */
export function defineFlag(key: string, opts: FlagOptions): FlagDef {
  if (!KEY_PATTERN.test(key)) {
    throw new LaunchwrightError('config.registry.key', `Flag key "${key}" must be <module>.<name> in lower case with "_" (pattern ${KEY_PATTERN.source}).`, {
      context: { key },
    });
  }
  const value: FlagValue = { enabled: opts.default, ...(opts.rollout ? { rollout: opts.rollout } : {}) };
  const schema = flagValueSchema.describe(opts.summary).meta({ leaf: true, flag: true, ...(opts.scope ? { scope: opts.scope } : {}) });
  return { key, schema: schema as z.ZodType<FlagValue>, default: value };
}

type Tree = Map<string, Tree | FlagDef>;

function toZod(tree: Tree): { schema: z.ZodObject; defaults: Record<string, unknown> } {
  const shape: Record<string, z.ZodType> = {};
  const defaults: Record<string, unknown> = {};
  for (const [name, node] of tree) {
    if (node instanceof Map) {
      const sub = toZod(node);
      shape[name] = sub.schema;
      defaults[name] = sub.defaults;
    } else {
      shape[name] = node.schema;
      defaults[name] = node.default;
    }
  }
  return { schema: z.object(shape), defaults };
}

/** A registry of flags. Join it to the other keys with `mergeConfigRegistries`. Throws `config.registry.*`. */
export function defineFlags(...flags: FlagDef[]): ConfigRegistry {
  const root: Tree = new Map();
  for (const flag of flags) {
    const parts = flag.key.split('.');
    const name = parts.pop() as string;
    let node = root;
    for (const part of parts) {
      const next = node.get(part) ?? new Map();
      if (!(next instanceof Map)) {
        throw new LaunchwrightError('config.registry.key', `Flag key "${flag.key}" is inside flag "${next.key}".`, { context: { key: flag.key } });
      }
      node.set(part, next);
      node = next;
    }
    if (node.has(name)) throw new LaunchwrightError('config.registry.duplicate', `Flag key "${flag.key}" is declared twice, or is a section of another flag.`, { context: { key: flag.key } });
    node.set(name, flag);
  }
  const { schema, defaults } = toZod(root);
  return defineConfigRegistry(schema, defaults);
}

/** Reads the flags of one ConfigService. `ConfigService.flags` and the token `FLAGS` give it. */
export class Flags {
  constructor(private readonly config: ConfigService) {}

  /**
   * True when flag `key` is on for `actor`. The value in force comes from the machine, tenant
   * (`actor.tenantId`) or global row, else the default. A percent rollout takes the stable bucket of
   * the user id or the tenant id. An invalid stored value is off. Throws `config.flag.unknown` for a
   * key that is not a flag.
   */
  enabled(key: string, actor: FlagActor = {}): boolean {
    const entry = this.config.registry.entry(key);
    if (!entry.flag) {
      throw new LaunchwrightError('config.flag.unknown', `Config key "${key}" is not a flag. Declare it with defineFlag().`, { context: { key } });
    }
    const read = { tenantId: actor.tenantId ?? undefined };
    if (this.config.invalidRow(key, read)) return false;
    const value = this.config.get<FlagValue>(key, read);
    return value === undefined ? false : flagOn(key, value, actor);
  }

  /** The keys of every flag in the registry, sorted. */
  keys(): string[] {
    return [...this.config.registry.entries.values()].filter((e) => e.flag).map((e) => e.key);
  }
}
