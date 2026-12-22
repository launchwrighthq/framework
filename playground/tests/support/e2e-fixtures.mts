// The data of the console e2e tests on the app server of a worker: the audience seed, classified
// and in the snapshots, and `GET /__e2e/operator`, which signs in a new operator who holds every
// leaf, with a two-word name and a named role for the sidebar footer. `GET /__e2e/partner` makes a
// partner, seeded with `seed=program`, `integrations`, `campaigns`, `bots`, `realtime` or `refund`, and answers a one-time sign-in
// link of its partner console. With `seed=offer`, the partner holds one link that gives the welcome
// credits; with `seed=landings`, the landings seed of `landings-seed.mts`. `GET /__e2e/join` makes a user of the visitor of the request, as a sign-up does, and signs it in.
// `GET /__e2e/userbots` puts the Telegram accounts of the showcase in the place of those that exist.
import { ACQUISITIONS, AUDIENCE } from '@launchwrighthq/audience';
import { SESSIONS, USERS, VISITORS } from '@launchwrighthq/auth';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNER_TRACKING_LINKS, PARTNERS, type PartnerRow } from '@launchwrighthq/partners';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { accounts } from '@launchwrighthq/userbots/schema';
import { ne } from 'drizzle-orm';
import { ago, showcaseClock } from '../../examples/showcase/clock.mts';
import { seedUserbots } from '../../examples/showcase/userbots.mts';
import seedAudience from '../../packages/db/seeds/audience.mts';
import { JOIN_PATH, OFFER_CREDITS, OPERATOR_NAME, OPERATOR_PATH, OPERATOR_ROLE, PARTNER_PATH, type PartnerLinkFor, USERBOTS_PATH } from './e2e-console.mts';
import { seedBots } from './bots-seed.mts';
import { seedCampaigns } from './campaigns-seed.mts';
import { postbackSink } from './integrations-seed.mts';
import { seedLandings } from './landings-seed.mts';
import { join, seedPartnerProgram } from './partners-seed.mts';
import { seedPresence } from './realtime-seed.mts';
import { SYSTEM } from './playground.mts';

/** The postback receiver of the app server: each postback lands here, never on the network. */
export const E2E_POSTBACKS = postbackSink();

/**
 * Seeds the audience users and classifies them, then writes the snapshots that the Devices,
 * Notifications and Languages cards read. It runs before the first operator exists, so the
 * snapshots hold the seeded users only.
 */
export async function seedConsoleData(app: App): Promise<void> {
  await seedAudience({ db: app.get(DB), out: () => undefined });
  await app.get(ACQUISITIONS).backfill();
  await app.get(AUDIENCE).refreshSnapshots();
}

/** A session of `userId` and its cookie, in the answer `body`. */
async function sessionAnswer(app: App, userId: string, body: Record<string, unknown>): Promise<Response> {
  const { token } = await app.get(SESSIONS).create({ tenantId: DEFAULT_TENANT_ID, userId, method: 'fake', place: {} });
  return Response.json({ ...body, token }, { headers: { 'set-cookie': `__Host-lw_session=${token}; Path=/; Secure; HttpOnly; SameSite=Lax` } });
}

/** A new operator with every leaf, and the session cookie of the operator. */
export async function operatorSignIn(app: App, name: string): Promise<Response> {
  const user = await app.get(USERS).create(DEFAULT_TENANT_ID, { displayName: name });
  const rbac = app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: `e2e-${user.id.slice(-8)}`, label: OPERATOR_ROLE, tenantId: DEFAULT_TENANT_ID });
  await rbac.grant(SYSTEM, role.id, app.get(PERMISSIONS).all());
  await rbac.assign(SYSTEM, user.id, role.id);
  return sessionAnswer(app, user.id, { userId: user.id });
}

/** A new user of the visitor cookie of `req`, made as a sign-up makes one, with its session cookie. */
export async function joinVisitor(app: App, req: Request): Promise<Response> {
  const visitors = app.get(VISITORS);
  const cookie = visitors.cookieOf(req);
  const visitor = cookie === undefined ? undefined : await visitors.find(DEFAULT_TENANT_ID, cookie);
  if (visitor === undefined) return Response.json({ error: 'the request has no visitor cookie of a known visitor' }, { status: 400 });
  const userId = await join(app, visitor.id, 'Listener');
  return sessionAnswer(app, userId, { userId });
}

/** One link of `partner` that gives the welcome credits offer of the playground product. */
const offerLink = (app: App, partner: PartnerRow) =>
  app.get(PARTNER_TRACKING_LINKS).create(partner, { name: 'Show notes', offer: { kind: 'welcome_credits', fields: { credits: OFFER_CREDITS }, limit: 10 } }, { userId: partner.ownerId, tenantId: DEFAULT_TENANT_ID, via: 'session' });

/**
 * A new partner and a sign-in link of its console: the 5 min link of the owner, the 4 h link of a
 * new member who holds `leaves`, or the Log in as link of an operator. With `seed.program`, the
 * partner gets the partner program seed of `partners-seed.mts`, with `seed.payout` an open payout,
 * with `seed.integrations` the integrations seed of `integrations-seed.mts`, with `seed.campaigns`
 * the campaigns seed of `campaigns-seed.mts`, with `seed.bots` the bots seed of `bots-seed.mts` on
 * the fake Bot API, with `seed.offer` one link with the welcome credits, with `seed.landings`
 * the landings seed, whose landing slug the answer gives, with `seed.realtime` presence beats of
 * three program users, and with `seed.refund` the program seed with its first payment refunded.
 */
