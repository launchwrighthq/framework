// A fake AuthClient for the screen tests. Each call is a `vi.fn` with a happy default; a test
// replaces the calls it checks.
import { vi } from 'vitest';
import {
  type AccountRow,
  type ActivityRow,
  type ActivityView,
  type AuthClient,
  type AuthOptions,
  AuthUiError,
  type DevicesView,
  type IdentityRow,
  type SessionRow,
  type SessionsView,
} from '../../src/ui/index.mts';

export const OPTIONS: AuthOptions = {
  default: 'email-otp',
  methods: ['email-otp', 'magic-link', 'password', 'google'],
  redirects: { afterSignIn: '/home', secondFactor: '/two-factor' },
};

export type FakeClient = { [K in keyof AuthClient]: AuthClient[K] & ReturnType<typeof vi.fn> };

export function fakeClient(over: Partial<AuthClient> = {}): FakeClient {
  const client: AuthClient = {
    options: vi.fn(async () => OPTIONS),
    requestMagicLink: vi.fn(async () => undefined),
    requestCode: vi.fn(async () => undefined),
    verifyCode: vi.fn(async () => ({ kind: 'session' as const, userId: 'u1' })),
    signInWithPassword: vi.fn(async () => ({ kind: 'session' as const, userId: 'u1' })),
    linkCsrf: vi.fn(async () => 'csrf-1'),
    confirmMagicLink: vi.fn(async () => ({ kind: 'session' as const, userId: 'u1', next: '/home' })),
    enrollTotp: vi.fn(async () => ({ secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Acme%3Aada%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Acme' })),
    confirmTotp: vi.fn(async () => CODES),
    challengeTotp: vi.fn(async () => ({ kind: 'session' as const, userId: 'u1' })),
    regenerateRecoveryCodes: vi.fn(async () => NEW_CODES),
    sessions: vi.fn(async () => SESSIONS_VIEW),
    revokeSession: vi.fn(async () => undefined),
    revokeOtherSessions: vi.fn(async () => 1),
    currentSession: vi.fn(async () => ({ sessionId: 's1', userId: 'u2', kind: 'impersonation', banner: true, impersonatorId: 'u1', expiresAt: '2026-11-11T12:00:00Z' })),
    stopImpersonation: vi.fn(async () => ({ restored: true })),
    oidcStartUrl: vi.fn((m: string) => `/auth/oidc/${m}/start`),
    devices: vi.fn(async () => DEVICES),
    forgetDevice: vi.fn(async () => undefined),
    renameDevice: vi.fn(async () => undefined),
    endAllSessions: vi.fn(async () => 2),
    identities: vi.fn(async () => IDENTITIES),
    unlink: vi.fn(async () => undefined),
    startLink: vi.fn(async () => ({ redirect: '/auth/oidc/google/start?link=1' })),
    peekLink: vi.fn(async () => ({ action: 'switched', target: { displayName: 'Ada', email: 'a***@example.com' } })),
    confirmLink: vi.fn(async () => ({ action: 'switched', userId: 'u1' })),
    startHandoff: vi.fn(async () => ({ url: 'https://app.example.com/?lw_login=token' })),
    claimHandoff: vi.fn(async () => ({ userId: 'u1' })),
    waitHandoff: vi.fn(async () => ({ waiting: true as const })),
    touchVisitor: vi.fn(async () => ({ visitorId: 'v1', attached: false })),
    claimVisitor: vi.fn(async () => undefined),
    setTimezone: vi.fn(async (zone: string | null) => zone ?? 'UTC'),
    accounts: vi.fn(async () => ACCOUNTS),
    useAccount: vi.fn(async () => undefined),
    signOutAccount: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    changePassword: vi.fn(async () => undefined),
    disableTotp: vi.fn(async () => undefined),
    signInWithIdToken: vi.fn(async () => ({ kind: 'session' as const, userId: 'u1' })),
    activity: vi.fn(async () => ACTIVITY_VIEW),
    requestPasswordReset: vi.fn(async () => undefined),
    confirmPasswordReset: vi.fn(async () => undefined),
    peekInvite: vi.fn(async () => ({ email: 'b***@example.com' })),
    acceptInvite: vi.fn(async () => ({ roleId: 'r1' })),
    ...over,
  };
  return client as FakeClient;
}

export const CODES = Array.from({ length: 10 }, (_, i) => `AAAAA-BBBB${i}`);
export const NEW_CODES = Array.from({ length: 10 }, (_, i) => `CCCCC-DDDD${i}`);

export const SESSIONS = [
  {
    id: 's-current',
    kind: 'user',
    method: 'email-otp',
    place: { device: 'Firefox on Linux', ip: '203.0.113.5', country: 'DE', timezone: 'Europe/Berlin' },
    createdAt: '2026-11-10T10:00:00Z',
    lastSeenAt: '2026-11-11T10:00:00Z',
    expiresAt: '2026-12-10T10:00:00Z',
    current: true,
  },
  {
    id: 's-phone',
    kind: 'user',
    method: 'magic-link',
    place: { device: 'Safari on iOS', ip: '198.51.100.7', timezone: 'Europe/Vienna' },
    createdAt: '2026-11-01T10:00:00Z',
    lastSeenAt: '2026-11-09T10:00:00Z',
    expiresAt: '2026-12-01T10:00:00Z',
    current: false,
  },
  {
    id: 's-laptop',
    kind: 'user',
    method: 'password',
    place: { device: 'Chrome on Windows' },
    createdAt: '2026-11-02T10:00:00Z',
    lastSeenAt: '2026-11-08T10:00:00Z',
    expiresAt: '2026-12-02T10:00:00Z',
    current: false,
  },
];

/** The user's zone of `sessions()` and `activity()`. It differs from the zone of `DEVICES`. */
export const USER_ZONE = 'Asia/Tokyo';

export const SESSIONS_VIEW: SessionsView = { sessions: SESSIONS, timezone: USER_ZONE };

export const DEVICES: DevicesView = {
  timezone: 'Europe/Berlin',
  unassigned: [],
  devices: [
    {
      id: 'd-laptop',
      name: null,
      surface: 'browser',
      browser: 'Firefox',
      os: 'Linux',
      form: 'desktop',
      appVersion: null,
      timezone: 'Europe/Berlin',
      lastPlace: { ip: '203.0.113.5', city: 'Berlin', country: 'DE' },
      firstSeenAt: '2026-11-01T10:00:00Z',
      lastSeenAt: '2026-11-11T10:00:00Z',
      current: true,
      sessions: [SESSIONS[0] as SessionRow],
    },
    {
      id: 'd-phone',
      name: 'Work phone',
      surface: 'ios',
      browser: 'Safari',
      os: 'iOS',
      form: 'phone',
      appVersion: '2.1.0',
      timezone: 'America/New_York',
      lastPlace: { ip: '198.51.100.7', city: 'Hamburg', country: 'DE' },
      firstSeenAt: '2026-11-02T10:00:00Z',
      lastSeenAt: '2026-11-09T10:00:00Z',
      current: false,
      sessions: [SESSIONS[1] as SessionRow],
    },
  ],
};

export const IDENTITIES: IdentityRow[] = [
  { provider: 'email', email: 'ada@example.com', emailVerified: true, createdAt: '2026-11-01T10:00:00Z', lastUsedAt: '2026-11-11T10:00:00Z' },
  { provider: 'google', email: 'ada@example.com', emailVerified: true, createdAt: '2026-11-02T10:00:00Z', lastUsedAt: null },
];

export const ACCOUNTS: AccountRow[] = [
  { userId: 'u1', displayName: 'Ada', email: 'a***@example.com', current: true },
  { userId: 'u2', displayName: 'Ada at work', email: 'a***@work.example', current: false },
];

export const ACTIVITY: ActivityRow[] = [
  { id: 'e2', kind: 'device.new', at: '2026-11-11T09:30:00Z', deviceId: 'd-phone', sessionId: 's-phone', place: { ip: '198.51.100.7', city: 'Hamburg', country: 'DE' }, detail: {} },
  { id: 'e1', kind: 'sign-in', at: '2026-11-10T08:00:00Z', deviceId: 'd-laptop', sessionId: 's-current', place: { ip: '203.0.113.5' }, detail: { method: 'email-otp' } },
];

export const ACTIVITY_VIEW: ActivityView = { events: ACTIVITY, timezone: USER_ZONE };

/** An auth refusal as the client gives it. */
export function refusal(status: number, code: string, retryAfter?: number): AuthUiError {
  return new AuthUiError(status, code, code, retryAfter);
}
