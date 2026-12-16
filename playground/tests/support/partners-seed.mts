// The partner program seed of the playground tests: a partner with CPA terms and a wallet, one goal,
// three direct links, users who arrive through the links and sign up, and the payments of some of
// them. Each step goes through the services and the outbox, as a visit, a sign-up and a payment
// do. A paid user meets the goal, and the goal earns a CPA line with no hold, so the balance is
// available at once. With `payout`, the owner also files one payout request. With `refund`, the
// first payment is refunded in full.
import { randomBytes, randomUUID } from 'node:crypto';
import { USER_CREATED_HOOKS, USERS, VISITORS } from '@launchwrighthq/auth';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Actor, type App, CLOCK } from '@launchwrighthq/kernel';
import { PARTNER_GOALS, PARTNER_PAYOUTS, PARTNER_TERMS, PARTNER_TRACKING_LINKS, PARTNERS, type LinkRow, type PartnerRow, partners, type PayoutRow } from '@launchwrighthq/partners';
import { OUTBOX } from '@launchwrighthq/queue';
import { REFERRAL_CAPTURE } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { type PostbackSink, type SeededIntegrations, seedIntegrations, sendDue, tagLink } from './integrations-seed.mts';
import { SYSTEM } from './playground.mts';

const TENANT = DEFAULT_TENANT_ID;
/** A valid USDT TRC-20 address, the wallet of the seeded partner. */
export const SEED_WALLET = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
/** The price of goal 1 in cents. */
export const GOAL_PRICE_MINOR = 2_500;
/** The links of the seed and how many users sign up and pay through each. */
const LINKS = [
  { name: 'Video description', joins: 4, pays: 3 },
  { name: 'Newsletter', joins: 3, pays: 1 },
  { name: 'Channel post', joins: 1, pays: 0 },
] as const;
/** The amount of each seeded payment in cents. */
export const PAYMENT_MINOR = 999;

export interface SeededPartner {
  partner: PartnerRow;
  ownerId: string;
  links: LinkRow[];
  users: string[];
  payers: string[];
  payout: PayoutRow | null;
  integrations: SeededIntegrations | null;
}

/** A new visitor that arrives on the web through `url`: the capture of `referrals` holds its referral. */
export async function arrive(app: App, url: string): Promise<string> {
  const visitor = await app.get(VISITORS).touch(TENANT, randomBytes(32).toString('base64url'));
  await app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url });
  return visitor.id;
}

/** A new user of `visitorId`, made as a sign-up makes one: the user-created hooks run in its transaction. */
export async function join(app: App, visitorId: string, displayName: string): Promise<string> {
  const now = app.get(CLOCK).date();
  return app.get(DB).transaction(async (tx) => {
    const user = await app.get(USERS).create(TENANT, { displayName }, { tx });
    for (const hook of app.get(USER_CREATED_HOOKS).list()) await hook.created({ tx, tenantId: TENANT, userId: user.id, visitorId, provider: 'email', place: {}, now });
    return user.id;
  });
}

/** Writes `payments.settled` of one payment of `userId` to the outbox and relays it. */
export async function settle(app: App, userId: string, minor: number = PAYMENT_MINOR): Promise<string> {
  const paymentId = randomUUID();
  const payload = {
    paymentId,
    orderId: randomUUID(),
    driver: 'fake',
    amount: { currency: 'USD', minor: String(minor) },
    subject: { type: 'user', id: userId },
    mode: 'payment',
    duplicate: false,
    renewal: false,
    trial: false,
  };
  const outbox = app.get(OUTBOX);
  await outbox.write(app.get(DB), { name: 'payments.settled', payload, tenantId: TENANT });
  while ((await outbox.relay()) > 0);
  return paymentId;
}

/** Writes `payments.refunded` of the whole of payment `paymentId` of `userId` to the outbox and relays it. */
export async function refund(app: App, paymentId: string, userId: string, minor: number = PAYMENT_MINOR): Promise<void> {
  const amount = { currency: 'USD', minor: String(minor) };
  const payload = { orderId: randomUUID(), paymentId, driver: 'fake', refundRef: `re_${paymentId}`, amount, refundedTotal: amount, full: true, subject: { type: 'user', id: userId } };
  const outbox = app.get(OUTBOX);
  await outbox.write(app.get(DB), { name: 'payments.refunded', payload, tenantId: TENANT });
  while ((await outbox.relay()) > 0);
}

/** The payout terms of the seed: CPA on goal 1, no hold, a USDT TRC-20 wallet. */
export async function seedTerms(app: App, partner: PartnerRow, actor: Actor = SYSTEM): Promise<void> {
  await app.get(PARTNER_TERMS).set(
    partner,
    { model: 'cpa', cpaRule: 'each', cpaHoldDays: 0, goalPrices: { '1': GOAL_PRICE_MINOR }, minRequestMinor: 1_000, currency: 'USD', rail: 'usdt_trc20', address: SEED_WALLET },
    actor,
    { reason: 'seed' },
  );
}

export interface ProgramOptions {
  ownerId?: string;
  slug?: string;
  payout?: boolean;
  /** Refund the first payment of the seed in full. */
  refund?: boolean;
  /**
   * Set: the partner gets the integrations seed before the traffic, so each fact fans out, and
   * the due deliveries run once after it. The first postback answers 500 and stays retrying.
   */
  sink?: PostbackSink;
}

/** Seeds one partner program. `owner` names the owner; a new user owns it by default. */
export async function seedPartnerProgram(app: App, opts: ProgramOptions = {}): Promise<SeededPartner> {
  const ownerId = opts.ownerId ?? (await app.get(USERS).create(TENANT, { displayName: 'Mila Reyes' })).id;
  const slug = opts.slug ?? `p-${ownerId.slice(-12)}`;
  const made = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name: `Partner ${slug}` }, SYSTEM);
  // The Payments page shows behind the switch `paymentsVisible`, which an operator turns on.
  await app.get(DB).update(partners).set({ paymentsVisible: true }).where(eq(partners.id, made.id));
  const partner = { ...made, paymentsVisible: true };
  const owner: Actor = { userId: ownerId, tenantId: TENANT, via: 'session' };
  await seedTerms(app, partner);
  await app.get(PARTNER_GOALS).create(partner, { name: 'First payment', condition: { kind: 'paid' } }, owner);
  const out: SeededPartner = { partner, ownerId, links: [], users: [], payers: [], payout: null, integrations: null };
  if (opts.sink !== undefined) out.integrations = await seedIntegrations(app, partner, owner);
  let n = 0;
  for (const spec of LINKS) {
    const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: spec.name }, owner);
    out.links.push(link);
    for (let i = 0; i < spec.joins; i += 1) {
      n += 1;
      const userId = await join(app, await arrive(app, `https://playground.test/?ref=${link.token}&c=click-${n}`), `Reader ${n}`);
      out.users.push(userId);
      if (i < spec.pays) {
        const paymentId = await settle(app, userId);
        if (opts.refund === true && out.payers.length === 0) await refund(app, paymentId, userId);
        out.payers.push(userId);
      }
    }
    // A visitor who opens the link and does not sign up.
    await arrive(app, `https://playground.test/?ref=${link.token}`);
  }
  const first = out.links[0];
  if (opts.sink !== undefined && first !== undefined) {
    await tagLink(app, partner, first, owner);
    opts.sink.fail(1);
    await sendDue(app, partner.id);
  }
  if (opts.payout === true) out.payout = await app.get(PARTNER_PAYOUTS).request(partner, owner);
  return out;
}
