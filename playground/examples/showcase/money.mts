// The money of the showcase: payments of the people in every state, and partners with terms, a
// goal, links, users who came through the links and paid, and payout requests. Payments go through
// the fake payment driver; a settled payment reaches the partners through the outbox. The partners
// join over the last 46 days, so the partner figures have a prior period.
import { randomBytes } from 'node:crypto';
import { USER_CREATED_HOOKS, USERS, VISITORS } from '@launchwrighthq/auth';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Actor, type App, CLOCK } from '@launchwrighthq/kernel';
import { goalKind, PARTNER_BOTS, PARTNER_FACTS, PARTNER_GOALS, PARTNER_PAYOUTS, PARTNER_TERMS, PARTNER_TRACKING_LINKS, PARTNERS, type PartnerRow, partners } from '@launchwrighthq/partners';
import { PAYMENTS } from '@launchwrighthq/payments';
import { OUTBOX } from '@launchwrighthq/queue';
import { REFERRAL_CAPTURE, REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { seedBots } from '../../tests/support/bots-seed.mts';
import { SYSTEM } from '../../tests/support/playground.mts';
import { ago, type ShowcaseClock } from './clock.mts';
import { backdate, emailOf, type Person } from './people.mts';

const TENANT = DEFAULT_TENANT_ID;

export const PLANS = [
  { title: 'Starter', minor: 499 },
  { title: 'Pro', minor: 999 },
  { title: 'Team', minor: 2900 },
  { title: 'Annual', minor: 7900 },
] as const;

/** The end state of a payment, in turn: most pay, the rest show every other state. */
const OUTCOMES = ['succeeded', 'succeeded', 'succeeded', 'pending', 'succeeded', 'failed', 'succeeded', 'refunded', 'expired', 'succeeded', 'partial', 'disputed'] as const;
type Outcome = (typeof OUTCOMES)[number];

async function relay(app: App): Promise<void> {
  const outbox = app.get(OUTBOX);
  while ((await outbox.relay()) > 0);
}

/** One payment of `userId` at the clock time, moved to `outcome`. Gives the payment id. */
export async function pay(app: App, userId: string, plan: (typeof PLANS)[number], outcome: Outcome): Promise<string> {
  const payments = app.get(PAYMENTS);
  const { payment } = await payments.checkout({ subject: { tenantId: TENANT, type: 'user', id: userId }, price: { currency: 'USD', minor: plan.minor }, title: plan.title, features: [{ feature: plan.title.toLowerCase() }] });
  const providerRef = payment.providerRef as string;
  const amount = { currency: 'USD', minor: BigInt(plan.minor) };
  const at = app.get(CLOCK).date();
  if (outcome === 'pending') return payment.id;
  if (outcome === 'failed' || outcome === 'expired') {
    await payments.apply('fake', { providerRef, status: outcome, occurredAt: at, raw: null });
    return payment.id;
  }
  await payments.apply('fake', { providerRef, status: 'succeeded', amount, occurredAt: at, raw: null });
  if (outcome === 'refunded') await payments.refund(SYSTEM, payment.id, undefined, 'Asked by the buyer');
  if (outcome === 'partial') await payments.refund(SYSTEM, payment.id, Math.floor(plan.minor / 2), 'Half of the period');
  if (outcome === 'disputed') await payments.apply('fake', { providerRef, ...(payment.chargeRef ? { chargeRef: payment.chargeRef } : {}), status: 'disputed', dispute: { ref: `dp_${payment.id}`, state: 'open' }, occurredAt: at, raw: null });
  await relay(app);
  return payment.id;
}

/** One to three payments per person after the join day, each on its own day. */
export async function seedPayments(app: App, clock: ShowcaseClock, people: readonly Person[]): Promise<void> {
  let n = 0;
  for (const [i, person] of people.entries()) {
    if (i % 5 === 4) continue;
    const joinedDays = Math.floor((Date.now() - person.joinedAt.getTime()) / 86_400_000);
    for (let k = 0; k <= i % 3 && k <= joinedDays; k += 1) {
      clock.at(ago(Math.max(0, joinedDays - k * 9), (i + k) % 20));
      await pay(app, person.id, PLANS[(i + k) % PLANS.length] as (typeof PLANS)[number], OUTCOMES[n % OUTCOMES.length] as Outcome);
      n += 1;
    }
  }
  clock.reset();
}

const PARTNER_NAMES = [
  'Northwind Media', 'Bluebird Studio', 'Pine Labs', 'Harbor Reviews', 'Summit Daily', 'Maple Podcasts',
  'Orbit Deals', 'Cedar Guides', 'Lumen Weekly', 'Atlas Picks', 'Willow Tech', 'Copper Notes',
] as const;
const OWNERS = ['Rosa Diaz', 'Tom Walsh', 'Nina Patel', 'Paul Meyer', 'Kate Lewis', 'Omar Haddad', 'Lena Novak', 'Ivan Petrov', 'Sara Lind', 'Marco Rossi', 'Yuki Tanaka', 'Ben Adler'] as const;
const LINKS = ['Video description', 'Newsletter', 'Channel post', 'Blog review'] as const;
const READERS = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Casey', 'Riley', 'Morgan', 'Jamie', 'Drew', 'Quinn'] as const;
const READER_LAST = ['Stone', 'Park', 'Hill', 'Lane', 'Fox', 'Wells', 'Moore', 'Dale', 'Frost', 'Grant'] as const;

/** A user who opens `url` and signs up, made as a sign-up makes one. */
async function joinThrough(app: App, url: string, name: string): Promise<string> {
  const visitor = await app.get(VISITORS).touch(TENANT, randomBytes(32).toString('base64url'));
  await app.get(REFERRAL_CAPTURE).capture(TENANT, visitor.id, { kind: 'web', url });
  const now = app.get(CLOCK).date();
  const userId = await app.get(DB).transaction(async (tx) => {
    const user = await app.get(USERS).create(TENANT, { email: emailOf(name), displayName: name }, { tx });
    for (const hook of app.get(USER_CREATED_HOOKS).list()) await hook.created({ tx, tenantId: TENANT, userId: user.id, visitorId: visitor.id, provider: 'email', place: {}, now });
    return user.id;
  });
  await backdate(app, userId, now);
  return userId;
}

/** The terms of a partner: CPA on goal 1, no hold, a USDT TRC-20 wallet. */
async function terms(app: App, partner: PartnerRow): Promise<void> {
  await app.get(PARTNER_TERMS).set(
    partner,
    { model: 'cpa', cpaRule: 'each', cpaHoldDays: 0, goalPrices: { '1': 2_500 }, minRequestMinor: 1_000, currency: 'USD', rail: 'usdt_trc20', address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' },
    SYSTEM,
    { reason: 'showcase' },
  );
}

/**
 * Records goal 1 of a reader at the clock time and confirms the referral claim, as the goal
 * evaluator does at a payment. The evaluator stamps the database time, so the showcase does it
 * first; the evaluator then finds the goal held, and the CPA line carries the day of the payment.
 */
async function goalMet(app: App, partner: PartnerRow, userId: string, linkId: string): Promise<void> {
  await app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: goalKind(1), linkId, payload: { goal: 1 }, at: app.get(CLOCK).date() });
  const claims = app.get(REFERRAL_CLAIMS);
  const claim = await claims.ofInvitee(TENANT, userId);
  if (claim?.state === 'pending') await claims.confirm(TENANT, claim.id);
}

