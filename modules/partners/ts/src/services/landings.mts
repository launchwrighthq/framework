// The landings of the partners and of the product. A landing holds the page document of the
// generation in work and the generation that its links serve. A private landing of a partner
// publishes at once; a public landing, a new generation of a public landing and "make public" wait
// for a `partners.landing` request of the approvals queue. A landing of the product publishes at
// once, and an operator makes it public. Each write locks the landing row, so a second run of a
// publish or a decision writes nothing.
import type { AuditLog } from '@launchwrighthq/audit';
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { type LandingAsk, type LandingRow, landings, type LinkTarget } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { RequestQueue } from './requests.mts';
import { type AssetSource, type LandingTemplate, templateTakes } from './templates.mts';

/** The request kind of a public landing. */
export const LANDING_KIND = 'partners.landing';

/** The payload of a `partners.landing` request. */
export interface LandingRequestPayload {
  tenantId: string;
  landingId: string;
  partnerId: string;
  ask: LandingAsk;
  /** The generation that the approval publishes. */
  generation: number;
}

/** Who may pick a landing: its owner alone, or every partner. */
export type Visibility = 'private' | 'public';

export interface NewLanding {
  tenantId: string;
  /** Null: a landing of the product. */
  partnerId: string | null;
  subject: LinkTarget;
  template: string;
  page?: unknown;
}

export interface LandingDeps {
  templates: NamedRegistry<LandingTemplate>;
  sources: NamedRegistry<AssetSource>;
  queue: () => RequestQueue;
  audit: () => AuditLog;
  /** Marks a write to a partner, so the next twin read misses the cache. */
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

const refuse = (status: number, code: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(status, `partners.landing.${code}`, message, context);
};

const snapshot = (l: LandingRow): Record<string, unknown> => ({ state: l.state, public: l.public, generation: l.generation, liveGeneration: l.liveGeneration, askedFor: l.askedFor });

const UUID = z.uuid();

export const subjectKeyOf =(s: LinkTarget): string => `${s.kind}:${s.key}`;

export class LandingService {
  constructor(
    protected readonly db: Db,
    readonly deps: LandingDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The template of a landing. A template that the product no longer registers gives 409 `partners.landing.template`. */
  templateOf(row: Pick<LandingRow, 'template'>): LandingTemplate {
    return this.deps.templates.find(row.template) ?? refuse(409, 'template', `No landing template ${row.template}.`, { template: row.template });
  }

  /** The page document checked by the schema of the template, or 400 `partners.landing.page`. */
  checkPage(template: LandingTemplate, raw: unknown): Record<string, unknown> {
    const parsed = template.page.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return refuse(400, 'page', `The page document is wrong at ${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}.`, { template: template.name });
    }
    return parsed.data as Record<string, unknown>;
  }

  /** A new draft landing of one content item. The template must take the item, and the item needs an asset source. */
  async create(input: NewLanding, actor: Actor, opts: WriteOptions = {}): Promise<LandingRow> {
    const template = this.deps.templates.find(input.template) ?? refuse(400, 'template', `No landing template ${input.template}.`, { template: input.template });
    const source = this.deps.sources.find(input.subject.kind) ?? refuse(400, 'subject', `No asset source for ${input.subject.kind}.`, { kind: input.subject.kind });
    const db = opts.tx ?? this.db;
    const assets = (await asTenant(input.tenantId, () => source.assets({ db, tenantId: input.tenantId, locale: 'en' }, input.subject.key))) ?? refuse(400, 'subject', `No live ${input.subject.kind} ${input.subject.key}.`, { kind: input.subject.kind });
    if (!templateTakes(template, input.subject.kind, assets)) refuse(400, 'template_subject', `The template ${template.name} does not take this item.`, { template: template.name });
    const page = input.page === undefined ? null : this.checkPage(template, input.page);
    const subject = { kind: input.subject.kind, key: input.subject.key };
    const [made] = await db
      .insert(landings)
      .values({ tenantId: input.tenantId, partnerId: input.partnerId, subject, subjectKey: subjectKeyOf(subject), template: template.name, page, createdBy: actor.userId })
      .returning();
    const row = made as LandingRow;
    await this.audit(db, actor, 'partners.landing.create', row, null, snapshot(row));
    return row;
  }

