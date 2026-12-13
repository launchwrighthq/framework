// The Languages card: the Interface column (`auth.users.locale`) and each product column of
// `audience.languageColumns`. A product column takes the value of its fallback column where the
// user set none; "Chosen by" counts the users with a value of their own.
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import type { LanguageReader } from '../config.mts';
import { type FigureRow, rankRows } from './acquisition-figures.mts';

export interface LanguageColumnDef {
  key: string;
  label: string;
  read: LanguageReader;
  fallback?: string | undefined;
}

/** One column of one tenant: users per value, and the users with a value of their own. */
export interface LanguageCounts {
  values: Record<string, number>;
  chosenBy: number;
}

/** Per tenant, per column key. */
export type LanguageTenants = Record<string, Record<string, LanguageCounts>>;

export interface LanguageFigures {
  columns: Array<{ key: string; label: string; total: number; chosenBy: number; rows: FigureRow[] }>;
}

export const INTERFACE = { key: 'interface', label: 'Interface' } as const;

/**
 * The counts of every tenant, for a snapshot. Every live user has an interface locale, so the
 * Interface column counts every live user as chosen.
 */
export async function languageCounts(db: Db, columns: readonly LanguageColumnDef[]): Promise<LanguageTenants> {
  const result = await db.execute(sql`select ${users.tenantId}::text as tenant, ${users.id}::text as id, ${users.locale} as locale from ${users} where ${users.status} = 'active'`);
  const people = (result as unknown as { rows: Array<{ tenant: string; id: string; locale: string }> }).rows;
  const byColumn = new Map<string, Map<string, string>>([[INTERFACE.key, new Map(people.map((p) => [p.id, p.locale]))]]);
  const own = new Map<string, Set<string>>([[INTERFACE.key, new Set(people.map((p) => p.id))]]);
  for (const col of columns) {
    const read = await col.read({ db, tenantIds: null });
    const values = new Map<string, string>();
    const mine = new Set<string>();
    for (const r of read) {
      if (r.value === null) continue;
      values.set(r.userId, r.value);
      mine.add(r.userId);
    }
    const fallback = col.fallback === undefined ? undefined : byColumn.get(col.fallback);
    for (const p of people) if (!values.has(p.id) && fallback?.get(p.id) !== undefined) values.set(p.id, fallback.get(p.id) as string);
    byColumn.set(col.key, values);
    own.set(col.key, mine);
  }
  const out: LanguageTenants = {};
  for (const p of people) {
    const tenant = (out[p.tenant] ??= {});
    for (const [key, values] of byColumn) {
      const value = values.get(p.id);
      if (value === undefined) continue;
      const counts = (tenant[key] ??= { values: {}, chosenBy: 0 });
      counts.values[value] = (counts.values[value] ?? 0) + 1;
      if (own.get(key)?.has(p.id) === true) counts.chosenBy += 1;
    }
  }
  return out;
}

/** The card figures of `tenantIds`: Interface first, then the product columns in their order. */
export function languageFigures(counts: LanguageTenants, columns: ReadonlyArray<Pick<LanguageColumnDef, 'key' | 'label'>>, tenantIds: readonly string[]): LanguageFigures {
  return {
    columns: [INTERFACE, ...columns].map(({ key, label }) => {
      const values = new Map<string, number>();
      let chosenBy = 0;
      for (const t of tenantIds) {
        const c = counts[t]?.[key];
        if (c === undefined) continue;
        chosenBy += c.chosenBy;
        for (const [value, n] of Object.entries(c.values)) values.set(value, (values.get(value) ?? 0) + n);
      }
      return { key, label, chosenBy, ...rankRows(values) };
    }),
  };
}
