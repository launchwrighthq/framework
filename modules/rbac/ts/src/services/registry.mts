// The open permission registry. Any module and the project add leaves to it.
import { BootError, LaunchwrightError } from '@launchwrighthq/kernel';

/** A permission leaf: `area.verb`. The area can have dots (`support.tickets`), the verb has none. */
export const LEAF = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;
const AREA = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;
const VERB = /^[a-z][a-z0-9_-]*$/;

const SET = Symbol.for('launchwright.rbac.permissionSet');

/** The leaves of one area. `definePermissions` makes it. */
export interface PermissionSet<L extends string = string> {
  readonly [SET]: true;
  readonly area: string;
  readonly leaves: readonly L[];
}

/** All leaves of all modules and the project. Bound under `PERMISSIONS`. */
export interface PermissionRegistry {
  /** Every leaf, sorted. */
  all(): string[];
  has(p: string): boolean;
  /** Adds the leaves of a set. A leaf that is already in the registry is not an error. Throws `BootError` for a malformed leaf. */
  register(set: PermissionSet): void;
}

function malformed(what: string, value: string, rule: string): BootError {
  return new BootError('rbac.permission.malformed', `Permission ${what} "${value}" is malformed. ${rule}`, { context: { [what]: value } });
}

/** True for a value that `definePermissions` made. */
export function isPermissionSet(value: unknown): value is PermissionSet {
  return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[SET] === true;
}

/**
 * Declares the leaves `<area>.<verb>` for each verb. Throws `BootError('rbac.permission.malformed')`
 * for an area or a verb outside `[a-z][a-z0-9_-]*`, and for an empty verb list.
 */
export function definePermissions<A extends string, V extends string>(area: A, verbs: readonly V[]): PermissionSet<`${A}.${V}`> {
  if (!AREA.test(area)) throw malformed('area', area, 'An area is lower case words with dots, for example "notes" or "support.tickets".');
  if (verbs.length === 0) throw malformed('area', area, 'Give at least one verb.');
  for (const verb of verbs) {
    if (!VERB.test(verb)) throw malformed('verb', verb, 'A verb is one lower case word, for example "read" or "re_open".');
  }
  const leaves = [...new Set(verbs)].map((verb) => `${area}.${verb}` as `${A}.${V}`);
  return Object.freeze({ [SET]: true as const, area, leaves: Object.freeze(leaves) });
}

/** An empty registry. `rbacProvider` binds one under `PERMISSIONS` with the leaves of `rbac` itself. */
export function createPermissionRegistry(sets: PermissionSet[] = []): PermissionRegistry {
  const leaves = new Set<string>();
  const registry: PermissionRegistry = {
    all: () => [...leaves].sort(),
    has: (p) => leaves.has(p),
    register(set) {
      for (const leaf of set.leaves) {
        if (!LEAF.test(leaf)) throw malformed('leaf', leaf, 'A leaf is "area.verb", for example "notes.read".');
      }
      for (const leaf of set.leaves) leaves.add(leaf);
    },
  };
  for (const set of sets) registry.register(set);
  return registry;
}

/** Throws `rbac.permission.unknown` for each string that is not a leaf of the registry. */
export function assertKnown(registry: PermissionRegistry, perms: readonly string[]): void {
  const unknown = perms.filter((p) => !registry.has(p));
  if (unknown.length > 0) {
    throw new LaunchwrightError('rbac.permission.unknown', `Unknown permission(s): ${unknown.join(', ')}. Declare each leaf with definePermissions and register it.`, {
      context: { unknown },
    });
  }
}
