// The payout terms of a partner: the model, the share, the CPA rule, the waiting days, the hold, the
// minimum, the goal prices and the wallet. The partner row holds the latest terms; each change also
// writes a version with the time it takes force, and earning reads the version in force at the
// time of the fact. A change never moves a line that the ledger wrote before it.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, uuidv7, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, desc, eq, lte } from 'drizzle-orm';
import { CPA_RULES, type GoalPrices, ledger, type PartnerRow, partners, PAYOUT_MODELS, termsHistory, type TermsRow } from '../schema.mts';
import { partnerError, partnerMissing } from './errors.mts';
import type { RailRegistry } from './rails.mts';

export type PayoutModel = (typeof PAYOUT_MODELS)[number];
export type CpaRule = (typeof CPA_RULES)[number];

/** The shortest wait of a share line, in days. */
export const MIN_PAYOUT_DAYS = 7;
/** The longest wait or hold, in days. */
export const MAX_WAIT_DAYS = 365;

export interface PartnerTerms {
  model: PayoutModel;
  shareBp: number;
  cpaRule: CpaRule;
  payoutDays: number;
  cpaHoldDays: number;
  /** The smallest request in minor units. Null: the default of the module. */
  minRequestMinor: number | null;
  currency: string;
  /** The price in minor units by goal number. A goal without a price earns nothing. */
  goalPrices: GoalPrices;
  rail: string | null;
  address: string | null;
}

/** One stored version of the terms. */
export interface TermsVersion extends PartnerTerms {
  id: string;
  effectiveFrom: Date;
  actorId: string;
  reason: string | null;
}

export type TermsPatch = Partial<PartnerTerms>;

export interface TermsDeps {
  rails: RailRegistry;
  audit: () => AuditLog;
  clock?: Clock;
  /** Runs after a write, so the cached twin answers of the partner miss. */
  stamp?: (partnerId: string) => Promise<void>;
}

export const versionOf = (r: TermsRow): TermsVersion => ({
  id: r.id,
  model: r.payoutModel as PayoutModel,
  shareBp: r.shareBp,
  cpaRule: r.cpaRule as CpaRule,
  payoutDays: r.payoutDays,
  cpaHoldDays: r.cpaHoldDays,
  minRequestMinor: r.minRequestMinor,
  currency: r.currency,
  goalPrices: r.goalPrices,
  rail: r.payoutRail,
  address: r.payoutAddress,
  effectiveFrom: r.effectiveFrom,
  actorId: r.actorId,
  reason: r.reason,
});

/** The terms that a partner row holds, with the goal prices of its latest version. */
export const termsOfRow = (p: PartnerRow, goalPrices: GoalPrices): PartnerTerms => ({
  model: p.payoutModel as PayoutModel,
  shareBp: p.shareBp,
  cpaRule: p.cpaRule as CpaRule,
  payoutDays: p.payoutDays,
  cpaHoldDays: p.cpaHoldDays,
  minRequestMinor: p.minRequestMinor,
  currency: p.currency,
  goalPrices,
  rail: p.payoutRail,
  address: p.payoutAddress,
});

const invalid = (field: string, message: string, value: unknown): Error => partnerError(400, 'partners.terms.invalid', message, { field, value });

function checkInt(field: string, value: number, min: number, max: number): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw invalid(field, `${field} is a whole number from ${min} to ${max}.`, value);
}

/** The goal prices without the unpriced goals, by goal number in order. */
function cleanPrices(prices: GoalPrices): GoalPrices {
  const out: GoalPrices = {};
  for (const key of Object.keys(prices).sort((a, b) => Number(a) - Number(b))) {
    const price = prices[key] ?? 0;
    if (!/^[1-9]\d{0,5}$/.test(key)) throw invalid('goalPrices', `A goal number is a whole number from 1, not ${key}.`, key);
    checkInt(`goalPrices.${key}`, price, 0, Number.MAX_SAFE_INTEGER);
    if (price > 0) out[key] = price;
  }
  return out;
}

/** Checks merged terms and gives them with a trimmed address and clean goal prices. */
export function checkTerms(t: PartnerTerms, rails: RailRegistry): PartnerTerms {
  if (!PAYOUT_MODELS.includes(t.model)) throw invalid('model', `A payout model is one of ${PAYOUT_MODELS.join(', ')}.`, t.model);
  if (!CPA_RULES.includes(t.cpaRule)) throw invalid('cpaRule', `A CPA rule is one of ${CPA_RULES.join(', ')}.`, t.cpaRule);
  checkInt('shareBp', t.shareBp, 0, 10_000);
  checkInt('payoutDays', t.payoutDays, MIN_PAYOUT_DAYS, MAX_WAIT_DAYS);
  checkInt('cpaHoldDays', t.cpaHoldDays, 0, MAX_WAIT_DAYS);
  if (t.minRequestMinor !== null) checkInt('minRequestMinor', t.minRequestMinor, 0, Number.MAX_SAFE_INTEGER);
  if (!/^[A-Z]{3}$/.test(t.currency)) throw invalid('currency', 'A currency is an ISO 4217 code such as USD.', t.currency);
  const address = t.address?.trim() || null;
  if ((t.rail === null) !== (address === null)) throw invalid('rail', 'A wallet has both a rail and an address, or neither.', t.rail);
  if (t.rail !== null && address !== null) {
    const rail = rails.find(t.rail);
    if (rail === undefined) throw invalid('rail', `No payout rail ${t.rail}. Rails: ${rails.list().map((r) => r.name).join(', ')}.`, t.rail);
    if (!rail.validAddress(address)) throw partnerError(400, 'partners.wallet.address', `The address is not a valid address on ${rail.label}.`, { rail: rail.name });
  }
  return { ...t, address, goalPrices: cleanPrices(t.goalPrices) };
}

