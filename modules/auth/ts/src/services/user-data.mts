// User data export and erasure across every module. The `personal` and soft delete markers of the
// tables do the work; a user data hook covers what they cannot reach. A table holds rows of a user
// in a `user_id` column, or in a column with a foreign key to `auth_users`.
import {
  acrossTenants,
  type AnyLwTable,
  asTenant,
  type Db,
  defaultTableName,
  type ErasableTable,
  erasableTables,
  eraseRows,
  exportRows,
  metaOf,
  purgeSoftDeleted,
  rawInTenant,
  registeredTables,
  restoreRows,
  softDeleteTables,
  type UserDataHookRegistry,
} from '@launchwrighthq/db';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, inArray, lt, type SQL, sql } from 'drizzle-orm';
import { identities, users } from '../schema/users.mts';
import { accountsOf, deleteVisitorsOf } from './user-accounts.mts';
import { ERASED } from './user-data-hooks.mts';

const DAY = 86_400_000;
const USERS_TABLE = 'auth_users';
/** Columns that hold a credential or its hash. An export leaves them out. */
const SECRET_COLUMN = /(^|_)(secret|hash|password)$/;

export interface UserDataDeps {
  db: Db;
  hooks: UserDataHookRegistry<Db>;
  clock: Clock;
  /** `db.softDelete.graceDays`. */
  graceDays: number;
  /** The tables to read. Default: every table of this process. */
  tables?: () => Iterable<AnyLwTable>;
}

export interface UserExport {
  userId: string;
  tenantId: string;
  exportedAt: string;
  /** The rows of the user by physical table name (the name under the table map), without credential columns. */
  tables: Record<string, Record<string, unknown>[]>;
  /** What each user data hook gave, by module. */
  modules: Record<string, unknown>;
}

export interface EraseReport {
  userId: string;
  /** The rows wiped or soft-deleted, by physical table name (the name under the table map). */
  tables: Record<string, number>;
  /** The modules whose hook ran, in order. */
  hooks: string[];
  /** With `hard`: the rows deleted, by physical table name. The database also deletes the rows that cascade from the user. */
  deleted?: Record<string, number>;
}

/** The options of `UserDataService.eraseUser`. */
export interface EraseOptions {
  /** True: deletes the soft-delete rows of the user and the user in the same transaction, with no grace period and no restore. */
  hard?: boolean;
}

/** `tables` with each table before the ones that it references, so a delete in this order breaks no foreign key. */
function referencingFirst(tables: readonly ErasableTable[]): ErasableTable[] {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const seen = new Set<string>();
  const referencedFirst: ErasableTable[] = [];
  const visit = (t: ErasableTable): void => {
    if (seen.has(t.name)) return;
    seen.add(t.name);
    for (const c of t.columns) {
      const target = c.references === undefined ? undefined : byName.get(c.references.table);
      if (target !== undefined) visit(target);
    }
    referencedFirst.push(t);
  };
  tables.forEach(visit);
  return referencedFirst.reverse();
}

/** The filter of the rows of the users `ids` in `t`, or undefined for a table that holds no user rows. */
function userMatch(t: ErasableTable, tenantId: string, ids: readonly string[]): SQL | undefined {
  const keys = t.name === USERS_TABLE ? ['id'] : t.columns.filter((c) => c.name === 'user_id' || c.references?.table === USERS_TABLE).map((c) => c.name);
  if (keys.length === 0) return undefined;
  const values = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
  const byUser = sql.join(
    keys.map((k) => sql`${sql.identifier(k)} in (${values})`),
    sql` or `,
  );
  const tenant = t.columns.some((c) => c.name === 'tenant_id') ? sql` and ${sql.identifier('tenant_id')} = ${tenantId}` : sql``;
  return sql`(${byUser})${tenant}`;
}

function userMissing(userId: string): LaunchwrightError {
  return new LaunchwrightError('auth.user.missing', `No user ${userId}.`, { context: { userId } });
}

function withoutSecrets(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !SECRET_COLUMN.test(k)));
}

export class UserDataService {
  constructor(private readonly deps: UserDataDeps) {}

  /**
   * The erasable tables that exist in the database. A table that the process defines and the
   * database lacks holds no rows of the user.
   */
  private async tables(): Promise<ErasableTable[]> {
    const all = erasableTables(this.deps.tables ? this.deps.tables() : registeredTables());
    const names = all.map((t) => this.physical(t));
    if (names.length === 0) return [];
    const values = sql.join(
      names.map((n) => sql`(${n})`),
      sql`, `,
    );
    const result = await this.deps.db.execute(sql`select n from (values ${values}) as v(n) where to_regclass(n) is not null`);
    const present = new Set((result as unknown as { rows: Array<{ n: string }> }).rows.map((r) => r.n));
    return all.filter((_, i) => present.has(names[i] as string));
  }