/** The day a partner joins: from 46 days ago to 2 days ago, four days apart. */
const madeDaysAgo = (i: number): number => 46 - i * 4;

/** One partner with its links and the users who came through them, from its join day on. */
async function seedPartner(app: App, clock: ShowcaseClock, i: number, readerNo: { n: number }): Promise<{ partner: PartnerRow; owner: Actor }> {
  const name = PARTNER_NAMES[i] as string;
  const madeAt = ago(madeDaysAgo(i));
  clock.at(madeAt);
  const ownerName = OWNERS[i] as string;
  const ownerId = (await app.get(USERS).create(TENANT, { email: emailOf(ownerName), displayName: ownerName })).id;
  await backdate(app, ownerId, madeAt);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const made = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name }, SYSTEM);
  // The Payments tab of a partner shows behind the switch `paymentsVisible`, which an operator turns
  // on. The service stamps the database time, so the same typed update puts the partner on its join day.
  await app.get(DB).update(partners).set({ paymentsVisible: true, createdAt: madeAt }).where(eq(partners.id, made.id));
  const partner = { ...made, paymentsVisible: true, createdAt: madeAt };
  const owner: Actor = { userId: ownerId, tenantId: TENANT, via: 'session' };
  await terms(app, partner);
  await app.get(PARTNER_GOALS).create(partner, { name: 'First payment', condition: { kind: 'paid' } }, owner);
  for (const [k, linkName] of LINKS.slice(0, 2 + (i % 3)).entries()) {
    const link = await app.get(PARTNER_TRACKING_LINKS).create(partner, { name: linkName }, owner);
    for (let j = 0; j < 1 + ((i + k) % 3); j += 1) {
      clock.at(ago(Math.max(0, madeDaysAgo(i) - 2 - j * 3 - k), j + k));
      const reader = `${READERS[readerNo.n % READERS.length]} ${READER_LAST[Math.floor(readerNo.n / READERS.length) % READER_LAST.length]}`;
      readerNo.n += 1;
      const userId = await joinThrough(app, `https://playground.test/?ref=${link.token}&c=click-${readerNo.n}`, reader);
      if (j % 2 === 0) {
        await goalMet(app, partner, userId, link.id);
        await pay(app, userId, PLANS[(i + j) % PLANS.length] as (typeof PLANS)[number], 'succeeded');
      }
    }
  }
  return { partner, owner };
}

/**
 * The partners: two thirds file a payout request, which waits in the approvals; the first four
 * get custom bots on the fake Bot API, and the first asks to change the face of its live bot; the
 * last one is turned off.
 */
export async function seedPartners(app: App, clock: ShowcaseClock): Promise<PartnerRow[]> {
  const out: PartnerRow[] = [];
  const readerNo = { n: 0 };
  for (let i = 0; i < PARTNER_NAMES.length; i += 1) {
    const { partner, owner } = await seedPartner(app, clock, i, readerNo);
    // The request runs on the real time, after every earning of the partner.
    clock.reset();
    if (i % 3 !== 2) await app.get(PARTNER_PAYOUTS).request(partner, owner);
    const bots = i < 4 ? await seedBots(app, partner, owner) : undefined;
    if (i === 0 && bots !== undefined) await app.get(PARTNER_BOTS).edit(partner, bots.active.id, { face: { name: 'Night Shift Live', welcomeText: 'The late show starts at ten.', welcomeButton: 'Listen', art: null } }, owner);
    if (i === PARTNER_NAMES.length - 1) await app.get(PARTNERS).setActive(TENANT, partner.id, { active: false }, SYSTEM);
    out.push(partner);
  }
  clock.reset();
  return out;
}
