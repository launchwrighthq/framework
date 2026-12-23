// The routes of `auth`. The project moves the prefix, and turns off, replaces or limits a route by
// id, through config `auth.routes`. It mounts `authRoutes(app)`.
import { applyRouteConfig, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { type App, CONFIG } from '@launchwrighthq/kernel';
import type { AuthConfig } from './config.mts';
import * as accounts from './http/accounts.mts';
import * as consoleKinds from './http/console-kinds.mts';
import * as devices from './http/devices.mts';
import * as h from './http/handlers.mts';
import * as handoff from './http/handoff.mts';
import * as identities from './http/identities.mts';
import * as security from './http/security.mts';
import { sessionAudience, unknownAudience } from './services/audiences.mts';
import { CONSOLE_KINDS, SESSIONS } from './tokens.mts';

/** The route table of `auth`, before the project config. */
export const authRouteTable: ModuleRouteTable = moduleRoutes('auth', (r) => {
  r.group({ name: 'auth', prefix: '/auth', locales: 'none' }, (g) => {
    g.get('/options', h.signInOptions, { id: 'options' });
    g.post('/magic-link', h.requestMagicLink, { id: 'magic-link.request' });
    g.get('/link-csrf', h.magicLinkCsrf, { id: 'magic-link.csrf' });
    g.get('/magic-link/:token', h.consumeMagicLink, { id: 'magic-link.consume' });
    // The form of the confirm page cannot send the CSRF header; the handler checks its own CSRF field.
    g.post('/magic-link/:token', h.confirmMagicLink, { id: 'magic-link.confirm', csrf: false });
    g.post('/otp', h.requestOtp, { id: 'otp.request' });
    g.post('/otp/verify', h.verifyOtp, { id: 'otp.verify' });
    g.post('/password', h.passwordSignIn, { id: 'password.sign-in' });
    g.post('/password/reset', security.requestPasswordReset, { id: 'password.reset.request' });
    g.post('/password/reset/confirm', security.confirmPasswordReset, { id: 'password.reset.confirm' });
    g.post('/telegram/initdata', h.telegramInitData, { id: 'telegram.initdata' });
    g.post('/device', h.deviceSignIn, { id: 'device.sign-in' });
    g.get('/oidc/:method/start', h.oidcStart, { id: 'oidc.start' });
    g.get('/oidc/:method/callback', h.oidcCallback, { id: 'oidc.callback' });
    g.post('/oidc/:method/id-token', h.oidcIdToken, { id: 'oidc.id-token' });
    g.post('/totp/verify', h.totpVerify, { id: 'totp.verify' });
    g.post('/devices/seen', devices.reportDevice, { id: 'devices.seen' });
    g.get('/link/peek', identities.peekLink, { id: 'link.peek' });
    g.post('/handoff', handoff.startHandoff, { id: 'handoff.start' });
    g.post('/handoff/claim', handoff.claimHandoff, { id: 'handoff.claim' });
    g.get('/handoff/wait', handoff.waitHandoff, { id: 'handoff.wait' });
    g.post('/visitor', handoff.touchVisitor, { id: 'visitor.touch' });
    g.post('/visitor/claim', handoff.claimVisitor, { id: 'visitor.claim' });
    g.get('/invites/peek', security.peekInvite, { id: 'invites.peek' });
    g.group({ auth: 'session' }, (s) => {
      s.get('/session', h.currentSession, { id: 'session.current' });
      s.get('/sessions', devices.listSessions, { id: 'sessions.list' });
      s.post('/sessions/:id/revoke', h.revokeSession, { id: 'sessions.revoke' });
      s.post('/sessions/revoke-others', h.revokeOtherSessions, { id: 'sessions.revoke-others' });
      s.post('/sessions/end-all', devices.endAllSessions, { id: 'sessions.end-all' });
      s.get('/devices', devices.listDevices, { id: 'devices.list' });
      s.post('/devices/:id/rename', devices.renameDevice, { id: 'devices.rename' });
      s.post('/devices/:id/forget', devices.forgetDevice, { id: 'devices.forget' });
      s.post('/timezone', devices.setTimezone, { id: 'timezone.set' });
      s.get('/identities', identities.listIdentities, { id: 'identities.list' });
      s.post('/identities/:provider/unlink', identities.unlinkIdentity, { id: 'identities.unlink' });
      s.post('/link/:method/start', identities.startLink, { id: 'link.start' });
      s.post('/link/confirm', identities.confirmLink, { id: 'link.confirm' });
      s.get('/accounts', accounts.listAccounts, { id: 'accounts.list' });
      s.post('/accounts/:userId/use', accounts.useAccount, { id: 'accounts.use' });
      s.post('/accounts/:userId/sign-out', accounts.signOutAccount, { id: 'accounts.sign-out' });
      s.get('/activity', security.listActivity, { id: 'activity.list' });
      s.post('/password/change', security.changePassword, { id: 'password.change' });
      s.post('/invites/accept', security.acceptInvite, { id: 'invites.accept' });
      s.post('/sign-out', h.signOut, { id: 'sign-out' });
      s.post('/totp/enroll', h.totpEnroll, { id: 'totp.enroll' });
      s.post('/totp/disable', security.disableTotp, { id: 'totp.disable' });
      s.post('/totp/recovery-codes', h.regenerateRecoveryCodes, { id: 'totp.recovery-codes' });
      s.post('/impersonate', h.impersonateStart, { id: 'impersonate.start', permission: 'auth.impersonate' });
      s.post('/impersonate/stop', h.impersonateStop, { id: 'impersonate.stop' });
    });
  });
});

/** The options of `authRoutes`. */
export interface AuthRouteOptions {
  /** The session audience of every route of the table. Default `default`. */
  audience?: string;
  /** The prefix of the table, such as `/operator/auth`. Default: config `auth.routes.prefix`, else `/auth`. */
  prefix?: string;
  /** False: this mount leaves out `handoff.start`, `handoff.claim` and `handoff.wait`. Default true. */
  handoff?: boolean;
}

const HANDOFF_ROUTES = ['handoff.start', 'handoff.claim', 'handoff.wait'];

/**
 * The route table of `auth` with config `auth.routes` applied. Mount it with
 * `buildHonoApp(app, [..., authRoutes(app)])`. With `audience`, the sign-in routes open a session
 * of that audience, and every route reads only its cookie. An app with two audiences mounts the
 * table twice, each with its own `prefix`. An audience that config does not hold throws
 * `auth.audience.unknown`. A handoff claim opens a session only in the audience of the session
 * that started it; `handoff: false` leaves the handoff routes out of one mount.
 */
export function authRoutes(app: App, opts: AuthRouteOptions = {}): ModuleRouteTable {
  const { routes } = app.get(CONFIG).section<AuthConfig>('auth');
  const prefix = opts.prefix ?? routes.prefix;
  const table = applyRouteConfig(authRouteTable, {
    options: routes.options,
    ...(prefix !== undefined ? { prefix } : {}),
    disable: opts.handoff === false ? [...routes.disable, ...HANDOFF_ROUTES] : routes.disable,
    replace: routes.replace,
  });
  if (opts.audience === undefined) return table;
  const sessions = app.get(SESSIONS);
  if (sessions.audience(opts.audience) === undefined) throw unknownAudience(opts.audience, sessions.audienceNames());
  const mark = sessionAudience(opts.audience);
  return Object.freeze({ module: table.module, routes: Object.freeze(table.routes.map((r) => ({ ...r, middleware: [mark, ...r.middleware] }))) });
}

/** The routes of one console kind, before its prefix and its audience. */
export const consoleKindRouteTable: ModuleRouteTable = moduleRoutes('auth', (r) => {
  r.group({ name: 'auth', prefix: '/auth/console', locales: 'none' }, (g) => {
    g.post('/enter', consoleKinds.enterConsole, { id: 'console-kind.enter' });
    g.group({ auth: 'session' }, (s) => {
      s.get('/session', consoleKinds.consoleSession, { id: 'console-kind.session' });
      s.post('/sign-out', consoleKinds.signOutConsole, { id: 'console-kind.sign-out' });
    });
  });
});

/**
 * The routes of console kind `kind`: `POST <prefix>/enter`, `GET <prefix>/session` and
 * `POST <prefix>/sign-out`, each in the session audience of the kind. The prefix defaults to
 * `/auth/console/<kind>`. An unknown kind throws `auth.console.unknown`. Register the kind first.
 */
export function consoleKindRoutes(app: App, kind: string, opts: { prefix?: string } = {}): ModuleRouteTable {
  const found = app.get(CONSOLE_KINDS).get(kind);
  const table = applyRouteConfig(consoleKindRouteTable, { prefix: opts.prefix ?? `/auth/console/${found.name}` });
  const mark = sessionAudience(found.audience);
  return Object.freeze({ module: table.module, routes: Object.freeze(table.routes.map((r) => ({ ...r, middleware: [mark, ...r.middleware] }))) });
}

export default authRouteTable;