export async function partnerLink(
  app: App,
  linkFor: PartnerLinkFor,
  leaves: readonly string[],
  seed = { program: false, payout: false, integrations: false, campaigns: false, bots: false, offer: false, landings: false, realtime: false, refund: false },
): Promise<Response> {
  const users = app.get(USERS);
  const owner = await users.create(DEFAULT_TENANT_ID, { displayName: 'Mila Reyes' });
  const slug = `p-${owner.id.slice(-12)}`;
  const program = seed.program ? await seedPartnerProgram(app, { ownerId: owner.id, slug, payout: seed.payout, refund: seed.refund, ...(seed.integrations ? { sink: E2E_POSTBACKS } : {}) }) : null;
  if (seed.realtime && program !== null) await seedPresence(app, program.users);
  const partner = program?.partner ?? (await app.get(PARTNERS).create({ tenantId: DEFAULT_TENANT_ID, ownerId: owner.id, slug, name: `Partner ${slug}` }, SYSTEM));
  const [first, , last] = program?.links ?? [];
  if (seed.campaigns && first !== undefined && last !== undefined) await seedCampaigns(app, partner, { userId: owner.id, tenantId: DEFAULT_TENANT_ID, via: 'session' }, first.id, last);
  if (seed.bots) await seedBots(app, partner, { userId: owner.id, tenantId: DEFAULT_TENANT_ID, via: 'session' });
  const offer = seed.offer ? await offerLink(app, partner) : null;
  const landings = seed.landings ? await seedLandings(app, partner, { userId: owner.id, tenantId: DEFAULT_TENANT_ID, via: 'session' }) : null;
  const signIn = app.get(PARTNER_SIGN_IN);
  if (linkFor === 'owner') return Response.json({ slug, url: (await signIn.forUser(DEFAULT_TENANT_ID, owner.id)).url, offerToken: offer?.token ?? null, landingSlug: landings?.slug ?? null });
  if (linkFor === 'operator') {
    const operator = await users.create(DEFAULT_TENANT_ID, { displayName: OPERATOR_NAME });
    // Each request of the session checks that the operator still holds `partners.login_as`.
    const rbac = app.get(RBAC);
    const role = await rbac.createRole(SYSTEM, { slug: `e2e-${operator.id.slice(-8)}`, label: OPERATOR_ROLE, tenantId: DEFAULT_TENANT_ID });
    await rbac.grant(SYSTEM, role.id, ['partners.login_as']);
    await rbac.assign(SYSTEM, operator.id, role.id);
    return Response.json({ slug, url: (await signIn.loginAs(partner, { userId: operator.id, tenantId: DEFAULT_TENANT_ID, via: 'session' })).url });
  }
  const member = await users.create(DEFAULT_TENANT_ID, { displayName: 'Dan Kim' });
  const granter = { actor: { userId: owner.id, tenantId: DEFAULT_TENANT_ID }, held: new Set(leaves) };
  const { link } = await app.get(PARTNER_MEMBERS).add(partner, { account: member.id, permissions: leaves }, granter);
  return Response.json({ slug, url: link.url });
}

/** The four accounts of the showcase. This app runs on the real time, so the older ones get their age here. */
async function seedAccounts(app: App): Promise<Response> {
  const db = app.get(DB);
  const owner = await app.get(USERS).create(DEFAULT_TENANT_ID, { displayName: OPERATOR_NAME });
  await db.delete(accounts);
  await seedUserbots(app, showcaseClock(), { owner: { userId: owner.id, tenantId: DEFAULT_TENANT_ID, via: 'session' }, operators: [] });
  await db.update(accounts).set({ createdAt: ago(14) }).where(ne(accounts.label, 'New reader'));
  return Response.json({ accounts: 4 });
}

/** The answer of an account seed, an operator sign-in, a visitor sign-up or a partner link request, or null for another path. */
export function fixtureAnswer(app: App, req: Request): Promise<Response> | null {
  if (req.method !== 'GET') return null;
  const url = new URL(req.url);
  if (url.pathname === OPERATOR_PATH) return operatorSignIn(app, url.searchParams.get('name') ?? OPERATOR_NAME);
  if (url.pathname === USERBOTS_PATH) return seedAccounts(app);
  if (url.pathname === JOIN_PATH) return joinVisitor(app, req);
  if (url.pathname !== PARTNER_PATH) return null;
  const leaves = (url.searchParams.get('leaves') ?? '').split(',').filter((l) => l !== '');
  const named = url.searchParams.get('seed');
  const program = named === 'program' || named === 'integrations' || named === 'campaigns' || named === 'bots' || named === 'realtime' || named === 'refund';
  const seed = {
    program,
    payout: url.searchParams.get('payout') === '1',
    integrations: named === 'integrations',
    campaigns: named === 'campaigns',
    bots: named === 'bots',
    offer: named === 'offer',
    landings: named === 'landings',
    realtime: named === 'realtime',
    refund: named === 'refund',
  };
  return partnerLink(app, (url.searchParams.get('for') ?? 'owner') as PartnerLinkFor, leaves, seed);
}
