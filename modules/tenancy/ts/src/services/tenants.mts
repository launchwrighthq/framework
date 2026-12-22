// Tenants: the rows, the default tenant, and the platform actions.
import { asc, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
import { type Db, DEFAULT_TENANT_ID, pageWindow, tableName, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import { type TenantChangedPayload, tenantCreated, tenantUpdated } from '../events.mts';
import { type TenantRow, type TenantStatus, tenants } from '../schema.mts';
import { TENANT_PAGE_MAX } from '../config.mts';
import { requireLeaf } from './access.mts';
import { TENANT_SLUG, UUID } from './names.mts';

export interface DefaultTenant {
  slug: string;
  name: string;
}

export interface NewTenant {
  slug: string;
  name: string;
}

const payloadOf = (row: TenantRow): TenantChangedPayload => ({ tenantId: row.id, slug: row.slug, name: row.name, status: row.status });

/** The fields of a tenant that a platform operator changes. The slug never changes: it names the brand folder and the subdomain. */
export interface TenantPatch {
  name?: string;
  status?: TenantStatus;
}

/** A page query. `q` matches a part of the slug or the name, in any case. */
export interface TenantPageQuery {
  q?: string;
  /** 1 to config `tenancy.pageMax`. */
  limit: number;
  offset: number;
}

export interface TenantPage {
  rows: TenantRow[];
  total: number;
}


/** An ILIKE pattern that finds `text` anywhere. `%`, `_` and `\` in `text` match themselves. */
function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function checkSlug(slug: string): void {
  if (!TENANT_SLUG.test(slug)) {
    throw new LaunchwrightError('tenancy.tenant.slug', `"${slug}" is not a tenant slug: lower case letters, digits and "-", 1 to 63 characters.`, {
      context: { slug },
    });
  }
}

function checkName(name: string): void {
  if (name.trim() === '' || name.length > 200) {
    throw new LaunchwrightError('tenancy.tenant.name', 'A tenant name has 1 to 200 characters.', { context: { length: name.length } });
  }
}

/** A unique violation (23505) from pg or PGlite, also when Drizzle wraps it. */
function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

/**
 * Inserts the default tenant row (id `DEFAULT_TENANT_ID`) when it is missing. A second call does
 * nothing. Throws `tenancy.default.slug` when another tenant has the slug.
 */
export async function seedDefaultTenant(db: Db, t: DefaultTenant = { slug: 'default', name: 'Default' }): Promise<TenantRow> {
  checkSlug(t.slug);
  await db.insert(tenants).values({ id: DEFAULT_TENANT_ID, slug: t.slug, name: t.name }).onConflictDoNothing();
  const [row] = await db.select().from(tenants).where(eq(tenants.id, DEFAULT_TENANT_ID));
  if (!row) {
    throw new LaunchwrightError('tenancy.default.slug', `Cannot insert the default tenant: another tenant has the slug "${t.slug}". Set tenancy.defaultTenant.slug.`, {
      context: { slug: t.slug },
    });
  }
  return row;
}

/**
 * The SQL that inserts the default tenant row, for a migration file. It does nothing when the row
 * exists. It uses the physical table name under the map of `db`, else the default name.
 */
export function defaultTenantSql(t: DefaultTenant = { slug: 'default', name: 'Default' }, db?: Pick<Db, 'tableName'>): string {
  checkSlug(t.slug);
  const text = (v: string) => `'${v.replaceAll("'", "''")}'`;
  const table = db ? db.tableName('tenancy', 'tenants') : tableName('tenancy', 'tenants');
  return `INSERT INTO "${table}" ("id", "slug", "name", "status") VALUES (${text(DEFAULT_TENANT_ID)}, ${text(t.slug)}, ${text(t.name)}, 'active') ON CONFLICT DO NOTHING;`;
}

/**
 * The tenant rows. Reads (`get`, `bySlug`, `active`) need no actor: resolution and schedules use them.
 * Platform actions (`list`, `page`, `read`, `create`, `update`, `setStatus`) need the leaf in the
 * default tenant, so a global role or a role in the default tenant grants them. `mine` needs no leaf. `rename` needs `tenancy.write` in the
 * tenant itself.
 */
export class TenantService {
  constructor(
    private readonly db: Db,
    private readonly rbac: Pick<RbacService, 'can' | 'rolesOf'>,
    private readonly onChange: () => void = () => undefined,
    private readonly events?: Pick<EventBus, 'emit'>,
    /** The largest page of `page` (config `tenancy.pageMax`). */
    private readonly pageMax: number = TENANT_PAGE_MAX,
  ) {}

  async get(id: string): Promise<TenantRow | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await this.db.select().from(tenants).where(eq(tenants.id, id.toLowerCase()));
    return row;
  }

  async bySlug(slug: string): Promise<TenantRow | undefined> {
    if (!TENANT_SLUG.test(slug)) return undefined;
    const [row] = await this.db.select().from(tenants).where(eq(tenants.slug, slug));
    return row;
  }

  /** Every active tenant, by slug. */
  async active(): Promise<TenantRow[]> {
    return this.db.select().from(tenants).where(eq(tenants.status, 'active')).orderBy(asc(tenants.slug));
  }

  /** Every tenant, by slug. Needs `tenancy.read` in the default tenant. */
  async list(actor: Actor): Promise<TenantRow[]> {
    await requireLeaf(this.rbac, actor, 'tenancy.read', DEFAULT_TENANT_ID);
    return this.db.select().from(tenants).orderBy(asc(tenants.slug));
  }

  /**
   * One page of tenants, newest first, and the count of all matches. Needs `tenancy.read` in the
   * default tenant. A limit outside 1 to `pageMax` or a negative offset throws `db.page.invalid`.
   */
  async page(actor: Actor, query: TenantPageQuery): Promise<TenantPage> {
    await requireLeaf(this.rbac, actor, 'tenancy.read', DEFAULT_TENANT_ID);
    const { limit, offset } = query;
    pageWindow({ pageSize: limit }, { max: this.pageMax });
    if (!Number.isInteger(offset) || offset < 0) {
      throw new LaunchwrightError('db.page.invalid', 'A tenant page has an offset of 0 or more.', { context: { limit, offset } });
    }
    const q = query.q?.trim();
    const where: SQL | undefined = q ? or(ilike(tenants.slug, containsPattern(q)), ilike(tenants.name, containsPattern(q))) : undefined;
    const rows = await this.db.select().from(tenants).where(where).orderBy(desc(tenants.createdAt), desc(tenants.id)).limit(limit).offset(offset);
    return { rows, total: await this.db.$count(tenants, where) };
  }

  /** One tenant for a platform operator. Needs `tenancy.read` in the default tenant. Throws `tenancy.tenant.not-found`. */
  async read(actor: Actor, id: string): Promise<TenantRow> {
    await requireLeaf(this.rbac, actor, 'tenancy.read', DEFAULT_TENANT_ID);
    const row = await this.get(id);
    if (!row) throw new LaunchwrightError('tenancy.tenant.not-found', `No tenant with id ${id}.`, { context: { id } });
    return row;
  }

  /**
   * The active tenants where the user of `actor` holds a role, by name. A global role gives every
   * active tenant. Otherwise it asks `rolesOf` once per active tenant. It needs no leaf.
   */
  async mine(actor: Actor): Promise<TenantRow[]> {
    const active = await this.db.select().from(tenants).where(eq(tenants.status, 'active')).orderBy(asc(tenants.name), asc(tenants.slug));
    if ((await this.rbac.rolesOf(actor.userId)).length > 0) return active;
    const held = await Promise.all(active.map(async (t) => (await this.rbac.rolesOf(actor.userId, t.id)).length > 0));
    return active.filter((_, i) => held[i]);
  }

  /** Creates an `active` tenant. Needs `tenancy.write` in the default tenant. */
  async create(actor: Actor, t: NewTenant, opts: WriteOptions = {}): Promise<TenantRow> {
    if (opts.tx) return withTx(this, opts.tx).create(actor, t);
    await requireLeaf(this.rbac, actor, 'tenancy.write', DEFAULT_TENANT_ID);
    checkSlug(t.slug);
    checkName(t.name);
    let row: TenantRow | undefined;
    try {
      [row] = await this.db.insert(tenants).values({ slug: t.slug, name: t.name.trim() }).returning();
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      throw new LaunchwrightError('tenancy.tenant.exists', `A tenant with the slug "${t.slug}" exists.`, { cause: err, context: { slug: t.slug } });
    }
    if (!row) throw new LaunchwrightError('tenancy.tenant.insert', `The insert of tenant "${t.slug}" gave no row.`, { context: { slug: t.slug } });
    this.onChange();
    await this.events?.emit(tenantCreated, payloadOf(row), { tx: this.db });
    return row;
  }

  /** Renames a tenant. Needs `tenancy.write` in that tenant. */
  async rename(actor: Actor, id: string, name: string, opts: WriteOptions = {}): Promise<TenantRow> {
    if (opts.tx) return withTx(this, opts.tx).rename(actor, id, name);
    await requireLeaf(this.rbac, actor, 'tenancy.write', id);
    checkName(name);
    return this.change(id, { name: name.trim() });
  }

  /**
   * Suspends or resumes a tenant. Needs `tenancy.write` in the default tenant. The default tenant
   * cannot be suspended (`tenancy.tenant.default`).
   */
  async setStatus(actor: Actor, id: string, status: TenantStatus, opts: WriteOptions = {}): Promise<TenantRow> {
    if (opts.tx) return withTx(this, opts.tx).setStatus(actor, id, status);
    await requireLeaf(this.rbac, actor, 'tenancy.write', DEFAULT_TENANT_ID);
    if (id === DEFAULT_TENANT_ID && status !== 'active') {
      throw new LaunchwrightError('tenancy.tenant.default', 'The default tenant cannot be suspended.', { context: { id } });
    }
    return this.change(id, { status });
  }

  /**
   * Changes the name and the status of a tenant for a platform operator. Needs `tenancy.write` in
   * the default tenant. The name rule and the default tenant rule of `rename` and `setStatus`
   * apply. An empty patch gives the row.
   */
  async update(actor: Actor, id: string, patch: TenantPatch, opts: WriteOptions = {}): Promise<TenantRow> {
    if (opts.tx) return withTx(this, opts.tx).update(actor, id, patch);
    await requireLeaf(this.rbac, actor, 'tenancy.write', DEFAULT_TENANT_ID);
    const values: Partial<Pick<TenantRow, 'name' | 'status'>> = {};
    if (patch.name !== undefined) {
      checkName(patch.name);
      values.name = patch.name.trim();
    }
    if (patch.status !== undefined) {
      if (id === DEFAULT_TENANT_ID && patch.status !== 'active') {
        throw new LaunchwrightError('tenancy.tenant.default', 'The default tenant cannot be suspended.', { context: { id } });
      }
      values.status = patch.status;
    }
    if (values.name !== undefined || values.status !== undefined) return this.change(id, values);
    const row = await this.get(id);
    if (!row) throw new LaunchwrightError('tenancy.tenant.unknown', `No tenant with id ${id}.`, { context: { id } });
    return row;
  }

  private async change(id: string, values: Partial<Pick<TenantRow, 'name' | 'status'>>): Promise<TenantRow> {
    const [row] = UUID.test(id) ? await this.db.update(tenants).set(values).where(eq(tenants.id, id)).returning() : [];
    if (!row) throw new LaunchwrightError('tenancy.tenant.unknown', `No tenant with id ${id}.`, { context: { id } });
    this.onChange();
    await this.events?.emit(tenantUpdated, payloadOf(row), { tx: this.db });
    return row;
  }
}
