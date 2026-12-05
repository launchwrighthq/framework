// The scopes of an override row and the order in which a read tries them.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The scopes that every project has. A custom scope is any other name. */
export type BuiltinScope = 'global' | 'tenant' | 'machine';

export const BUILTIN_SCOPES: readonly BuiltinScope[] = ['global', 'tenant', 'machine'];

/** The pattern of a custom scope name, for example `account`. */
export const SCOPE_NAME = /^[a-z][a-z0-9_]*$/;

/** The custom scopes of a project and the read order of every scope. */
export interface ScopeOrder {
  /** The custom scope names, in read order. */
  readonly custom: readonly string[];
  /** Every scope that a read tries, first one first. A scope that is not in it never wins. */
  readonly order: readonly string[];
}

const isBuiltin = (name: string): name is BuiltinScope => (BUILTIN_SCOPES as readonly string[]).includes(name);

function precedenceError(message: string, precedence: readonly string[]): LaunchwrightError {
  return new LaunchwrightError('config.precedence.invalid', `config.precedence ${message}`, { context: { key: 'config.precedence', precedence: precedence.join(',') } });
}

function checkCustom(scopes: readonly string[]): void {
  for (const name of scopes) {
    if (!SCOPE_NAME.test(name) || isBuiltin(name)) {
      throw new LaunchwrightError('config.scope.invalid', `The custom config scope "${name}" must be a lower case name other than ${BUILTIN_SCOPES.join(', ')}.`, {
        context: { key: 'config.scopes', scope: name },
      });
    }
  }
}

/**
 * The read order of the scopes, with the rules of the Python `resolve_precedence`. `scopes` names
 * the custom scopes. `precedence` orders every scope, the winner first, for example
 * `['account', 'group', 'machine', 'global']`: it names `machine`, ends with `global`, and its
 * other names are the custom scopes. When `scopes` is not empty, they must be the same custom
 * scopes. Without `tenant`, the tenant row comes just before the global row. Without `precedence`
 * the order is machine, each custom scope in the order of `scopes`, tenant, then global.
 *
 * Throws `config.scope.invalid` for a bad custom name, and `config.precedence.invalid` for a
 * duplicate, a missing `machine`, a last scope other than `global`, or other custom scopes.
 */
export function scopeOrder(scopes: readonly string[] = [], precedence?: readonly string[]): ScopeOrder {
  checkCustom(scopes);
  if (precedence === undefined) return { custom: [...scopes], order: ['machine', ...scopes, 'tenant', 'global'] };
  const custom = precedence.filter((name) => !isBuiltin(name));
  checkCustom(custom);
  if (new Set(precedence).size !== precedence.length) throw precedenceError('names a scope twice.', precedence);
  if (!precedence.includes('machine') || precedence.at(-1) !== 'global') throw precedenceError('must name "machine" and end with "global".', precedence);
  const same = [...scopes].sort().join(',') === [...custom].sort().join(',');
  if (scopes.length > 0 && !same) {
    throw precedenceError(`names the custom scopes ${custom.join(', ') || 'none'}, and config.scopes names ${scopes.join(', ')}.`, precedence);
  }
  const order = precedence.includes('tenant') ? [...precedence] : [...precedence.slice(0, -1), 'tenant', 'global'];
  return { custom, order };
}

/** The id of each custom scope of a read, for example `{ account: 'a1' }`. */
export type ScopeIds = Readonly<Record<string, string>>;

/** The cache slot of one override row. */
export const slot = (scope: string, scopeId: string): string => `${scope}:${scopeId}`;

/**
 * The slots that a read tries, first one first: each scope of `order` that the key takes and the
 * read has an id for. `machine` and `global` always apply.
 */
export function candidateSlots(
  order: readonly string[],
  keyScopes: readonly string[],
  machineId: string,
  read: { tenantId?: string | undefined; scopeIds?: ScopeIds | undefined },
): string[] {
  const out: string[] = [];
  for (const scope of order) {
    if (scope === 'machine') out.push(slot('machine', machineId));
    else if (scope === 'global') out.push(slot('global', ''));
    else if (keyScopes.includes(scope)) {
      const id = scope === 'tenant' ? read.tenantId : read.scopeIds?.[scope];
      if (id) out.push(slot(scope, id));
    }
  }
  return out;
}

/** The error of a scope that a key declares, or undefined. A key never declares `global` or `machine`: every key takes them. */
export function keyScopeProblem(name: string): string | undefined {
  if (name === 'global' || name === 'machine') return `"${name}" applies to every key. Leave it out`;
  if (!SCOPE_NAME.test(name)) return `"${name}" is not a scope name (pattern ${SCOPE_NAME.source})`;
  return undefined;
}
