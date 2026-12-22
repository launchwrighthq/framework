// The account fold hook of `partners`: in the transaction of the merge step, every partner row of
// the closed account moves to the kept one. A person belongs to one partner, so a merge of people
// of two partners is refused. A fact that both accounts hold stays once, the earliest. A goal that
// both accounts earned stays paid once: the second line keeps the closed account and gets a
// reversing line beside it. Each step finds nothing to change on a second run.
import { apiOauthCodes, apiOauthGrants, apiOauthTokens } from '@launchwrighthq/api';
import type { AuditLog } from '@launchwrighthq/audit';
import type { AccountFoldHook, Db, FoldContext } from '@launchwrighthq/db';
import { type Actor, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  appPixels,
  botReaders,
  browserIds,
  deliveries,
  facts,
  landingEvents,
  landingHolds,
  ledger,
  type LedgerRow,
  members,
  partnerApiConfirmations,
  partnerApiKeys,
  partners,
  unearned,
} from '../schema.mts';
import { PARTNER_SCOPES } from './oauth-apps.mts';
import { live, lockAccount } from './partners.mts';

/** The reason of a refused merge: the two accounts belong to different partners. */
export const TWO_PARTNERS = 'partners.two_partners';

export interface PartnersFoldDeps {
  audit: () => AuditLog;
  /** Runs for each partner whose rows moved, so its cached twin answers miss. */
  stamp?: (partnerId: string) => Promise<void>;
}

/** Where an account stands: the live partner that it owns or is a member of. */
interface Place {
  partnerId: string;
  slug: string;
  member: { id: string; permissions: string[] } | null;
}

async function placeOf(db: Db, tenantId: string, userId: string): Promise<Place | null> {
  const [owned] = await db
    .select({ partnerId: partners.id, slug: partners.slug })
    .from(partners)
    .where(and(eq(partners.tenantId, tenantId), eq(partners.ownerId, userId), live))
    .limit(1);
  if (owned !== undefined) return { ...owned, member: null };
  const [joined] = await db
    .select({ partnerId: partners.id, slug: partners.slug, id: members.id, permissions: members.permissions })
    .from(members)
    .innerJoin(partners, and(eq(partners.id, members.partnerId), live))
    .where(and(eq(members.tenantId, tenantId), eq(members.userId, userId), isNull(members.removedAt)))
    .limit(1);
  return joined === undefined ? null : { partnerId: joined.partnerId, slug: joined.slug, member: { id: joined.id, permissions: joined.permissions } };
}

const apart = (a: Place | null, b: Place | null): boolean => a !== null && b !== null && a.partnerId !== b.partnerId;

/** The owner and the member rows. Gives the partner of the closed account, or null. */
async function foldPeople(ctx: FoldContext<Db>, audit: AuditLog): Promise<string | null> {
  const { tx, tenantId, from, into, now } = ctx;
  const closed = await placeOf(tx, tenantId, from);
  const kept = await placeOf(tx, tenantId, into);
  if (apart(closed, kept)) {
    throw new LaunchwrightError('partners.merge.two_partners', `The accounts belong to the partners ${closed?.slug} and ${kept?.slug}. Take one person out of a partner, then resume the merge.`, {
      context: { from, into, partners: [closed?.slug, kept?.slug] },
    });
  }
  const end = (id: string) => tx.update(members).set({ removedAt: now, removedBy: 'system' }).where(and(eq(members.tenantId, tenantId), eq(members.id, id)));
  if (closed !== null && kept !== null) {
    if (closed.member !== null) await end(closed.member.id);
    else if (kept.member !== null) await end(kept.member.id);
    if (closed.member !== null && kept.member !== null) {
      const permissions = [...new Set([...kept.member.permissions, ...closed.member.permissions])];
      await tx.update(members).set({ permissions }).where(and(eq(members.tenantId, tenantId), eq(members.id, kept.member.id)));
    }
  }
  await tx.update(partners).set({ ownerId: into, updatedAt: now }).where(and(eq(partners.tenantId, tenantId), eq(partners.ownerId, from)));
  await tx.update(members).set({ userId: into }).where(and(eq(members.tenantId, tenantId), eq(members.userId, from)));
  if (closed === null) return null;
  const actor: Actor = { userId: 'system', tenantId, via: 'system' };
  const role = closed.member === null ? 'owner' : 'member';
  await audit.record(
    { actor, action: 'partners.account.merge', entity: 'partners.partner', entityId: closed.partnerId, before: { userId: from, role }, after: { userId: into }, tenantId, meta: { mergeId: ctx.mergeId, slug: closed.slug } },
    { tx },
  );
  return closed.partnerId;
}

