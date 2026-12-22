// The integrations of a partner: where its facts leave. A `postbacks` integration signs its
// postbacks with its own secret; a pixel type holds the vendor ids, the event map and a token; a
// `test` integration records each delivery and sends nothing. Every write holds the lock of the
// partner and writes one audit row in its transaction. No answer, log line or audit row holds a
// credential; a new signing secret is given once, by the create or the rotate that made it.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { type GoalRow, integrationGoals, integrationLinks, type IntegrationRow, integrations, type IntegrationType, type PartnerRow, postbacks } from '../schema.mts';
import { closeOpenDeliveries } from './deliveries-state.mts';
import { goalNumberOf } from './facts-kinds.mts';
import type { GoalGuard } from './goals.mts';
import type { CredentialBox } from './integrations-tokens.mts';
import { goalsOfIntegrations, type IntegrationView, integrationViews, liveIntegrations } from './integrations-read.mts';
import {
  checkCredential,
  checkGoals,
  checkLinks,
  checkName,
  checkType,
  claimAdsCustomer,
  credentialAad,
  dropListedGoal,
  INTEGRATIONS_MAX,
  kindAllowed,
  mapScope,
  newSigningSecret,
  pixelSettings,
  refuseIntegration,
} from './integrations-rules.mts';
import { lockPartner } from './links-rules.mts';
import { guardGoals, guardMapInput, guardPixel, type IntegrationWriter, refusePayments, sendsWithheld } from './payment-writes.mts';
import { isPixelType, type PixelType, type PixelTypeDef } from './pixels.mts';
import type { FactKind } from './registries.mts';
import type { TagService } from './tags.mts';

export interface IntegrationInput {
  type: string;
  name: string;
  allLinks: boolean;
  linkIds?: string[] | undefined;
  goals?: number[] | undefined;
  tags?: string[] | undefined;
  /** The vendor ids and the `events` rows of a pixel type. */
  settings?: Record<string, unknown> | undefined;
  /** The token of a pixel type. */
  credential?: string | null | undefined;
}

export interface IntegrationPatch {
  name?: string | undefined;
  allLinks?: boolean | undefined;
  linkIds?: string[] | undefined;
  goals?: number[] | undefined;
  tags?: string[] | undefined;
  active?: boolean | undefined;
  settings?: Record<string, unknown> | undefined;
  /** A new token, or null to clear an optional one. */
  credential?: string | null | undefined;
}

export interface IntegrationDeps {
  kinds: NamedRegistry<FactKind>;
  pixels: () => Record<PixelType, PixelTypeDef>;
  box: () => CredentialBox;
  tags: TagService;
  audit: () => AuditLog;
  clock?: Clock;
}

const snapshot = (r: IntegrationRow, linkIds: readonly string[], goalNumbers: readonly number[]): Record<string, unknown> => ({
  type: r.type,
  name: r.name,
  allLinks: r.allLinks,
  linkIds,
  goals: goalNumbers,
  active: r.active,
  settings: r.settings,
  credentialSet: r.credential !== null,
});

