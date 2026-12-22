// The saved `gpu.*` values of one environment, read from the override table of module `config`.
import type { Db } from '@launchwrighthq/db';
import { and, eq, like, or } from 'drizzle-orm';
import type { GuardedChange, OverridesTable } from './peers.mts';
import type { LiveRow } from './setting-change.mts';

/** The keys that module `gpu` declares start with this. */
export const SETTING_PREFIX = 'gpu.';

export interface SavedRow extends LiveRow {
  scope: 'environment' | 'global';
  updatedBy: string;
  updatedAt: Date;
  reason: string;
}

/**
 * The value in force per key: the row of the environment, else the global row. With `undo`, the
 * rows are those from before that change, which the transaction of `db` holds already.
 */
export async function savedRows(db: Db, overrides: OverridesTable, environment: string, undo?: Pick<GuardedChange, 'key' | 'scope' | 'oldValue'>): Promise<SavedRow[]> {
  const rows = await db
    .select({ key: overrides.key, scope: overrides.scope, value: overrides.value, updatedBy: overrides.updatedBy, updatedAt: overrides.updatedAt, reason: overrides.reason })
    .from(overrides)
    .where(and(like(overrides.key, `${SETTING_PREFIX}%`), or(eq(overrides.scope, 'global'), and(eq(overrides.scope, 'environment'), eq(overrides.scopeId, environment)))));
  const winners = new Map<string, SavedRow>();
  for (const row of rows as SavedRow[]) {
    const changed = undo !== undefined && row.key === undo.key && row.scope === undo.scope;
    if (changed && undo.oldValue === undefined) continue;
    if (row.scope === 'environment' || !winners.has(row.key)) winners.set(row.key, changed ? { ...row, value: undo.oldValue } : row);
  }
  return [...winners.values()].sort((a, b) => a.key.localeCompare(b.key));
}