/** The goal prices in force now: those of the newest version of a partner. */
export async function goalPricesOf(db: Db, partner: Pick<PartnerRow, 'id' | 'tenantId'>): Promise<GoalPrices> {
  const [row] = await db
    .select({ goalPrices: termsHistory.goalPrices })
    .from(termsHistory)
    .where(and(eq(termsHistory.tenantId, partner.tenantId), eq(termsHistory.partnerId, partner.id)))
    .orderBy(desc(termsHistory.effectiveFrom), desc(termsHistory.id))
    .limit(1);
  return row?.goalPrices ?? {};
}

const same = (a: PartnerTerms, b: PartnerTerms): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The terms in the audit row: the wallet address stays out, as it is personal data. */
const auditView = (t: PartnerTerms): Record<string, unknown> => ({ ...t, address: t.address === null ? null : 'set' });

export interface GoalPriceEnd {
  goalNumber: number;
  actor: Actor;
  at: Date;
  reason: string;
}

/**
 * Ends the price of a goal: a copy of the newest version without it, in force from `at`. The rest
 * of the terms stays as stored, so a payout rail that the app dropped refuses nothing here. The
 * caller holds the partner row in `tx`. Nothing for a goal without a price. Writes `partners.terms.set`.
 */
export async function endGoalPrice(tx: Db, audit: AuditLog, p: Pick<PartnerRow, 'id' | 'tenantId'>, end: GoalPriceEnd): Promise<void> {
  const [latest] = await tx.select().from(termsHistory).where(and(eq(termsHistory.tenantId, p.tenantId), eq(termsHistory.partnerId, p.id))).orderBy(desc(termsHistory.effectiveFrom), desc(termsHistory.id)).limit(1);
  const key = String(end.goalNumber);
  if (latest === undefined || latest.goalPrices[key] === undefined) return;
  const goalPrices = Object.fromEntries(Object.entries(latest.goalPrices).filter(([n]) => n !== key));
  await tx.insert(termsHistory).values({ ...latest, id: uuidv7(), createdAt: end.at, goalPrices, effectiveFrom: end.at, actorId: end.actor.userId, reason: end.reason });
  await audit.record(
    { actor: end.actor, action: 'partners.terms.set', entity: 'partners.partner', entityId: p.id, before: { goalPrices: latest.goalPrices }, after: { goalPrices }, tenantId: p.tenantId, meta: { reason: end.reason } },
    { tx },
  );
}

