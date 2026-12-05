// Custom domains of a tenant, verified by a DNS TXT record.
import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { type Db, lockClass, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventBus, LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import type { Actor, RbacService } from '@launchwrighthq/rbac';
import type { DnsLookup } from '../drivers/dns/contract.mts';
import { domainAdded, type DomainChangedPayload, domainRemoved, domainStateChanged } from '../events.mts';
import { type DomainRow, type DomainState, domains, tenants } from '../schema.mts';
import { requireLeaf } from './access.mts';
import { isHostname, isPublicSuffix, isUnder, normalizeHost, UUID } from './names.mts';

/** The TXT record name is `<VERIFY_LABEL>.<hostname>`. */
export const VERIFY_LABEL = '_lw-verify';
/** The TXT record value is `<VERIFY_VALUE_PREFIX><token>`. */
export const VERIFY_VALUE_PREFIX = 'lw-verify=';
/** The advisory lock space of the domain writes: one key per tenant (the cap) and per hostname. */
export const DOMAIN_LOCK_SPACE = lockClass('tenancy.domain');

/** The DNS record that a tenant creates to prove that it controls a hostname. */
export interface VerificationRecord {
  type: 'TXT';
  name: string;
  value: string;
}

export interface DomainOptions {
  /** Hostnames that no tenant can add, with their subdomains. */
  reserved: string[];
  /** A verified or failed domain is checked again after this time. */
  recheckEveryMs: number;
  /** A pending domain becomes failed when its record is still missing after this time. */
  pendingTtlMs: number;
  /** At most this many domains per tenant. */
  maxPerTenant: number;
  now?: () => Date;
  /** The bus that gets the domain events of `events.mts` after each change commits. */
  events?: Pick<EventBus, 'emit'>;
}

/**
 * The result of one DNS check.
 * - `verified`: the record is there; the domain now resolves to its tenant.
 * - `pending`: the record is missing; the domain waits.
 * - `failed`: the record is missing; the domain is pending too long, or it was verified before.
 * - `taken`: the record is there, but another tenant has the hostname verified. The domain is failed.
 */
export type CheckOutcome = 'verified' | 'pending' | 'failed' | 'taken';

export interface CheckResult {
  domain: DomainRow;
  outcome: CheckOutcome;
}

/** The record for a domain row. */
export function verificationRecord(d: Pick<DomainRow, 'hostname' | 'verificationToken'>): VerificationRecord {
  return { type: 'TXT', name: `${VERIFY_LABEL}.${d.hostname}`, value: `${VERIFY_VALUE_PREFIX}${d.verificationToken}` };
}

const domainPayload = (d: DomainRow): DomainChangedPayload => ({ domainId: d.id, tenantId: d.tenantId, hostname: d.hostname, state: d.state });

function unknownDomain(id: string): LaunchwrightError {
  return new LaunchwrightError('tenancy.domain.unknown', `No custom domain with id ${id}.`, { context: { id } });
}

/**
 * The custom domains. Each write needs `tenancy.domains` in the tenant of the domain.
 * `check()` and `due()` need no actor: the recheck job uses them.
 * One hostname can be `verified` for one tenant only. The check holds an advisory lock on the
 * hostname, so two tenants never verify the same hostname at the same time.
 */
export class DomainService {
  private readonly now: () => Date;
  private readonly reserved: string[];

  constructor(
    private readonly db: Db,
    private readonly rbac: Pick<RbacService, 'can'>,
    private readonly dns: () => DnsLookup,
    private readonly opts: DomainOptions,
    private readonly onChange: () => void = () => undefined,
  ) {
    this.now = opts.now ?? (() => systemClock.date());
    this.reserved = opts.reserved.map(normalizeHost);
  }

  /** The domains of a tenant, by hostname. Needs `tenancy.domains` in the tenant. */
  async list(actor: Actor, tenantId: string): Promise<DomainRow[]> {
    await requireLeaf(this.rbac, actor, 'tenancy.domains', tenantId);
    const rows = await scopedQuery(this.db, domains, tenantScope(tenantId)).select();
    return rows.sort((a, b) => (a.hostname < b.hostname ? -1 : a.hostname > b.hostname ? 1 : 0));
  }

  /**
   * Adds a `pending` domain with a new token and gives the TXT record to create.
   * Throws `tenancy.domain.invalid`, `tenancy.domain.reserved`, `tenancy.domain.exists`,
   * `tenancy.domain.limit` or `tenancy.tenant.unknown`.
   */
  async add(actor: Actor, tenantId: string, hostname: string, opts: WriteOptions = {}): Promise<{ domain: DomainRow; record: VerificationRecord }> {
    if (opts.tx) return withTx(this, opts.tx).add(actor, tenantId, hostname);
    await requireLeaf(this.rbac, actor, 'tenancy.domains', tenantId);
    const host = this.checkHostname(hostname);
    const domain = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${DOMAIN_LOCK_SPACE}, hashtext(${`tenant:${tenantId}`}))`);
      const [tenant] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId));
      if (!tenant) throw new LaunchwrightError('tenancy.tenant.unknown', `No tenant with id ${tenantId}.`, { context: { id: tenantId } });
      const q = scopedQuery(tx, domains, tenantScope(tenantId));
      if (await q.first(eq(domains.hostname, host))) {
        throw new LaunchwrightError('tenancy.domain.exists', `Tenant ${tenantId} has the domain ${host}.`, { context: { tenantId, hostname: host } });
      }
      if ((await q.count()) >= this.opts.maxPerTenant) {
        throw new LaunchwrightError('tenancy.domain.limit', `Tenant ${tenantId} has ${this.opts.maxPerTenant} domains, the limit.`, {
          context: { tenantId, limit: this.opts.maxPerTenant },
        });
      }
      const [row] = await q.insert({ hostname: host, verificationToken: randomBytes(24).toString('base64url'), createdAt: this.now() });
      if (!row) throw new LaunchwrightError('tenancy.domain.insert', `The insert of domain ${host} gave no row.`, { context: { hostname: host } });
      return row;
    });
    await this.opts.events?.emit(domainAdded, domainPayload(domain), { tx: this.db });
    return { domain, record: verificationRecord(domain) };
  }

  /** Removes a domain of the tenant. Needs `tenancy.domains` in the tenant. */
  async remove(actor: Actor, tenantId: string, id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).remove(actor, tenantId, id);
    await requireLeaf(this.rbac, actor, 'tenancy.domains', tenantId);
    const removed = UUID.test(id) ? await scopedQuery(this.db, domains, tenantScope(tenantId)).delete(eq(domains.id, id)) : [];
    const [gone] = removed;
    if (gone === undefined) throw unknownDomain(id);
    this.onChange();
    await this.opts.events?.emit(domainRemoved, domainPayload(gone), { tx: this.db });
  }

  /** Checks a domain of the tenant now (the console button). Needs `tenancy.domains` in the tenant. */
  async verify(actor: Actor, tenantId: string, id: string, opts: WriteOptions = {}): Promise<CheckResult> {
    if (opts.tx) return withTx(this, opts.tx).verify(actor, tenantId, id);
    await requireLeaf(this.rbac, actor, 'tenancy.domains', tenantId);
    const row = UUID.test(id) ? await scopedQuery(this.db, domains, tenantScope(tenantId)).first(eq(domains.id, id)) : undefined;
    if (!row) throw unknownDomain(id);
    return this.check(row.id);
  }

  /**
   * Reads the TXT record of a domain and moves its state (see `CheckOutcome`). A lookup failure
   * throws `tenancy.dns.lookup` and changes nothing, because a failure is not a missing record.
   */
  async check(id: string, opts: WriteOptions = {}): Promise<CheckResult> {
    if (opts.tx) return withTx(this, opts.tx).check(id);
    const [row] = UUID.test(id) ? await this.db.select().from(domains).where(eq(domains.id, id)) : [];
    if (!row) throw unknownDomain(id);
    const record = verificationRecord(row);
    const values = await this.dns().txt(record.name);
    const found = values.some((v) => safeEqual(v.trim(), record.value));
    const now = this.now();
    const result = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${DOMAIN_LOCK_SPACE}, hashtext(${`host:${row.hostname}`}))`);
      let outcome: CheckOutcome;
      if (found) {
        const [holder] = await tx
          .select({ id: domains.id })
          .from(domains)
          .where(and(eq(domains.hostname, row.hostname), eq(domains.state, 'verified'), ne(domains.id, row.id)));
        outcome = holder ? 'taken' : 'verified';
      } else if (row.state === 'pending' && now.getTime() - row.createdAt.getTime() < this.opts.pendingTtlMs) {
        outcome = 'pending';
      } else {
        outcome = 'failed';
      }
      const state: DomainState = outcome === 'taken' ? 'failed' : outcome;
      const verifiedAt = state === 'verified' ? (row.state === 'verified' && row.verifiedAt ? row.verifiedAt : now) : row.verifiedAt;
      const [updated] = await tx.update(domains).set({ state, checkedAt: now, verifiedAt }).where(eq(domains.id, row.id)).returning();
      if (!updated) throw unknownDomain(id);
      return { domain: updated, outcome };
    });
    if (result.domain.state !== row.state) {
      this.onChange();
      await this.opts.events?.emit(domainStateChanged, { ...domainPayload(result.domain), from: row.state }, { tx: this.db });
    }
    return result;
  }

  /**
   * The domains that the recheck job checks now, oldest check first: every `pending` domain, and
   * each `verified` or `failed` domain whose last check is older than `recheckEveryMs`.
   */
  async due(limit: number): Promise<DomainRow[]> {
    const stale = new Date(this.now().getTime() - this.opts.recheckEveryMs);
    return this.db
      .select()
      .from(domains)
      .where(
        or(
          eq(domains.state, 'pending'),
          and(inArray(domains.state, ['verified', 'failed']), or(isNull(domains.checkedAt), lt(domains.checkedAt, stale))),
        ),
      )
      .orderBy(sql`${domains.checkedAt} asc nulls first`, asc(domains.createdAt))
      .limit(limit);
  }

  /** The tenant of a verified custom domain, or undefined. */
  async tenantOf(hostname: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ tenantId: domains.tenantId })
      .from(domains)
      .where(and(eq(domains.hostname, normalizeHost(hostname)), eq(domains.state, 'verified')))
      .limit(1);
    return row?.tenantId;
  }

  private checkHostname(hostname: string): string {
    const host = normalizeHost(hostname);
    if (!isHostname(host)) {
      throw new LaunchwrightError('tenancy.domain.invalid', `"${hostname}" is not a hostname such as "shop.example.com".`, { context: { hostname } });
    }
    if (isPublicSuffix(host)) {
      throw new LaunchwrightError('tenancy.domain.public_suffix', `${host} is a public suffix, which many owners share. Add a name under it.`, {
        context: { hostname: host },
      });
    }
    const base = this.reserved.find((r) => isUnder(host, r));
    if (base) {
      throw new LaunchwrightError('tenancy.domain.reserved', `${host} is ${host === base ? '' : 'under '}the reserved domain ${base}.`, {
        context: { hostname: host, reserved: base },
      });
    }
    return host;
  }
}
