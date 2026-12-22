// The payments of the users of a partner, from the `user.paid` facts: the tiles of a window and one
// page of rows with the label of the product, the driver, the amount and the days after the claim.
// The refunded tile reads the `user.refunded` facts, so it counts a refund under any payout model.
import { users } from '@launchwrighthq/auth/schema';
import { asTenant, type Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { claims } from '@launchwrighthq/referrals/schema';
import { count, desc, eq, sql } from 'drizzle-orm';
import { type FactRow, facts, links, type PartnerRow } from '../schema.mts';
import { factWhere } from './facts.mts';
import type { Window } from './facts-range.mts';
import type { PaymentLabel, PaymentRef } from './registries.mts';

export interface PaymentQuery {
  window: Window;
  linkId?: string;
  page: number;
  pageSize: number;
}

export interface PaymentTiles {
  payments: number;
  payingUsers: number;
  renewals: number;
  /** The payments in the currency of the partner, in minor units. */
  amountMinor: number;
  /** Of `amountMinor`, the payments that a full refund or a lost dispute took back: those with a `user.refunded` fact. */
  refundedMinor: number;
  currency: string;
}

export interface PartnerPaymentRow {
  paymentId: string;
  paidAt: Date;
  userId: string;
  name: string | null;
  linkId: string | null;
  linkCode: number | null;
  /** The label of the product, else payment, subscription or renewal. */
  label: string;
  driver: string | null;
  amountMinor: number;
  currency: string;
  /** Whole days from the claim of the user to the payment. */
  daysAfterJoin: number | null;
}

const DAY_MS = 86_400_000;

export function paymentRefOf(f: FactRow): PaymentRef {
  const p = f.payload;
  return {
    paymentId: f.subject,
    orderId: typeof p.orderId === 'string' ? p.orderId : null,
    mode: typeof p.mode === 'string' ? p.mode : null,
    amountMinor: Number(p.amountMinor ?? 0),
    currency: String(p.currency ?? ''),
  };
}

const defaultLabel = (f: FactRow): string => (f.payload.renewal === true ? 'Renewal' : f.payload.mode === 'subscription' ? 'Subscription' : 'Payment');

export class PartnerPaymentService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: { labels: NamedRegistry<PaymentLabel> },
  ) {}

  async tiles(partner: PartnerRow, q: Omit<PaymentQuery, 'page' | 'pageSize'>): Promise<PaymentTiles> {
    const where = factWhere(partner.id, { window: q.window, kinds: ['user.paid'], ...(q.linkId !== undefined ? { linkId: q.linkId } : {}) });
    // The inner names bind to the inner `facts`: the refund facts of the partner.
    const refunds = sql`(select ${facts.subject} from ${facts} where ${facts.partnerId} = ${partner.id} and ${facts.kind} = 'user.refunded')`;
    const [row] = await this.db
      .select({
        payments: count(),
        payingUsers: sql<number>`count(distinct ${facts.userId})::int`,
        renewals: sql<number>`(count(*) filter (where (${facts.payload}->>'renewal')::boolean))::int`,
        amount: sql<string>`coalesce(sum((${facts.payload}->>'amountMinor')::bigint) filter (where ${facts.payload}->>'currency' = ${partner.currency}), 0)`,
        refunded: sql<string>`coalesce(sum((${facts.payload}->>'amountMinor')::bigint) filter (where ${facts.payload}->>'currency' = ${partner.currency} and ${facts.subject} in ${refunds}), 0)`,
      })
      .from(facts)
      .where(where);
    return { payments: row?.payments ?? 0, payingUsers: row?.payingUsers ?? 0, renewals: row?.renewals ?? 0, amountMinor: Number(row?.amount ?? 0), refundedMinor: Number(row?.refunded ?? 0), currency: partner.currency };
  }

  /** One page of payments, the newest first, and the count of all that match. */
  async list(partner: PartnerRow, q: PaymentQuery): Promise<{ rows: PartnerPaymentRow[]; total: number }> {
    const where = factWhere(partner.id, { window: q.window, kinds: ['user.paid'], ...(q.linkId !== undefined ? { linkId: q.linkId } : {}) });
    const [rows, [total]] = await Promise.all([
      this.db
        .select({ fact: facts, name: users.displayName, code: links.code, claimedAt: claims.claimedAt })
        .from(facts)
        .leftJoin(users, eq(users.id, facts.userId))
        .leftJoin(links, eq(links.id, facts.linkId))
        .leftJoin(claims, eq(claims.inviteeId, facts.userId))
        .where(where)
        .orderBy(desc(facts.createdAt), desc(facts.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(facts).where(where),
    ]);
    const labels = await this.labels(partner.tenantId, rows.map((r) => paymentRefOf(r.fact)));
    return {
      rows: rows.map(({ fact, name, code, claimedAt }) => ({
        paymentId: fact.subject,
        paidAt: fact.createdAt,
        userId: fact.userId as string,
        name: name === null || name === '' ? null : name,
        linkId: fact.linkId,
        linkCode: code,
        label: labels.get(fact.subject) ?? defaultLabel(fact),
        driver: typeof fact.payload.driver === 'string' ? fact.payload.driver : null,
        amountMinor: Number(fact.payload.amountMinor ?? 0),
        currency: String(fact.payload.currency ?? ''),
        daysAfterJoin: claimedAt === null ? null : Math.floor((fact.createdAt.getTime() - claimedAt.getTime()) / DAY_MS),
      })),
      total: total?.n ?? 0,
    };
  }

  /** The label of each payment: the first label entry that names it. */
  private async labels(tenantId: string, payments: PaymentRef[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const entry of this.deps.labels.list()) {
      const left = payments.filter((p) => !out.has(p.paymentId));
      if (left.length === 0) break;
      for (const [id, label] of await asTenant(tenantId, () => entry.labels({ db: this.db, tenantId }, left))) if (!out.has(id)) out.set(id, label);
    }
    return out;
  }
}