export class IntegrationService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: IntegrationDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The kinds that the partner may send, goals left out: each kind of the app that the terms allow. */
  allowedKinds(partner: PartnerRow): string[] {
    return this.deps.kinds
      .list()
      .map((k) => k.name)
      .filter((k) => goalNumberOf(k) === null && kindAllowed(partner, k));
  }

  /** The most live integrations of the partner. */
  cap(partner: PartnerRow): number {
    return partner.maxIntegrations ?? INTEGRATIONS_MAX;
  }

  async list(partner: PartnerRow): Promise<IntegrationView[]> {
    return integrationViews(this.db, await liveIntegrations(this.db, partner.id), this.deps.tags, this.allowedKinds(partner));
  }

  async get(partner: PartnerRow, id: string, db: Db = this.db): Promise<IntegrationView> {
    const [view] = await integrationViews(db, [await this.row(db, partner.id, id)], this.deps.tags, this.allowedKinds(partner));
    if (view === undefined) return refuseIntegration(404, 'unknown', `No integration ${id}.`, { id });
    return view;
  }

  /** The live row of an id of the partner, locked when asked, or 404. */
  async row(db: Db, partnerId: string, id: string, opts: { lock?: boolean } = {}): Promise<IntegrationRow> {
    const q = db
      .select()
      .from(integrations)
      .where(and(eq(integrations.partnerId, partnerId), eq(integrations.id, id), isNull(integrations.removedAt)));
    const [row] = await (opts.lock === true ? q.for('update') : q);
    return row ?? refuseIntegration(404, 'unknown', `No integration ${id}.`, { id });
  }

  /** The opened credential of an integration, or null. Only the senders call it: never put it in an answer. */
  credentialOf(row: Pick<IntegrationRow, 'id' | 'credential'>): string | null {
    return row.credential === null ? null : this.deps.box().open(row.credential, credentialAad(row.id));
  }

  private pixel(type: IntegrationType): PixelTypeDef | null {
    return isPixelType(type) ? this.deps.pixels()[type] : null;
  }

  /** Adds an integration. A `postbacks` one gives its signing secret here and never again. */
  async create(partner: PartnerRow, input: IntegrationInput, actor: Actor, writer?: IntegrationWriter, opts: WriteOptions = {}): Promise<{ integration: IntegrationView; secret: string | null }> {
    const type = checkType(input.type);
    const name = checkName(input.name);
    const def = this.pixel(type);
    checkCredential(def, input.credential, { held: false });
    if (def !== null) guardMapInput(null, input.settings, writer);
    const id = randomUUID();
    const secret = type === 'postbacks' ? newSigningSecret() : null;
    const plain = secret ?? input.credential ?? null;
    const integration = await (opts.tx ?? this.db).transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const [held] = await tx.select({ n: count() }).from(integrations).where(and(eq(integrations.partnerId, partner.id), isNull(integrations.removedAt)));
      if ((held?.n ?? 0) >= this.cap(partner)) refuseIntegration(409, 'cap', `A partner has ${this.cap(partner)} integrations at most.`, { max: this.cap(partner) });
      const linkIds = input.allLinks ? [] : await checkLinks(tx, partner.id, input.linkIds ?? []);
      const goalIds = await checkGoals(tx, partner.id, input.goals ?? []);
      const numbers = [...goalIds.keys()].sort((a, b) => a - b);
      guardGoals([], numbers, writer);
      const settings = def === null ? {} : pixelSettings(def, input.settings, null, mapScope(this.deps.kinds, partner, numbers, writer));
      await claimAdsCustomer(tx, partner.id, settings);
      const credential = plain === null ? null : this.deps.box().seal(plain, credentialAad(id));
      const [row] = await tx.insert(integrations).values({ id, tenantId: partner.tenantId, partnerId: partner.id, type, name, allLinks: input.allLinks, settings, credential, createdBy: actor.userId }).returning();
      if (row === undefined) return refuseIntegration(500, 'insert', 'The integration insert gave no row.');
      await this.replaceLinks(tx, row, input.allLinks, linkIds);
      await this.replaceGoals(tx, row, [...goalIds.values()]);
      if (input.tags !== undefined) await this.deps.tags.setRow(partner, 'integrations', id, input.tags, actor, { tx });
      await this.audit(tx, actor, 'partners.integration.create', row, null, snapshot(row, linkIds, numbers));
      return this.get(partner, id, tx);
    });
    return { integration, secret };
  }

  /**
   * Changes an integration. A field left out keeps its value. A goal that a live postback lists
   * stays chosen (409 `partners.integration.goal_in_use`); a goal change remaps the event map.
   * Turning it off keeps its open deliveries, which wait.
   */
  async update(partner: PartnerRow, id: string, patch: IntegrationPatch, actor: Actor, writer?: IntegrationWriter): Promise<IntegrationView> {
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const row = await this.row(tx, partner.id, id, { lock: true });
      const def = this.pixel(row.type as IntegrationType);
      checkCredential(def, patch.credential, { held: row.credential !== null });
      const [beforeLinks, beforeGoals] = await Promise.all([this.linkIds(tx, row.id), goalsOfIntegrations(tx, [row.id])]);
      const before = snapshot(row, beforeLinks, beforeGoals.get(row.id) ?? []);
      const allLinks = patch.allLinks ?? row.allLinks;
      const linkIds = allLinks ? [] : patch.linkIds !== undefined ? await checkLinks(tx, partner.id, patch.linkIds) : beforeLinks;
      const goalIds = patch.goals === undefined ? null : await checkGoals(tx, partner.id, patch.goals);
      const numbers = goalIds === null ? (beforeGoals.get(row.id) ?? []) : [...goalIds.keys()].sort((a, b) => a - b);
      guardGoals(beforeGoals.get(row.id) ?? [], numbers, writer);
      if (goalIds !== null) await this.keepListedGoals(tx, row.id, numbers);
      if (def !== null) guardMapInput(row.settings, patch.settings, writer);
      const remap = def !== null && (patch.settings !== undefined || goalIds !== null);
      const settings = remap ? pixelSettings(def, patch.settings, row.settings, mapScope(this.deps.kinds, partner, numbers, writer)) : row.settings;
      if (settings.customerId !== row.settings.customerId) await claimAdsCustomer(tx, partner.id, settings);
      const active = patch.active ?? row.active;
      if (def !== null) guardPixel(row, { settings, active }, { credential: patch.credential !== undefined }, writer);
      else if (active && !row.active && writer !== undefined) await this.refusePaymentPostbacks(tx, row, writer);
      const credential = patch.credential === undefined ? row.credential : patch.credential === null ? null : this.deps.box().seal(patch.credential, credentialAad(row.id));
      const name = patch.name === undefined ? row.name : checkName(patch.name);
      const [after] = await tx
        .update(integrations)
        .set({ name, allLinks, active, settings, credential, updatedAt: this.now() })
        .where(eq(integrations.id, row.id))
        .returning();
      if (after === undefined) return refuseIntegration(404, 'unknown', `No integration ${id}.`, { id });
      if (patch.allLinks !== undefined || patch.linkIds !== undefined) await this.replaceLinks(tx, after, allLinks, linkIds);
      if (goalIds !== null) await this.replaceGoals(tx, after, [...goalIds.values()]);
      if (patch.tags !== undefined) await this.deps.tags.setRow(partner, 'integrations', row.id, patch.tags, actor, { tx });
      await this.audit(tx, actor, 'partners.integration.update', after, before, { ...snapshot(after, linkIds, numbers), credentialChanged: patch.credential !== undefined });
      return this.get(partner, id, tx);
    });
  }

  /** A new signing secret of a `postbacks` integration, given once. The old one stops signing at once. */
  async rotate(partner: PartnerRow, id: string, actor: Actor): Promise<{ secret: string }> {
    return this.db.transaction(async (tx) => {
      const row = await this.row(tx, partner.id, id, { lock: true });
      if (row.type !== 'postbacks') refuseIntegration(400, 'type', 'Only a postbacks integration has a signing secret.', { type: row.type });
      const secret = newSigningSecret();
      await tx.update(integrations).set({ credential: this.deps.box().seal(secret, credentialAad(row.id)), updatedAt: this.now() }).where(eq(integrations.id, row.id));
      await this.audit(tx, actor, 'partners.integration.rotate', row, null, null);
      return { secret };
    });
  }

  /** Removes an integration: the row stays for the delivery log, and its open deliveries close. */
  async remove(partner: PartnerRow, id: string, actor: Actor): Promise<{ removed: true }> {
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const row = await this.row(tx, partner.id, id, { lock: true });
      const at = this.now();
      await tx.update(integrations).set({ removedAt: at, active: false, updatedAt: at }).where(eq(integrations.id, row.id));
      await tx.update(postbacks).set({ removedAt: at, active: false, updatedAt: at }).where(and(eq(postbacks.integrationId, row.id), isNull(postbacks.removedAt)));
      await closeOpenDeliveries(tx, { integrationId: row.id }, 'integration removed', at);
      await this.deps.tags.clearRow(tx, 'integrations', row.id);
      await this.audit(tx, actor, 'partners.integration.remove', row, { name: row.name, type: row.type }, null);
      return { removed: true as const };
    });
  }

  /** The guard of goal removal: the live integrations whose only goal it is. A goal that may go leaves the lists of the postbacks in the same transaction. */
  goalGuard(): GoalGuard {
    return {
      name: 'partners.integrations',
      blockers: async (tx, goal: GoalRow) => {
        const holders = await tx
          .select({ id: integrations.id, name: integrations.name })
          .from(integrationGoals)
          .innerJoin(integrations, eq(integrations.id, integrationGoals.integrationId))
          .where(and(eq(integrationGoals.goalId, goal.id), isNull(integrations.removedAt)));
        const sets = await goalsOfIntegrations(tx, holders.map((h) => h.id));
        const blocked = holders.filter((h) => (sets.get(h.id) ?? []).length === 1);
        if (blocked.length === 0) await dropListedGoal(tx, goal, this.now());
        return blocked.map((h) => `integration ${h.name}`);
      },
    };
  }

  /** Refuses a goal set that leaves out a goal that a live postback of the integration lists. */
  private async keepListedGoals(tx: Db, integrationId: string, numbers: readonly number[]): Promise<void> {
    const rows = await tx.select({ events: postbacks.events }).from(postbacks).where(and(eq(postbacks.integrationId, integrationId), isNull(postbacks.removedAt)));
    const listed = rows.flatMap((r) => r.events.map(goalNumberOf)).filter((n): n is number => n !== null);
    const dropped = listed.find((n) => !numbers.includes(n));
    if (dropped !== undefined) refuseIntegration(409, 'goal_in_use', `A postback sends goal ${dropped}. Remove it from the postback first.`, { number: dropped });
  }

  /** Refuses to turn on an integration while a live postback of it sends kinds that the writer may not send. */
  private async refusePaymentPostbacks(tx: Db, row: IntegrationRow, writer: IntegrationWriter): Promise<void> {
    const rows = await tx.select().from(postbacks).where(and(eq(postbacks.tenantId, row.tenantId), eq(postbacks.integrationId, row.id), isNull(postbacks.removedAt)));
    if (rows.some((r) => r.active && sendsWithheld(r, writer))) refusePayments('integration');
  }

  private async linkIds(db: Db, integrationId: string): Promise<string[]> {
    const rows = await db.select({ linkId: integrationLinks.linkId }).from(integrationLinks).where(eq(integrationLinks.integrationId, integrationId));
    return rows.map((r) => r.linkId);
  }

  private async replaceLinks(tx: Db, row: IntegrationRow, allLinks: boolean, linkIds: readonly string[]): Promise<void> {
    await tx.delete(integrationLinks).where(eq(integrationLinks.integrationId, row.id));
    if (!allLinks && linkIds.length > 0) await tx.insert(integrationLinks).values(linkIds.map((linkId) => ({ tenantId: row.tenantId, integrationId: row.id, linkId })));
  }

  private async replaceGoals(tx: Db, row: IntegrationRow, goalIds: readonly string[]): Promise<void> {
    await tx.delete(integrationGoals).where(eq(integrationGoals.integrationId, row.id));
    if (goalIds.length > 0) await tx.insert(integrationGoals).values(goalIds.map((goalId) => ({ tenantId: row.tenantId, integrationId: row.id, goalId })));
  }

  private async audit(tx: Db, actor: Actor, action: string, row: IntegrationRow, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.integration', entityId: row.id, before, after, tenantId: row.tenantId }, { tx });
  }
}

/** The live integration rows of ids, for a reader that has the ids of many partners. */
export function integrationRows(db: Db, ids: readonly string[]): Promise<IntegrationRow[]> {
  return ids.length === 0 ? Promise.resolve([]) : db.select().from(integrations).where(inArray(integrations.id, [...ids]));
}
