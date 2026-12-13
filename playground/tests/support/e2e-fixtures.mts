// The data of the console e2e tests on the app server of a worker: the audience seed, classified
// and in the snapshots, and `GET /__e2e/operator`, which signs in a new operator who holds every
// leaf, with a two-word name and a named role for the sidebar footer.
import { ACQUISITIONS, AUDIENCE } from '@launchwrighthq/audience';
import { SESSIONS, USERS } from '@launchwrighthq/auth';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import seedAudience from '../../packages/db/seeds/audience.mts';
import { OPERATOR_NAME, OPERATOR_PATH, OPERATOR_ROLE } from './e2e-console.mts';
import { SYSTEM } from './playground.mts';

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

/** The answer of an operator sign-in request, or null for another path. */
export function fixtureAnswer(app: App, method: string, url: URL): Promise<Response> | null {
  if (method !== 'GET' || url.pathname !== OPERATOR_PATH) return null;
  return operatorSignIn(app, url.searchParams.get('name') ?? OPERATOR_NAME);
}