/** The keys, the open confirmations and the OAuth rows of the partner issuer. */
async function foldAccess({ tx, tenantId, from, into }: FoldContext<Db>): Promise<void> {
  await tx.update(partnerApiKeys).set({ createdBy: into }).where(and(eq(partnerApiKeys.tenantId, tenantId), eq(partnerApiKeys.createdBy, from)));
  await tx.update(partnerApiConfirmations).set({ personId: into }).where(and(eq(partnerApiConfirmations.tenantId, tenantId), eq(partnerApiConfirmations.personId, from)));
  const scopes = sql.join(PARTNER_SCOPES.map((s) => sql`${s}::text`), sql`, `);
  for (const t of [apiOauthGrants, apiOauthCodes, apiOauthTokens]) {
    await tx.update(t).set({ userId: into }).where(and(eq(t.tenantId, tenantId), eq(t.userId, from), sql`${t.scopes} ?| array[${scopes}]`));
  }
}

/** Points the deliveries and the pixel rows of a dropped fact at the kept fact, unless the target has one. */
async function repoint(tx: Db, tenantId: string, dropped: string, kept: string): Promise<void> {
  const target = (d: { postbackId: string | null; integrationId: string }): string => d.postbackId ?? `pixel:${d.integrationId}`;
  const rows = await tx.select().from(deliveries).where(and(eq(deliveries.tenantId, tenantId), inArray(deliveries.factId, [dropped, kept])));
  const taken = new Set(rows.filter((d) => d.factId === kept).map(target));
  const free = rows.filter((d) => d.factId === dropped && !taken.has(target(d))).map((d) => d.id);
  if (free.length > 0) await tx.update(deliveries).set({ factId: kept }).where(and(eq(deliveries.tenantId, tenantId), inArray(deliveries.id, free)));
  const pixels = await tx.select().from(appPixels).where(and(eq(appPixels.tenantId, tenantId), inArray(appPixels.factId, [dropped, kept])));
  const fired = new Set(pixels.filter((p) => p.factId === kept).map((p) => p.integrationId));
  const loose = pixels.filter((p) => p.factId === dropped && !fired.has(p.integrationId)).map((p) => p.id);
  if (loose.length > 0) await tx.update(appPixels).set({ factId: kept }).where(and(eq(appPixels.tenantId, tenantId), inArray(appPixels.id, loose)));
  await tx.delete(appPixels).where(and(eq(appPixels.tenantId, tenantId), eq(appPixels.factId, dropped)));
}

/** The facts: of two rows with one key the earliest stays. A delivery that finds no place closes at its send with `fact gone`. */
async function foldFacts({ tx, tenantId, from, into }: FoldContext<Db>): Promise<void> {
  const other = alias(facts, 'other');
  const pairs = await tx
    .select({ closedId: facts.id, closedAt: facts.createdAt, keptId: other.id, keptAt: other.createdAt })
    .from(facts)
    .innerJoin(other, and(eq(other.partnerId, facts.partnerId), eq(other.kind, facts.kind), eq(other.subject, facts.subject), eq(other.userId, into)))
    .where(and(eq(facts.tenantId, tenantId), eq(facts.userId, from)));
  for (const p of pairs) {
    const closedFirst = p.closedAt < p.keptAt;
    const dropped = closedFirst ? p.keptId : p.closedId;
    await repoint(tx, tenantId, dropped, closedFirst ? p.closedId : p.keptId);
    await tx.delete(facts).where(and(eq(facts.tenantId, tenantId), eq(facts.id, dropped)));
  }
  await tx.update(facts).set({ userId: into }).where(and(eq(facts.tenantId, tenantId), eq(facts.userId, from)));
  await tx.update(appPixels).set({ userId: into }).where(and(eq(appPixels.tenantId, tenantId), eq(appPixels.userId, from)));
}

/** Puts the earlier line of a pair on the kept account. The first update frees the unique key of (partner, goal, user). */
async function swapUsers(ctx: FoldContext<Db>, early: LedgerRow, late: LedgerRow): Promise<void> {
  await ctx.tx.update(ledger).set({ userId: null }).where(and(eq(ledger.tenantId, ctx.tenantId), eq(ledger.id, late.id)));
  await ctx.tx.update(ledger).set({ userId: ctx.into }).where(and(eq(ledger.tenantId, ctx.tenantId), eq(ledger.id, early.id)));
  await ctx.tx.update(ledger).set({ userId: ctx.from }).where(and(eq(ledger.tenantId, ctx.tenantId), eq(ledger.id, late.id)));
}

/** Takes a CPA line back, with the wait of that line, so the pair adds nothing to a balance at any time. */
async function reverse(ctx: FoldContext<Db>, line: LedgerRow): Promise<void> {
  await ctx.tx
    .insert(ledger)
    .values({
      tenantId: ctx.tenantId,
      partnerId: line.partnerId,
      kind: 'cpa_reversal',
      amountMinor: -line.amountMinor,
      currency: line.currency,
      goalNumber: line.goalNumber,
      userId: ctx.from,
      earnedAt: ctx.now,
      availableAt: line.availableAt > ctx.now ? line.availableAt : ctx.now,
      termsId: line.termsId,
    })
    .onConflictDoNothing();
}