  /** One landing of a tenant, or null. */
  async find(tenantId: string, id: string, tx: Db = this.db): Promise<LandingRow | null> {
    if (!UUID.safeParse(id).success) return null;
    const [row] = await tx.select().from(landings).where(eq(landings.id, id)).limit(1);
    return row === undefined || row.tenantId !== tenantId ? null : row;
  }

  /** One landing of a tenant, or 404. */
  async get(tenantId: string, id: string, tx: Db = this.db): Promise<LandingRow> {
    return (await this.find(tenantId, id, tx)) ?? refuse(404, 'unknown', 'No such landing.', { landing: id });
  }

  /** A landing that a partner may open: its own one that is not retired, or a public live one. Else 404. */
  async ofPartner(tenantId: string, partnerId: string, id: string, tx: Db = this.db): Promise<LandingRow> {
    const row = await this.get(tenantId, id, tx);
    const own = row.partnerId === partnerId && row.state !== 'retired';
    if (!own && !(row.public && row.state === 'live')) refuse(404, 'unknown', 'No such landing.', { landing: id });
    return row;
  }

  /** The row under a lock until the transaction ends. */
  protected async locked(tx: Db, id: string): Promise<LandingRow> {
    const [row] = await tx.select().from(landings).where(eq(landings.id, id)).for('update');
    return row ?? refuse(404, 'unknown', 'No such landing.', { landing: id });
  }

