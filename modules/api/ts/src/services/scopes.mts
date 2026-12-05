// Scopes of keys and tokens: a permission leaf, or a wire alias of a leaf (config `api.scopes.aliases`).
import { LEAF } from '@launchwrighthq/rbac';

/** A wire scope name and the leaf it names, for example `{ 'aliases:read': 'aliases.read' }`. */
export type ScopeAliases = Readonly<Record<string, string>>;

/** The leaf of a scope: the leaf of an alias, else the scope itself. */
export function scopeLeaf(scope: string, aliases: ScopeAliases): string {
  return Object.hasOwn(aliases, scope) ? (aliases[scope] as string) : scope;
}

/** True for a permission leaf, or for an alias in `aliases`. */
export function validScope(scope: string, aliases: ScopeAliases): boolean {
  return Object.hasOwn(aliases, scope) || LEAF.test(scope);
}

/** True when one of `scopes` is `leaf` or an alias of it. */
export function scopesAllow(scopes: readonly string[], leaf: string, aliases: ScopeAliases): boolean {
  return scopes.some((s) => scopeLeaf(s, aliases) === leaf);
}
