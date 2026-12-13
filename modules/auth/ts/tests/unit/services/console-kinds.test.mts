import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { authConfig, ConsoleKindRegistry, type ConsoleKindInput, OPERATOR_KIND } from '../../../src/index.mts';
import type { AudienceSettings } from '../../../src/services/audiences.mts';
import type { SessionInfo } from '../../../src/services/sessions.mts';

const SESSIONS = authConfig.parse({ secret: 'a-test-secret-that-is-long-enough-1234' }).sessions;

function registry(audiences: Record<string, AudienceSettings> = {}): ConsoleKindRegistry {
  return new ConsoleKindRegistry(audiences, SESSIONS).register({ name: OPERATOR_KIND, audience: 'default' });
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err.code;
    throw err;
  }
  return undefined;
}

function session(change: Partial<SessionInfo>): SessionInfo {
  return {
    id: 's1',
    tenantId: 't1',
    userId: 'u1',
    kind: 'user',
    impersonatorId: null,
    method: 'console-link:partner_login',
    place: {},
    lastPlace: null,
    deviceId: null,
    surface: 'console',
    transport: 'cookie',
    remember: true,
    createdAt: new Date(0),
    lastSeenAt: new Date(0),
    expiresAt: new Date(0),
    idleExpiresAt: new Date(0),
    revokedAt: null,
    endedReason: null,
    banner: false,
    audience: 'partner',
    consoleKind: 'partner',
    principalId: 'org-1',
    idleMs: null,
    ...change,
  };
}

const PARTNER: ConsoleKindInput = { name: 'partner', session: { cookie: '__Host-lw_partner', idleMs: 3_600_000 }, links: { partner_login: { lifeMs: 300_000 } } };

describe('ConsoleKindRegistry.register', () => {
  it('adds the audience of a kind with its session settings and the fallbacks of config', () => {
    const audiences: Record<string, AudienceSettings> = {};
    const kinds = registry(audiences).register(PARTNER);
    expect(audiences.partner).toEqual({ cookie: '__Host-lw_partner', idleMs: 3_600_000, absoluteMs: SESSIONS.absoluteMs, touchMs: SESSIONS.touchMs, shortMs: SESSIONS.shortMs, totpRequired: false });
    expect(kinds.audienceNames()).toEqual(['default', 'partner']);
    expect(kinds.ofAudience('default')?.name).toBe(OPERATOR_KIND);
    expect(kinds.linkKind('partner_login')?.kind.name).toBe('partner');
  });

  it('keeps the audience of config over the session option', () => {
    const configured: AudienceSettings = { cookie: '__Host-lw_p', idleMs: 1, absoluteMs: 2, touchMs: 3, shortMs: 4, totpRequired: true };
    const audiences = { partner: configured };
    registry(audiences).register(PARTNER);
    expect(audiences.partner).toBe(configured);
  });

  it('refuses a second kind, a shared audience, a shared cookie and a missing audience', () => {
    expect(codeOf(() => registry().register(PARTNER).register(PARTNER))).toBe('auth.console.kind');
    expect(codeOf(() => registry().register({ name: 'agency', audience: 'default' }))).toBe('auth.console.kind');
    expect(codeOf(() => registry().register({ name: 'agency', session: { cookie: SESSIONS.cookie } }))).toBe('auth.console.kind');
    expect(codeOf(() => registry().register({ name: 'agency' }))).toBe('auth.console.kind');
  });

  it('refuses a link kind of another console kind and a life of zero', () => {
    const taken = { name: 'agency', session: { cookie: '__Host-lw_agency' }, links: { partner_login: { lifeMs: 1 } } };
    expect(codeOf(() => registry().register(PARTNER).register(taken))).toBe('auth.console.kind');
    expect(codeOf(() => registry().register({ ...PARTNER, links: { partner_login: { lifeMs: 0 } } }))).toBe('auth.console.kind');
  });
});

describe('ConsoleKindRegistry.principalOf', () => {
  it('runs the resolver of the audience with the operator of a login-as session', async () => {
    const seen: unknown[] = [];
    const kinds = registry().register({ ...PARTNER, resolve: async (q) => (seen.push(q), { id: q.principalId ?? '' }) });
    expect(await kinds.principalOf(session({ kind: 'login-as', impersonatorId: 'op' }))).toEqual({ id: 'org-1' });
    expect(seen).toEqual([{ tenantId: 't1', userId: 'u1', principalId: 'org-1', actorId: 'op', loginAs: true }]);
  });

  it('refuses a session that another console kind opened in the audience', async () => {
    const kinds = registry().register({ ...PARTNER, resolve: async () => ({ id: 'org-1' }) });
    expect(await kinds.principalOf(session({ consoleKind: 'agency' }))).toBeNull();
  });

  it('gives no principal to a session of the operator kind', async () => {
    expect(await registry().principalOf(session({ audience: 'default', consoleKind: null }))).toBeUndefined();
  });
});
