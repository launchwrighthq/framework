// The domains of partner links: add, check, remove and the sync job. A row is in before any
// provider write, and each step runs under the row lock and adopts what the provider holds
// already, so a check, the sync job and a second replica never make one thing twice. A provider
// failure leaves the row `failed` with its last error, and the next step retries it.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import type { DomainKind, DomainsDriver, DomainSetup } from '../drivers/domains/contract.mts';
import { type DomainRow, domainLinks, domains, type PartnerRow } from '../schema.mts';
import { DomainLinks, liveLinkCounts } from './domains-links.mts';
import {
  checkHostname,
  DOMAIN_ERROR_MAX,
  DOMAIN_SETUP_TTL_MS,
  domainCap,
  type DomainsPage,
  type DomainView,
  domainView,
  refuseReserved,
  SYNCING_STATES,
} from './domains-rules.mts';
import { partnerError } from './errors.mts';
import { lockPartner } from './links-rules.mts';

export interface DomainDeps {
  driver: () => DomainsDriver;
  audit: () => AuditLog;
  clock?: Clock;
  /** Marks a write to the partner, so the next twin read of it misses the cache. */
  stamp?: (partnerId: string) => Promise<void>;
  /** Hosts that no partner may claim, such as the console host and the app host. */
  reserved?: readonly string[];
  log?: Logger;
}

/** One step of one domain: the row before and after. */
interface Step {
  before: DomainRow;
  after: DomainRow;
}

const isProviderError = (err: unknown): err is LaunchwrightError => err instanceof LaunchwrightError && err.code.startsWith('partners.domains.');

export class DomainService {
  readonly links: DomainLinks;
  /** A per-replica copy of the provider setup. Any replica rebuilds it, and a stale copy only delays a page. */
  private memo: { at: number; setup: DomainSetup } | undefined;

  constructor(
    private readonly db: Db,
    private readonly deps: DomainDeps,
  ) {
    this.links = new DomainLinks(db);
  }

  private now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** Whether partners may add hostnames, and the CNAME target. A provider that does not answer gives `provider_error`. */
  async setup(fresh = false): Promise<DomainSetup> {
    const at = this.now().getTime();
    if (!fresh && this.memo !== undefined && at - this.memo.at < DOMAIN_SETUP_TTL_MS) return this.memo.setup;
    let setup: DomainSetup;
    try {
      setup = await this.deps.driver().setup();
    } catch (err) {
      if (!isProviderError(err)) throw err;
      this.deps.log?.warn('partners.domain.setup_failed', { code: err.code, error: err.message });
      setup = { enabled: false, cnameTarget: null, reason: 'provider_error' };
    }
    this.memo = { at, setup };
    return setup;
  }

  /** The Domains page of the partner: its rows, newest first, with the cap and the setup. */
  async page(partner: PartnerRow): Promise<DomainsPage> {
    const rows = await this.db.select().from(domains).where(eq(domains.partnerId, partner.id)).orderBy(desc(domains.createdAt), asc(domains.hostname));
    const [counts, setup] = await Promise.all([liveLinkCounts(this.db, rows.map((r) => r.id)), this.setup()]);
    return {
      enabled: setup.enabled,
      cnameTarget: setup.enabled ? setup.cnameTarget : null,
      reason: setup.reason,
      rows: rows.map((r) => domainView(r, counts.get(r.id) ?? 0, setup)),
      used: rows.length,
      max: domainCap(partner),
    };
  }

  /** One row as the page shows it. */
  async view(row: DomainRow): Promise<DomainView> {
    const [counts, setup] = await Promise.all([liveLinkCounts(this.db, [row.id]), this.setup()]);
    return domainView(row, counts.get(row.id) ?? 0, setup);
  }

  /** The partner's own domain, or 404 `partners.domain.unknown`. */
  async own(partner: PartnerRow, id: string): Promise<DomainRow> {
    const [row] = await this.db.select().from(domains).where(and(eq(domains.id, id), eq(domains.partnerId, partner.id)));
    if (row === undefined) throw partnerError(404, 'partners.domain.unknown', 'No such domain.', { domainId: id });
    return row;
  }

