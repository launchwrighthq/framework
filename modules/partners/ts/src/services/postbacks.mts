// The postbacks of a `postbacks` integration: up to 10 addresses, each with its method, the kinds
// that it sends and its parameter table. A write checks the address shape here and the host
// through the outbound check of `webhooks`, so an address that points into a private network never
// saves. The address can hold a token of the receiver, so an audit row names only its host.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, count, eq, isNull } from 'drizzle-orm';
import { type IntegrationRow, type PartnerRow, type PostbackMethod, type PostbackParam, type PostbackRow, postbacks } from '../schema.mts';
import { closeOpenDeliveries } from './deliveries-state.mts';
import { partnerError } from './errors.mts';
import { goalKind } from './facts-kinds.mts';
import type { IntegrationInput, IntegrationService } from './integrations.mts';
import { goalsOfIntegrations, type IntegrationView, type PostbackView, postbackView } from './integrations-read.mts';
import { POSTBACKS_MAX } from './integrations-rules.mts';
import type { PostbackTransport } from './integrations-tokens.mts';
import { lockPartner } from './links-rules.mts';
import { guardPostback, type IntegrationWriter } from './payment-writes.mts';
import { buildRequest, checkPostback, defaultParams, postbackHost, type PostbackRequest, sampleValues } from './postbacks-request.mts';

export interface PostbackInput {
  method: PostbackMethod;
  url: string;
  allEvents: boolean;
  events?: string[] | undefined;
  /** Left out: the default table of the method. */
  params?: PostbackParam[] | undefined;
  active?: boolean | undefined;
}

export type PostbackPatch = { [K in keyof PostbackInput]?: PostbackInput[K] | undefined };

export interface PostbackDeps {
  integrations: IntegrationService;
  transport: () => PostbackTransport;
  audit: () => AuditLog;
  clock?: Clock;
}

const refuse = (status: number, code: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(status, `partners.postback.${code}`, message, context);
};

const snapshot = (r: Pick<PostbackRow, 'method' | 'url' | 'allEvents' | 'events' | 'params' | 'active'>): Record<string, unknown> => ({
  method: r.method,
  host: postbackHost(r.url),
  allEvents: r.allEvents,
  events: r.events,
  params: r.params.length,
  active: r.active,
});