  private physical(t: ErasableTable): string {
    return this.deps.db.tableName(t.module, t.key);
  }

  /** `accountsOf`, which throws `auth.user.missing` for a user that is gone. */
  private async accounts(db: Db, tenantId: string, userId: string, mode: 'lock' | 'read'): Promise<string[]> {
    const ids = await accountsOf(db, tenantId, userId, mode);
    if (ids.length === 0) throw userMissing(userId);
    return ids;
  }

  private async tenantOf(userId: string): Promise<string> {
    const [row] = await this.deps.db.select({ tenantId: users.tenantId }).from(users).where(eq(users.id, userId));
    if (row === undefined) throw userMissing(userId);
    return row.tenantId;
  }

  /**
   * The email addresses of the user in lower case: the email of the user and of each identity,
   * and the subject of an `email` identity. A wiped value (`erased:` and a hash) holds no `@`.
   */
  private async emailsOf(db: Db, tenantId: string, userId: string): Promise<string[]> {
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)));
    const linked = await db
      .select({ email: identities.email, subject: identities.subject, provider: identities.provider })
      .from(identities)
      .where(and(eq(identities.tenantId, tenantId), eq(identities.userId, userId)));
    const all = [user?.email, ...linked.flatMap((i) => [i.email, i.provider === 'email' ? i.subject : null])];
    const emails = all.filter((e): e is string => typeof e === 'string' && e.includes('@')).map((e) => e.toLowerCase());
    return [...new Set(emails)].sort();
  }

  /**
   * Every row of the user in each table that holds user rows and that no hook omits, and the data of
   * each hook, read as the tenant of the user. The rows of an account that was merged into the user
   * come too. A hook gets the user only.
   */
  async exportUser(userId: string): Promise<UserExport> {
    const tenantId = await this.tenantOf(userId);
    return asTenant(tenantId, () => this.exportAs(tenantId, userId));
  }

  private async exportAs(tenantId: string, userId: string): Promise<UserExport> {
    const now = this.deps.clock.date();
    const ids = await this.accounts(this.deps.db, tenantId, userId, 'read');
    const emails = await this.emailsOf(this.deps.db, tenantId, userId);
    const tables: Record<string, Record<string, unknown>[]> = {};
    const omitted = new Set(this.deps.hooks.list().flatMap((h) => h.omits ?? []));
    for (const t of await this.tables()) {
      if (omitted.has(`${t.module}.${t.key}`)) continue;
      const match = userMatch(t, tenantId, ids);
      if (match === undefined) continue;
      const rows = await rawInTenant('export the rows of one user', () => exportRows(this.deps.db, t, match));
      if (rows.length > 0) tables[this.physical(t)] = rows.map(withoutSecrets);
    }
    const modules: Record<string, unknown> = {};
    for (const hook of this.deps.hooks.list()) {
      if (hook.export) modules[hook.module] = await hook.export({ tx: this.deps.db, tenantId, userId, now, emails });
    }
    return { userId, tenantId, exportedAt: now.toISOString(), tables, modules };
  }

  /**
   * In one transaction: reads the emails of the user, wipes the personal columns of the user in
   * every table, soft-deletes the user rows of each soft-delete table, and runs each hook with the
   * emails. An account that was merged into the user is erased with it: each hook runs for it too,
   * with no emails. It runs as the tenant of the user. Safe to run twice. With `hard`, the same
   * transaction then deletes what `purge` deletes after the grace period, for this user only.
   */
  async eraseUser(userId: string, opts: EraseOptions = {}): Promise<EraseReport> {
    const tenantId = await this.tenantOf(userId);
    return asTenant(tenantId, () => this.eraseAs(tenantId, userId, opts));
  }

  private async eraseAs(tenantId: string, userId: string, opts: EraseOptions): Promise<EraseReport> {
    const now = this.deps.clock.date();
    const tables = await this.tables();
    return this.deps.db.transaction(async (tx) => {
      // The lock stops a parallel insert of a row that references the user, such as a session, and a parallel merge.
      const ids = await this.accounts(tx, tenantId, userId, 'lock');
      const emails = await this.emailsOf(tx, tenantId, userId);
      const counts: Record<string, number> = {};
      for (const t of tables) {
        const match = userMatch(t, tenantId, ids);
        if (match === undefined) continue;
        const n = await rawInTenant('erase the rows of one user', () => eraseRows(tx, t, match, now));
        if (n > 0) counts[this.physical(t)] = n;
      }
      const hooks = this.deps.hooks.list();
      for (const hook of hooks) {
        for (const id of ids) await hook.erase({ tx, tenantId, userId: id, now, emails: id === userId ? emails : [] });
      }
      const report = { userId, tables: counts, hooks: hooks.map((h) => h.module) };
      return opts.hard === true ? { ...report, deleted: await this.deleteRows(tx, tables, tenantId, ids) } : report;
    });
  }

  /** Deletes the soft-delete rows and the visitors of the users, then the users. A row of another table that references the user without a cascade fails it. */
  private async deleteRows(tx: Db, tables: readonly ErasableTable[], tenantId: string, ids: readonly string[]): Promise<Record<string, number>> {
    const deleted: Record<string, number> = {};
    for (const t of referencingFirst(tables.filter((x) => x.softDelete && x.name !== USERS_TABLE))) {
      const match = userMatch(t, tenantId, ids);
      if (match === undefined) continue;
      const result = await rawInTenant('delete the rows of one user', () => tx.execute(sql`delete from ${sql.identifier(this.physical(t))} where ${match} returning 1`));
      const { length } = (result as unknown as { rows: unknown[] }).rows;
      if (length > 0) deleted[this.physical(t)] = length;
    }
    const mine = and(eq(users.tenantId, tenantId), inArray(users.id, [...ids])) as SQL;
    const visitorCount = await deleteVisitorsOf(tx, mine);
    if (visitorCount > 0) deleted[tx.tableName('auth', 'visitors')] = visitorCount;
    const gone = await tx.delete(users).where(mine).returning({ id: users.id });
    deleted[tx.tableName('auth', 'users')] = gone.length;
    return deleted;
  }

  /** Within the grace period, undoes the soft delete of the user rows and runs each `restore` hook. Wiped columns stay wiped, and a merged account stays merged. */
  async restoreUser(userId: string): Promise<{ userId: string; rows: number }> {
    const tenantId = await this.tenantOf(userId);
    return asTenant(tenantId, () => this.restoreAs(tenantId, userId));
  }

  private async restoreAs(tenantId: string, userId: string): Promise<{ userId: string; rows: number }> {
    const now = this.deps.clock.date();
    const since = new Date(now.getTime() - this.deps.graceDays * DAY);
    const tables = await this.tables();
    return this.deps.db.transaction(async (tx) => {
      let rows = 0;
      const ids = await this.accounts(tx, tenantId, userId, 'lock');
      for (const t of tables) {
        const match = userMatch(t, tenantId, ids);
        if (match !== undefined) rows += await rawInTenant('restore the rows of one user', () => restoreRows(tx, t, match, since));
      }
      for (const hook of this.deps.hooks.list()) if (hook.restore) await hook.restore({ tx, tenantId, userId, now });
      const merged = ids.filter((id) => id !== userId);
      if (merged.length > 0) {
        await tx
          .update(users)
          .set({ status: 'merged', updatedAt: now })
          .where(and(eq(users.tenantId, tenantId), inArray(users.id, merged), eq(users.status, ERASED)));
      }
      return { userId, rows };
    });
  }

  /** Hard-deletes the soft-deleted rows and the erased users of every tenant past the grace period. */
  async purge(): Promise<{ rows: number; users: number }> {
    return acrossTenants('purge the deleted rows of every tenant', () => this.purgeAll());
  }

  private async purgeAll(): Promise<{ rows: number; users: number }> {
    const before = new Date(this.deps.clock.now() - this.deps.graceDays * DAY);
    const present = new Set((await this.tables()).map((t) => t.name));
    let rows = 0;
    for (const t of softDeleteTables(this.deps.tables ? this.deps.tables() : registeredTables())) {
      if (present.has(defaultTableName(metaOf(t).module, metaOf(t).key))) rows += await purgeSoftDeleted(this.deps.db, t, before);
    }
    const erased = and(eq(users.status, ERASED), lt(users.updatedAt, before)) as SQL;
    return this.deps.db.transaction(async (tx) => {
      await deleteVisitorsOf(tx, erased);
      const gone = await tx.delete(users).where(erased).returning({ id: users.id });
      return { rows, users: gone.length };
    });
  }
}