  /**
   * Writes the page document of a generation. The generation in work takes a new document while no
   * request reviews it; the next generation starts once the one in work is live.
   */
  async saveDraft(tenantId: string, id: string, generation: number, page: unknown, actor: Actor, opts: WriteOptions = {}): Promise<LandingRow> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.saveDraft(tenantId, id, generation, page, actor, { tx }));
    const tx = opts.tx;
    const row = await this.locked(tx, (await this.get(tenantId, id, tx)).id);
    if (row.state === 'retired') refuse(409, 'retired', 'This landing is retired.');
    const checked = this.checkPage(this.templateOf(row), page);
    const next = generation === row.generation + 1 && row.liveGeneration === row.generation;
    if (generation !== row.generation && !next) refuse(409, 'generation', `Generation ${generation} is not the one in work.`, { generation, inWork: row.generation });
    if (!next && row.askedFor !== null) refuse(409, 'review', 'This generation waits for review.');
    const [after] = await tx
      .update(landings)
      .set({ page: checked, generation, ...(row.state === 'rejected' ? { state: 'draft' } : {}), updatedAt: this.now() })
      .where(eq(landings.id, row.id))
      .returning();
    return after as LandingRow;
  }

  /**
   * Publishes the generation in work. A partner landing that stays private publishes at once; a
   * public one opens a request, and the answer carries its id. A landing whose generation in work
   * is live and whose visibility is as asked changes nothing.
   */
  async publish(tenantId: string, id: string, visibility: Visibility, actor: Actor, opts: WriteOptions = {}): Promise<LandingRow> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.publish(tenantId, id, visibility, actor, { tx }));
    const wantPublic = visibility === 'public';
    const tx = opts.tx;
    const row = await this.locked(tx, (await this.get(tenantId, id, tx)).id);
    if (row.state === 'retired') refuse(409, 'retired', 'This landing is retired.');
    if (row.page === null) refuse(409, 'empty', 'This landing has no page yet.');
    if (row.askedFor !== null) return row;
    if (row.partnerId === null) return this.promote(tx, row, actor, { public: wantPublic || row.public });
    const inWorkLive = row.liveGeneration === row.generation;
    if (!wantPublic && !row.public) return inWorkLive ? row : this.promote(tx, row, actor, {});
    if (inWorkLive && (row.public || !wantPublic)) return row;
    const ask: LandingAsk = row.public ? 'generation' : 'public';
    const payload: LandingRequestPayload = { tenantId: row.tenantId, landingId: row.id, partnerId: row.partnerId, ask, generation: row.generation };
    const request = await this.deps.queue().request(LANDING_KIND, payload, actor, { tx });
    return this.write(tx, row, { askedFor: ask, requestId: request.id }, actor, `partners.landing.ask_${ask}`);
  }

  /** Makes the generation in work the live one. */
  protected promote(tx: Db, row: LandingRow, actor: Actor, set: Partial<LandingRow>): Promise<LandingRow> {
    const now = this.now();
    return this.write(tx, row, { livePage: row.page, liveGeneration: row.generation, state: 'live', publishedAt: now, reason: null, ...set }, actor, 'partners.landing.publish');
  }

  /** The approval of a request: a public landing, and the generation of the request when it is not live yet. */
  async approve(tx: Db, p: LandingRequestPayload, requestId: string, actor: Actor): Promise<void> {
    const row = await this.locked(tx, p.landingId);
    if (row.requestId !== requestId) return;
    const set: Partial<LandingRow> = { askedFor: null, requestId: null, ...(p.ask === 'public' ? { public: true } : {}) };
    if (p.generation === row.generation && row.liveGeneration !== row.generation && row.page !== null) {
      await this.promote(tx, row, actor, set);
      return;
    }
    await this.write(tx, row, set, actor, 'partners.landing.approve');
  }

  /** The refusal of a request. A landing that never served is `rejected`; a live one keeps serving. */
  async reject(tx: Db, p: LandingRequestPayload, requestId: string, reason: string | null, actor: Actor): Promise<void> {
    const row = await this.locked(tx, p.landingId);
    if (row.requestId !== requestId) return;
    await this.write(tx, row, { askedFor: null, requestId: null, reason, ...(row.liveGeneration === null ? { state: 'rejected' } : {}) }, actor, 'partners.landing.reject');
  }

  /** The withdraw of a request: the generation in work is a draft again. */
  async withdraw(tx: Db, p: LandingRequestPayload, requestId: string, actor: Actor): Promise<void> {
    const row = await this.locked(tx, p.landingId);
    if (row.requestId !== requestId) return;
    await this.write(tx, row, { askedFor: null, requestId: null }, actor, 'partners.landing.withdraw');
  }

  /** An operator makes a live landing public, or private again. */
  async setVisibility(tenantId: string, id: string, visibility: Visibility, actor: Actor): Promise<LandingRow> {
    const value = visibility === 'public';
    return this.db.transaction(async (tx) => {
      const row = await this.locked(tx, (await this.get(tenantId, id, tx)).id);
      if (row.state !== 'live') refuse(409, 'not_live', 'Only a live landing is public.');
      return row.public === value ? row : this.write(tx, row, { public: value }, actor, 'partners.landing.public');
    });
  }

  /** Retires a landing. `inUse` names the live links that show it: while one does, 409 `partners.landing.in_use`. */
  async retire(tenantId: string, id: string, inUse: (tx: Db, landingId: string) => Promise<number>, actor: Actor): Promise<LandingRow> {
    return this.db.transaction(async (tx) => {
      const row = await this.locked(tx, (await this.get(tenantId, id, tx)).id);
      if (row.state === 'retired') return row;
      const n = await inUse(tx, row.id);
      if (n > 0) refuse(409, 'in_use', `${n} links show this landing.`, { links: n });
      return this.write(tx, row, { state: 'retired', public: false }, actor, 'partners.landing.retire');
    });
  }

  private async write(tx: Db, before: LandingRow, set: Partial<LandingRow>, actor: Actor, action: string): Promise<LandingRow> {
    const [after] = await tx
      .update(landings)
      .set({ ...set, updatedAt: this.now() })
      .where(eq(landings.id, before.id))
      .returning();
    const row = after as LandingRow;
    await this.audit(tx, actor, action, row, snapshot(before), snapshot(row));
    if (row.partnerId !== null) await this.deps.stamp?.(row.partnerId);
    return row;
  }

  private async audit(tx: Db, actor: Actor, action: string, row: LandingRow, before: Record<string, unknown> | null, after: Record<string, unknown>): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.landing', entityId: row.id, before, after, tenantId: row.tenantId, meta: { partnerId: row.partnerId } }, { tx });
  }
}