export class PostbackService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: PostbackDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The most live postbacks of one integration of the partner. */
  cap(partner: PartnerRow): number {
    return partner.maxPostbacks ?? POSTBACKS_MAX;
  }

  /** The kinds that a postback of the integration may list: the allowed kinds and its goals. */
  async sendable(db: Db, partner: PartnerRow, integrationId: string): Promise<string[]> {
    const numbers = (await goalsOfIntegrations(db, [integrationId])).get(integrationId) ?? [];
    return [...this.deps.integrations.allowedKinds(partner), ...numbers.map(goalKind)];
  }

  private async integration(db: Db, partner: PartnerRow, integrationId: string): Promise<IntegrationRow> {
    const row = await this.deps.integrations.row(db, partner.id, integrationId, { lock: true });
    if (row.type !== 'postbacks') refuse(400, 'type', 'Only a postbacks integration has postbacks.', { type: row.type });
    return row;
  }

  /** The events of a write. `kept` holds the stored ones: a kind that was withdrawn later stays, and only an added kind is checked. */
  private async checkEvents(db: Db, partner: PartnerRow, integrationId: string, write: { allEvents: boolean; events: readonly string[] }, kept: readonly string[] = []): Promise<string[]> {
    if (write.allEvents) return [];
    if (write.events.length === 0) refuse(400, 'events', 'A postback sends all events or at least one chosen event.');
    const sendable = await this.sendable(db, partner, integrationId);
    const unknown = write.events.find((e) => !sendable.includes(e) && !kept.includes(e));
    if (unknown !== undefined) refuse(400, 'event', `The postback cannot send ${unknown}.`, { event: unknown });
    return [...new Set(write.events)];
  }

  /** The checks of a new postback that need no lock: the address, the table and the host. */
  private async checkNew(input: PostbackInput): Promise<void> {
    checkPostback({ url: input.url, params: input.params ?? defaultParams(input.method) });
    await this.deps.transport().check(input.url);
  }

  /** Writes a checked postback. The caller holds the lock of the partner. */
  private async insert(tx: Db, partner: PartnerRow, integrationId: string, input: PostbackInput, actor: Actor, writer?: IntegrationWriter): Promise<PostbackView> {
    const integration = await this.integration(tx, partner, integrationId);
    const [held] = await tx.select({ n: count() }).from(postbacks).where(and(eq(postbacks.tenantId, partner.tenantId), eq(postbacks.integrationId, integration.id), isNull(postbacks.removedAt)));
    if ((held?.n ?? 0) >= this.cap(partner)) refuse(409, 'cap', `An integration has ${this.cap(partner)} postbacks at most.`, { max: this.cap(partner) });
    const events = await this.checkEvents(tx, partner, integration.id, { allEvents: input.allEvents, events: input.events ?? [] });
    const next = { method: input.method, url: input.url, params: input.params ?? defaultParams(input.method), allEvents: input.allEvents, events, active: input.active ?? true };
    guardPostback(null, next, writer);
    const [row] = await tx
      .insert(postbacks)
      .values({ tenantId: partner.tenantId, partnerId: partner.id, integrationId: integration.id, ...next })
      .returning();
    if (row === undefined) return refuse(500, 'insert', 'The postback insert gave no row.');
    await this.audit(tx, actor, 'partners.postback.create', row, null, snapshot(row));
    return postbackView(row);
  }

  async create(partner: PartnerRow, integrationId: string, input: PostbackInput, actor: Actor, writer?: IntegrationWriter): Promise<PostbackView> {
    await this.checkNew(input);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      return this.insert(tx, partner, integrationId, input, actor, writer);
    });
  }

  /**
   * Adds an integration with its postbacks in one transaction, so a refused postback leaves no
   * integration behind and the signing secret is never lost. Gives the secret once.
   */
  async addIntegration(partner: PartnerRow, input: IntegrationInput, list: readonly PostbackInput[], actor: Actor, writer?: IntegrationWriter): Promise<{ integration: IntegrationView; secret: string | null }> {
    if (list.length > this.cap(partner)) refuse(409, 'cap', `An integration has ${this.cap(partner)} postbacks at most.`, { max: this.cap(partner) });
    for (const p of list) await this.checkNew(p);
    return this.db.transaction(async (tx) => {
      const made = await this.deps.integrations.create(partner, input, actor, writer, { tx });
      for (const p of list) await this.insert(tx, partner, made.integration.id, p, actor, writer);
      return { ...made, integration: await this.deps.integrations.get(partner, made.integration.id, tx) };
    });
  }

  /** Changes a postback. A field left out keeps its value; a new address or table passes the checks again. */
  async update(partner: PartnerRow, id: string, patch: PostbackPatch, actor: Actor, writer?: IntegrationWriter): Promise<PostbackView> {
    const current = await this.row(this.db, partner.id, id);
    const url = patch.url ?? current.url;
    const params = patch.params ?? current.params;
    if (patch.url !== undefined || patch.params !== undefined) checkPostback({ url, params });
    if (patch.url !== undefined) await this.deps.transport().check(url);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const row = await this.row(tx, partner.id, id, { lock: true });
      const allEvents = patch.allEvents ?? row.allEvents;
      // An edit of other fields takes the stored list as it is, also one that a removed goal left empty.
      const same = patch.events === undefined && allEvents === row.allEvents;
      const events = same ? row.events : await this.checkEvents(tx, partner, row.integrationId, { allEvents, events: patch.events ?? row.events }, row.events);
      const next = { method: patch.method ?? row.method, url, params, allEvents, events, active: patch.active ?? row.active };
      guardPostback(row, next, writer);
      const [after] = await tx
        .update(postbacks)
        .set({ ...next, updatedAt: this.now() })
        .where(eq(postbacks.id, row.id))
        .returning();
      if (after === undefined) return refuse(404, 'unknown', `No postback ${id}.`, { id });
      await this.audit(tx, actor, 'partners.postback.update', after, snapshot(row), snapshot(after));
      return postbackView(after);
    });
  }

  /** Removes a postback: its row stays for the delivery log, and its open deliveries close. */
  async remove(partner: PartnerRow, id: string, actor: Actor): Promise<{ removed: true }> {
    return this.db.transaction(async (tx) => {
      const row = await this.row(tx, partner.id, id, { lock: true });
      const at = this.now();
      await tx.update(postbacks).set({ removedAt: at, active: false, updatedAt: at }).where(eq(postbacks.id, row.id));
      await closeOpenDeliveries(tx, { postbackId: row.id }, 'postback removed', at);
      await this.audit(tx, actor, 'partners.postback.remove', row, snapshot(row), null);
      return { removed: true as const };
    });
  }

  /** The request that a postback, saved or a draft, makes for each kind, with sample values. */
  preview(partner: PartnerRow, postback: { method: PostbackMethod; url: string; params: readonly PostbackParam[] }, kinds: readonly string[]): Array<{ event: string; request: PostbackRequest }> {
    const at = this.now();
    return kinds.map((event) => ({ event, request: buildRequest(postback, event, sampleValues(event, partner.slug, at), { sub1: 'test' }) }));
  }

  /** The live postback of an id of the partner, locked when asked, or 404. */
  async row(db: Db, partnerId: string, id: string, opts: { lock?: boolean } = {}): Promise<PostbackRow> {
    const q = db
      .select()
      .from(postbacks)
      .where(and(eq(postbacks.partnerId, partnerId), eq(postbacks.id, id), isNull(postbacks.removedAt)));
    const [row] = await (opts.lock === true ? q.for('update') : q);
    return row ?? refuse(404, 'unknown', `No postback ${id}.`, { id });
  }

  private async audit(tx: Db, actor: Actor, action: string, row: PostbackRow, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.postback', entityId: row.id, before, after, tenantId: row.tenantId }, { tx });
  }
}