export class TermsService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: TermsDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The newest version of a partner, or null before the first change. */
  async latest(partnerId: string, opts: WriteOptions = {}): Promise<TermsVersion | null> {
    const [row] = await (opts.tx ?? this.db).select().from(termsHistory).where(eq(termsHistory.partnerId, partnerId)).orderBy(desc(termsHistory.effectiveFrom), desc(termsHistory.id)).limit(1);
    return row === undefined ? null : versionOf(row);
  }

  /** The terms of a partner now, read from its row, which the caller may hold from before a change. */
  async current(p: PartnerRow, opts: WriteOptions = {}): Promise<PartnerTerms> {
    const db = opts.tx ?? this.db;
    const [row] = await db.select().from(partners).where(eq(partners.id, p.id));
    return termsOfRow(row ?? p, (await this.latest(p.id, opts))?.goalPrices ?? {});
  }

  /**
   * The version in force at `at`: the newest one that took force at or before it. Null: no
   * version yet, so the partner earned nothing at that time.
   */
  async inForce(db: Db, partnerId: string, at: Date): Promise<TermsVersion | null> {
    const [row] = await db
      .select()
      .from(termsHistory)
      .where(and(eq(termsHistory.partnerId, partnerId), lte(termsHistory.effectiveFrom, at)))
      .orderBy(desc(termsHistory.effectiveFrom), desc(termsHistory.id))
      .limit(1);
    return row === undefined ? null : versionOf(row);
  }

  /** The versions of a partner, newest first. */
  async history(partnerId: string, limit = 50): Promise<TermsVersion[]> {
    const rows = await this.db.select().from(termsHistory).where(eq(termsHistory.partnerId, partnerId)).orderBy(desc(termsHistory.effectiveFrom), desc(termsHistory.id)).limit(limit);
    return rows.map(versionOf);
  }

  /**
   * Sets the fact kinds that the integrations of a live partner may send, goals left out; null
   * allows every kind. The caller checks the names against the fact kinds of the app. A delivery
   * of a kind that the terms no longer allow closes at its next attempt. Writes
   * `partners.terms.fact_kinds`.
   */
  async setFactKinds(p: PartnerRow, kinds: readonly string[] | null, actor: Actor, opts: { reason?: string } = {}): Promise<string[] | null> {
    const next = kinds === null ? null : [...new Set(kinds)];
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
      if (row === undefined || row.status === 'removed') throw partnerMissing(p.slug);
      await tx.update(partners).set({ factKinds: next, updatedAt: this.now() }).where(eq(partners.id, p.id));
      await this.deps.audit().record(
        { actor, action: 'partners.terms.fact_kinds', entity: 'partners.partner', entityId: p.id, before: { factKinds: row.factKinds }, after: { factKinds: next }, tenantId: p.tenantId, meta: { reason: opts.reason ?? null } },
        { tx },
      );
    });
    await this.deps.stamp?.(p.id);
    return next;
  }

  /**
   * Turns the campaigns switch of a live partner on or off. Off: the Campaigns pages, the campaign
   * routes and the spend answer 404 to the partner; the operator still sees them. The stored
   * campaigns stay. Writes `partners.terms.campaigns` when the value changes.
   */
  async setCampaigns(p: PartnerRow, change: { on: boolean; reason?: string }, actor: Actor): Promise<void> {
    const { on, reason } = change;
    const changed = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
      if (row === undefined || row.status === 'removed') throw partnerMissing(p.slug);
      if (row.campaignsEnabled === on) return false;
      await tx.update(partners).set({ campaignsEnabled: on, updatedAt: this.now() }).where(eq(partners.id, p.id));
      await this.deps.audit().record(
        { actor, action: 'partners.terms.campaigns', entity: 'partners.partner', entityId: p.id, before: { campaigns: row.campaignsEnabled }, after: { campaigns: on }, tenantId: p.tenantId, meta: { reason: reason ?? null } },
        { tx },
      );
      return true;
    });
    if (changed) await this.deps.stamp?.(p.id);
  }

  /**
   * Changes the terms of a live partner. The partner row is locked, the time of the version is read
   * after the lock, and the ledger job reads under the same lock: a fact before that time earns under
   * the old version, a fact at or after it under the new one. Terms equal to the current ones write
   * nothing. A currency change after the first ledger line throws 409 `partners.terms.currency`.
   * Writes `partners.terms.set`.
   */
  async set(p: PartnerRow, patch: TermsPatch, actor: Actor, opts: WriteOptions & { reason?: string } = {}): Promise<TermsVersion> {
    const run = async (tx: Db): Promise<TermsVersion> => {
      const [row] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
      if (row === undefined || row.status === 'removed') throw partnerMissing(p.slug);
      const latest = await this.latest(p.id, { tx });
      const before = termsOfRow(row, latest?.goalPrices ?? {});
      const next = checkTerms({ ...before, ...patch }, this.deps.rails);
      if (latest !== null && same(before, next)) return latest;
      if (next.currency !== before.currency) {
        const [line] = await tx.select({ id: ledger.id }).from(ledger).where(eq(ledger.partnerId, p.id)).limit(1);
        if (line !== undefined) throw partnerError(409, 'partners.terms.currency', 'The currency cannot change once the ledger holds a line.', { from: before.currency, to: next.currency });
      }
      const now = this.now();
      await tx
        .update(partners)
        .set({
          payoutModel: next.model,
          shareBp: next.shareBp,
          cpaRule: next.cpaRule,
          payoutDays: next.payoutDays,
          cpaHoldDays: next.cpaHoldDays,
          minRequestMinor: next.minRequestMinor,
          currency: next.currency,
          payoutRail: next.rail,
          payoutAddress: next.address,
          updatedAt: now,
        })
        .where(eq(partners.id, p.id));
      const [made] = await tx
        .insert(termsHistory)
        .values({
          tenantId: p.tenantId,
          partnerId: p.id,
          payoutModel: next.model,
          shareBp: next.shareBp,
          cpaRule: next.cpaRule,
          payoutDays: next.payoutDays,
          cpaHoldDays: next.cpaHoldDays,
          minRequestMinor: next.minRequestMinor,
          currency: next.currency,
          goalPrices: next.goalPrices,
          payoutRail: next.rail,
          payoutAddress: next.address,
          effectiveFrom: now,
          actorId: actor.userId,
          reason: opts.reason ?? null,
        })
        .returning();
      const version = versionOf(made as TermsRow);
      await this.deps.audit().record({ actor, action: 'partners.terms.set', entity: 'partners.partner', entityId: p.id, before: auditView(before), after: auditView(next), tenantId: p.tenantId, meta: { reason: opts.reason ?? null } }, { tx });
      return version;
    };
    const out = await (opts.tx ? run(opts.tx) : this.db.transaction(run));
    await this.deps.stamp?.(p.id);
    return out;
  }
}
