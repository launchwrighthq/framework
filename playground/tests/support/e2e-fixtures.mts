// The data of the console e2e tests on the app server of a worker: the audience seed, classified
// and in the snapshots, and `GET /__e2e/operator`, which signs in a new operator who holds every
// leaf, with a two-word name and a named role for the sidebar footer. `GET /__e2e/partner` makes a
// partner, seeded with `seed=program`, `integrations`, `campaigns` or `bots`, and answers a one-time sign-in
// link of its partner console.
import { ACQUISITIONS, AUDIENCE } from '@launchwrighthq/audience';
import { SESSIONS, USERS } from '@launchwrighthq/auth';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS } from '@launchwrighthq/partners';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import seedAudience from '../../packages/db/seeds/audience.mts';
import { OPERATOR_NAME, OPERATOR_PATH, OPERATOR_ROLE, PARTNER_PATH, type PartnerLinkFor } from './e2e-console.mts';
import { seedBots } from './bots-seed.mts';
import { seedCampaigns } from './campaigns-seed.mts';
import { postbackSink } from './integrations-seed.mts';
import { seedPartnerProgram } from './partners-seed.mts';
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

/** A new operator with every leaf, and the session cookie of the operator. */
export async function operatorSignIn(app: App, name: string): Promise<Response> {
  const user = await app.get(USERS).create(DEFAULT_TENANT_ID, { displayName: name });
  const rbac = app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: `e2e-${user.id.slice(-8)}`, label: OPERATOR_ROLE, tenantId: DEFAULT_TENANT_ID });
  await rbac.grant(SYSTEM, role.id, app.get(PERMISSIONS).all());
  await rbac.assign(SYSTEM, user.id, role.id);
  const { token } = await app.get(SESSIONS).create({ tenantId: DEFAULT_TENANT_ID, userId: user.id, method: 'fake', place: {} });
  return Response.json({ userId: user.id, token }, { headers: { 'set-cookie': `__Host-lw_session=${token}; Path=/; Secure; HttpOnly; SameSite=Lax` } });
}

/**
 * A new partner and a sign-in link of its console: the 5 min link of the owner, the 4 h link of a
 * new member who holds `leaves`, or the Log in as link of an operator. With `seed.program`, the
 * partner gets the partner program seed of `partners-seed.mts`, with `seed.payout` an open payout,
 * with `seed.integrations` the integrations seed of `integrations-seed.mts`, and with
 * `seed.campaigns` the campaigns seed of `campaigns-seed.mts`, and with `seed.bots` the bots seed of
 * `bots-seed.mts` on the fake Bot API.
 */
export async function partnerLink(app: App, linkFor: PartnerLinkFor, leaves: readonly string[], seed = { program: false, payout: false, integrations: false, campaigns: false, bots: false }): Promise<Response> {
  const users = app.get(USERS);
  const owner = await users.create(DEFAULT_TENANT_ID, { displayName: 'Mila Reyes' });
  const slug = `p-${owner.id.slice(-12)}`;
  const program = seed.program ? await seedPartnerProgram(app, { ownerId: owner.id, slug, payout: seed.payout, ...(seed.integrations ? { sink: E2E_POSTBACKS } : {}) }) : null;
  const partner = program?.partner ?? (await app.get(PARTNERS).create({ tenantId: DEFAULT_TENANT_ID, ownerId: owner.id, slug, name: `Partner ${slug}` }, SYSTEM));
  const [first, , last] = program?.links ?? [];
  if (seed.campaigns && first !== undefined && last !== undefined) await seedCampaigns(app, partner, { userId: owner.id, tenantId: DEFAULT_TENANT_ID, via: 'session' }, first.id, last);
  if (seed.bots) await seedBots(app, partner, { userId: owner.id, tenantId: DEFAULT_TENANT_ID, via: 'session' });
  const signIn = app.get(PARTNER_SIGN_IN);
  if (linkFor === 'owner') return Response.json({ slug, url: (await signIn.forUser(DEFAULT_TENANT_ID, owner.id)).url });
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

/** The answer of an operator sign-in or a partner link request, or null for another path. */
export function fixtureAnswer(app: App, method: string, url: URL): Promise<Response> | null {
  if (method !== 'GET') return null;
  if (url.pathname === OPERATOR_PATH) return operatorSignIn(app, url.searchParams.get('name') ?? OPERATOR_NAME);
  if (url.pathname !== PARTNER_PATH) return null;
  const leaves = (url.searchParams.get('leaves') ?? '').split(',').filter((l) => l !== '');
  const named = url.searchParams.get('seed');
  const seed = { program: named !== null && named !== '', payout: url.searchParams.get('payout') === '1', integrations: named === 'integrations', campaigns: named === 'campaigns', bots: named === 'bots' };
  return partnerLink(app, (url.searchParams.get('for') ?? 'owner') as PartnerLinkFor, leaves, seed);
}