  /**
   * Adds a hostname of the partner, inside its cap, then runs its first step. Refuses 400 for a
   * malformed hostname, 409 `reserved`, `taken`, `cap` or `off` while the provider takes no
   * partner hostnames. The partner row stays locked from the count to the insert.
   */
  async add(partner: PartnerRow, input: string, actor: Actor): Promise<DomainView> {
    const hostname = checkHostname(input);
    await this.refuseOurs(hostname);
    const setup = await this.setup(true);
    const row = await this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const [held] = await tx.select({ n: count() }).from(domains).where(eq(domains.partnerId, partner.id));
      const max = domainCap(partner);
      if (Number(held?.n ?? 0) >= max) throw partnerError(409, 'partners.domain.cap', `A partner holds ${max} domains at most.`, { max });
      if (!setup.enabled) throw partnerError(409, 'partners.domain.off', 'The product takes no partner domains now.', { reason: setup.reason });
      const made = await this.insert(tx, { tenantId: partner.tenantId, partnerId: partner.id, hostname, kind: 'cname', addedBy: actor.userId });
      await this.audit(tx, actor, partner.tenantId, 'partners.domain.add', null, { partnerId: partner.id, domainId: made.id, hostname });
      return made;
    });
    await this.deps.stamp?.(partner.id);
    return this.view((await this.step(row.id, true))?.after ?? row);
  }

  /** Adds a zone of ours, shared by every partner of the tenant. Needs a driver with the `zone` capability. */
  async addZone(tenantId: string, input: string, actor: Actor): Promise<DomainRow> {
    const hostname = checkHostname(input);
    if (!this.deps.driver().supports('zone')) throw partnerError(409, 'partners.domain.zones_off', 'The domains provider holds no zones of ours.');
    refuseReserved(hostname, this.deps.reserved ?? []);
    const row = await this.db.transaction(async (tx) => {
      const made = await this.insert(tx, { tenantId, partnerId: null, hostname, kind: 'zone', addedBy: actor.userId });
      await this.audit(tx, actor, tenantId, 'partners.domain.add', null, { partnerId: null, domainId: made.id, hostname });
      return made;
    });
    return (await this.step(row.id, true))?.after ?? row;
  }

  /** Runs one step of the partner's domain now. A changed state writes an audit line. */
  async check(partner: PartnerRow, id: string, actor: Actor): Promise<DomainView> {
    const row = await this.own(partner, id);
    const done = await this.step(row.id, true);
    if (done === undefined) return this.view(row);
    if (done.after.state !== done.before.state) {
      await this.audit(this.db, actor, partner.tenantId, 'partners.domain.check', { domainId: id, state: done.before.state }, { domainId: id, state: done.after.state });
    }
    return this.view(done.after);
  }

  /**
   * Removes the partner's domain and what the provider holds for it. Refuses 409
   * `partners.domain.in_use` while a link uses it. The row stays locked from the count to the
   * delete, and the provider call runs last, so a provider failure rolls the row back.
   */
  async remove(partner: PartnerRow, id: string, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(domains).where(and(eq(domains.id, id), eq(domains.partnerId, partner.id))).for('update');
      if (row === undefined) throw partnerError(404, 'partners.domain.unknown', 'No such domain.', { domainId: id });
      const used = (await liveLinkCounts(tx, [row.id])).get(row.id) ?? 0;
      if (used > 0) throw partnerError(409, 'partners.domain.in_use', `${used} links use ${row.hostname}.`, { domainId: id, links: used });
      await tx.delete(domainLinks).where(eq(domainLinks.domainId, row.id));
      await tx.delete(domains).where(eq(domains.id, row.id));
      await this.audit(tx, actor, partner.tenantId, 'partners.domain.remove', { partnerId: partner.id, domainId: id, hostname: row.hostname, state: row.state }, null);
      try {
        await this.deps.driver().release({ hostname: row.hostname, kind: row.kind as DomainKind, refs: row.refs });
      } catch (err) {
        if (!isProviderError(err)) throw err;
        throw partnerError(502, 'partners.domain.provider', `The domains provider did not release ${row.hostname}. Try again.`, { domainId: id }, err);
      }
    });
    await this.deps.stamp?.(partner.id);
  }

  /** The sync job: one step of each domain that is not live yet, oldest first. A row that a check holds is skipped. */
  async sync(): Promise<{ checked: number; changed: number }> {
    const due = await this.db.select({ id: domains.id }).from(domains).where(inArray(domains.state, [...SYNCING_STATES])).orderBy(asc(domains.createdAt), asc(domains.id));
    let checked = 0;
    let changed = 0;
    for (const { id } of due) {
      const done = await this.step(id, false);
      if (done === undefined) continue;
      checked += 1;
      if (done.after.state !== done.before.state) changed += 1;
    }
    return { checked, changed };
  }

  /**
   * One step of one domain under its row lock. `wait` false skips a row that another step holds.
   * A live domain takes no step. Undefined when the row is gone or skipped.
   */
  private async step(id: string, wait: boolean): Promise<Step | undefined> {
    const done = await this.db.transaction(async (tx): Promise<Step | undefined> => {
      const query = tx.select().from(domains).where(eq(domains.id, id));
      const [before] = await (wait ? query.for('update') : query.for('update', { skipLocked: true }));
      if (before === undefined) return undefined;
      if (before.state === 'live') return { before, after: before };
      const [after] = await tx.update(domains).set(await this.reading(before)).where(eq(domains.id, id)).returning();
      return { before, after: after as DomainRow };
    });
    if (done !== undefined && done.after.partnerId !== null && done.after.state !== done.before.state) await this.deps.stamp?.(done.after.partnerId);
    return done;
  }

  /** The columns of one provider step. A provider failure is `failed` with its message; any other error goes up. */
  private async reading(row: DomainRow): Promise<Partial<DomainRow>> {
    const now = this.now();
    try {
      const r = await this.deps.driver().advance({ hostname: row.hostname, kind: row.kind as DomainKind, refs: row.refs });
      const lastError = r.error === null ? null : r.error.slice(0, DOMAIN_ERROR_MAX);
      return { state: r.state, verification: r.verification, tls: r.tls, nameServers: r.nameServers, refs: { ...r.refs }, lastError, checkedAt: now, liveAt: r.state === 'live' ? (row.liveAt ?? now) : row.liveAt };
    } catch (err) {
      if (!isProviderError(err)) throw err;
      this.deps.log?.warn('partners.domain.failed', { domainId: row.id, hostname: row.hostname, code: err.code, error: err.message });
      return { state: 'failed', lastError: err.message.slice(0, DOMAIN_ERROR_MAX), checkedAt: now };
    }
  }

  /** Refuses a reserved host and a host at or under a zone of ours; the zone itself is `taken`. */
  private async refuseOurs(hostname: string): Promise<void> {
    refuseReserved(hostname, this.deps.reserved ?? []);
    const zones = await this.db.select({ hostname: domains.hostname }).from(domains).where(eq(domains.kind, 'zone'));
    if (zones.some((z) => z.hostname === hostname)) throw taken(hostname);
    refuseReserved(hostname, zones.map((z) => z.hostname));
  }

  private async insert(tx: Db, values: { tenantId: string; partnerId: string | null; hostname: string; kind: DomainKind; addedBy: string }): Promise<DomainRow> {
    const state = values.kind === 'zone' ? 'pending_zone' : 'pending_cname';
    const [row] = await tx.insert(domains).values({ ...values, state }).onConflictDoNothing().returning();
    if (row === undefined) throw taken(values.hostname);
    return row;
  }

  private async audit(tx: Db, actor: Actor, tenantId: string, action: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    const entityId = String((after ?? before)?.domainId ?? '');
    await this.deps.audit().record({ actor, action, entity: 'partners.domain', entityId, before, after, tenantId }, { tx });
  }
}

const taken = (hostname: string) => partnerError(409, 'partners.domain.taken', `${hostname} is taken.`, { hostname });