/** The money lines, with a reversing line for the second CPA line of one goal, and the payments that wait for a rate. */
async function foldMoney(ctx: FoldContext<Db>): Promise<void> {
  const { tx, tenantId, from, into } = ctx;
  const goals = await tx.select().from(ledger).where(and(eq(ledger.tenantId, tenantId), eq(ledger.kind, 'cpa'), inArray(ledger.userId, [from, into])));
  const staying: string[] = [];
  for (const own of goals.filter((l) => l.userId === from)) {
    const twin = goals.find((l) => l.userId === into && l.partnerId === own.partnerId && l.goalNumber === own.goalNumber);
    if (twin === undefined) continue;
    const second = own.earnedAt < twin.earnedAt ? twin : own;
    if (second === twin) await swapUsers(ctx, own, twin);
    await reverse(ctx, second);
    staying.push(second.id);
  }
  await tx
    .update(ledger)
    .set({ userId: into })
    .where(and(eq(ledger.tenantId, tenantId), eq(ledger.userId, from), ne(ledger.kind, 'cpa_reversal'), staying.length > 0 ? notInArray(ledger.id, staying) : undefined));
  await tx.update(unearned).set({ userId: into }).where(and(eq(unearned.tenantId, tenantId), eq(unearned.userId, from)));
}

/** The bot starts, the browser ids, the landing holds, and the page steps that name the signed-in user. */
async function foldArrivals({ tx, tenantId, from, into }: FoldContext<Db>): Promise<void> {
  await tx.update(botReaders).set({ userId: into }).where(and(eq(botReaders.tenantId, tenantId), eq(botReaders.userId, from)));
  await tx.update(browserIds).set({ userId: into }).where(and(eq(browserIds.tenantId, tenantId), eq(browserIds.userId, from)));
  await tx.update(landingHolds).set({ userId: into }).where(and(eq(landingHolds.tenantId, tenantId), eq(landingHolds.userId, from)));
  const steps = await tx.select().from(landingEvents).where(and(eq(landingEvents.tenantId, tenantId), inArray(landingEvents.visitor, [`u:${from}`, `u:${into}`])));
  const place = (s: { placementId: string; kind: string }): string => `${s.placementId}:${s.kind}`;
  const taken = new Set(steps.filter((s) => s.visitor === `u:${into}`).map(place));
  const again = steps.filter((s) => s.visitor === `u:${from}` && taken.has(place(s))).map((s) => s.id);
  if (again.length > 0) await tx.delete(landingEvents).where(and(eq(landingEvents.tenantId, tenantId), inArray(landingEvents.id, again)));
  await tx.update(landingEvents).set({ visitor: `u:${into}` }).where(and(eq(landingEvents.tenantId, tenantId), eq(landingEvents.visitor, `u:${from}`)));
}

/** The partners whose figures name the account. */
async function partnersNaming(tx: Db, tenantId: string, userId: string): Promise<string[]> {
  const byFact = await tx.selectDistinct({ id: facts.partnerId }).from(facts).where(and(eq(facts.tenantId, tenantId), eq(facts.userId, userId)));
  const byLine = await tx.selectDistinct({ id: ledger.partnerId }).from(ledger).where(and(eq(ledger.tenantId, tenantId), eq(ledger.userId, userId)));
  return [...byFact, ...byLine].map((r) => r.id);
}

/** The hook that the provider registers in `ACCOUNT_FOLD_HOOKS`. Order 40: after payments and referrals. Safe to run twice. */
export function partnersFoldHook(deps: PartnersFoldDeps): AccountFoldHook<Db> {
  return {
    module: 'partners',
    order: 40,
    async refuse(q) {
      return apart(await placeOf(q.db, q.tenantId, q.from), await placeOf(q.db, q.tenantId, q.into)) ? TWO_PARTNERS : null;
    },
    rank: async () => null,
    async fold(ctx) {
      if (ctx.from === ctx.into) return;
      for (const userId of [ctx.from, ctx.into].sort()) await lockAccount(ctx.tx, ctx.tenantId, userId);
      const touched = new Set(await partnersNaming(ctx.tx, ctx.tenantId, ctx.from));
      const own = await foldPeople(ctx, deps.audit());
      if (own !== null) touched.add(own);
      await foldAccess(ctx);
      await foldFacts(ctx);
      await foldMoney(ctx);
      await foldArrivals(ctx);
      for (const partnerId of touched) await deps.stamp?.(partnerId);
    },
  };
}
