// @launchwrighthq/auth/console: the console endpoints of the `auth` module.
import type { ConsoleExtension, OperatorProfileSource } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { USERS } from '../tokens.mts';
import {
  createInvite,
  getMerge,
  listInvites,
  listMerges,
  listUserDevices,
  listUserEvents,
  mergeUsers,
  resumeMerge,
  revokeInvite,
  signOutUser,
  unlinkIdentity,
} from './http/accounts.mts';
import { startImpersonation, stopImpersonation } from './http/impersonation.mts';
import { listSessions, revokeSession } from './http/sessions.mts';
import { eraseUserData, exportUserData } from './http/user-data.mts';
import { getUser, listUsers } from './http/users.mts';
import { authConsolePermissions } from './permissions.mts';

export { authEventSchema, type AuthEventView, deviceSchema, type DeviceView, inviteSchema, type InviteView, mergeSchema, type MergeView } from './http/accounts.mts';
export { stopImpersonationSchema, type StopImpersonationView } from './http/impersonation.mts';
export { sessionSchema, type SessionView } from './http/sessions.mts';
export { identitySchema, type IdentityView, userDetailSchema, type UserDetailView, userSchema, type UserView } from './http/users.mts';
export { authConsolePermissions } from './permissions.mts';

const userId = z.string().uuid();

/** The display name and the email of the operator for the console footer. An id that is no user id gives null. */
export const operatorProfile: OperatorProfileSource = async (ctx, actor) => {
  if (!userId.safeParse(actor.userId).success) return null;
  const user = await ctx.get(USERS).find(actor.tenantId, actor.userId);
  return user === undefined ? null : { name: user.displayName, email: user.email };
};

/**
 * Under `/v1/console`: `GET /users`, `/users/:id`, `/users/:id/devices`, `/users/:id/events`,
 * `/users/:id/export`, `/sessions`, `/merges`, `/merges/:id`, `/invites`; `POST /users/:id/sign-out`,
 * `/users/:id/erase`, `/users/merge`, `/merges/:id/resume`, `/identities/:id/unlink`, `/invites`,
 * `/invites/:id/revoke`, `/sessions/:id/revoke`, `/impersonate` and `/impersonate/stop`. It
 * registers the leaves `users.read` and `users.erase`. Pass it to
 * `consoleRoutes(app, { extensions: [authConsole] })`.
 */
export const authConsole: ConsoleExtension = {
  module: 'auth',
  permissions: [authConsolePermissions],
  operator: operatorProfile,
  endpoints(a) {
    a.get('/users', listUsers, { id: 'console.auth.users.list' });
    a.post('/users/merge', mergeUsers, { id: 'console.auth.users.merge' });
    a.get('/users/:id', getUser, { id: 'console.auth.users.get' });
    a.get('/users/:id/devices', listUserDevices, { id: 'console.auth.users.devices' });
    a.get('/users/:id/events', listUserEvents, { id: 'console.auth.users.events' });
    a.post('/users/:id/sign-out', signOutUser, { id: 'console.auth.users.sign-out' });
    a.get('/users/:id/export', exportUserData, { id: 'console.auth.users.export' });
    a.post('/users/:id/erase', eraseUserData, { id: 'console.auth.users.erase' });
    a.get('/merges', listMerges, { id: 'console.auth.merges.list' });
    a.get('/merges/:id', getMerge, { id: 'console.auth.merges.get' });
    a.post('/merges/:id/resume', resumeMerge, { id: 'console.auth.merges.resume' });
    a.post('/identities/:id/unlink', unlinkIdentity, { id: 'console.auth.identities.unlink' });
    a.get('/invites', listInvites, { id: 'console.auth.invites.list' });
    a.post('/invites', createInvite, { id: 'console.auth.invites.create' });
    a.post('/invites/:id/revoke', revokeInvite, { id: 'console.auth.invites.revoke' });
    a.get('/sessions', listSessions, { id: 'console.auth.sessions.list' });
    a.post('/sessions/:id/revoke', revokeSession, { id: 'console.auth.sessions.revoke' });
    a.post('/impersonate', startImpersonation, { id: 'console.auth.impersonate.start' });
    a.post('/impersonate/stop', stopImpersonation, { id: 'console.auth.impersonate.stop' });
  },
};
