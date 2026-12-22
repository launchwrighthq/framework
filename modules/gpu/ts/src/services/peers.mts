// The optional peer `config` of gpu. It loads through `optionalPeer` with a variable specifier, and
// the interfaces list only the members that gpu reads, so a project without it type-checks the gpu
// sources. `tests/unit/services/peers.test.mts` assigns the real module.
import type { Db } from '@launchwrighthq/db';
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

const CONFIG_PEER = '@launchwrighthq/config';

/** The table of the saved overrides of module `config`. */
export type OverridesTable = PgTable & Record<'key' | 'scope' | 'scopeId' | 'value' | 'updatedBy' | 'updatedAt' | 'reason', AnyPgColumn>;

/** One change of a config key, as a guard gets it. */
export interface GuardedChange {
  key: string;
  scope: string;
  scopeId: string;
  /** Undefined when the scope had no row before. */
  oldValue: unknown;
  /** Undefined after a reset. */
  newValue: unknown;
  reset: boolean;
}

export type SettingGuard = (change: GuardedChange, opts: { tx: Db }) => Promise<void>;

/** The members of `@launchwrighthq/config` that gpu reads. */
export interface ConfigPeer {
  readonly DYNAMIC_CONFIG: Token<{ guard(prefix: string, check: SettingGuard): void }>;
  readonly configOverrides: OverridesTable;
}

/** `@launchwrighthq/config`, or undefined when it is not installed. */
export function configPeer(): Promise<ConfigPeer | undefined> {
  return optionalPeer<ConfigPeer>(CONFIG_PEER, () => import(/* @vite-ignore */ CONFIG_PEER));
}
