// A booted console with auth, stats, analytics and audience on PGlite, a fake clock, and seed helpers
// for users, visitors and devices.
import { randomBytes, randomUUID } from 'node:crypto';
import { analyticsProvider, analyticsTables } from '@launchwrighthq/analytics';
import { authProvider, authTables } from '@launchwrighthq/auth';
import { devices, type FirstTouch, users, visitors } from '@launchwrighthq/auth/schema';
import { cacheProvider } from '@launchwrighthq/cache';
import type { ConsoleExtension } from '@launchwrighthq/console';
import { bootConsoleTest, type ConsoleTest } from '@launchwrighthq/console/testing';
import { type AnyLwTable, DB, type Db } from '@launchwrighthq/db';
import { CLOCK, provider, type Provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { secretsProvider } from '@launchwrighthq/secrets';
import { statsProvider, statsTables } from '@launchwrighthq/stats';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { audienceConsole, audienceProvider, audienceTables } from '../../src/index.mts';

export const NOW = '2026-12-12T10:30:00Z';
const SECRET = 'audience-test-secret-0123456789abcdef-xyz';

export interface AudienceTest extends ConsoleTest {
  clock: FakeClock;
  db: Db;
}

export interface AudienceTestOptions {
  audience?: Record<string, unknown>;
  /** False: the console has no audience endpoints, as in a project without the module. */
  mounted?: boolean;
  /** More console extensions, for example the users page of `auth`. */
  extensions?: ConsoleExtension[];
  providers?: Provider[];
  tables?: AnyLwTable[];
}

/** Boots the console with the audience module. The clock starts at `NOW`. */
export async function bootAudience(opts: AudienceTestOptions = {}): Promise<AudienceTest> {
  const clock = fakeClock(NOW);
  const clocked = provider({
    name: 'test-clock',
    register(app) {
      app.instance(CLOCK, clock);
    },
  });
  const t = await bootConsoleTest({
    providers: [clocked, secretsProvider, mailProvider, cacheProvider, authProvider, statsProvider, analyticsProvider, ...(opts.providers ?? []), audienceProvider],
    tables: [...authTables, ...analyticsTables, ...statsTables, ...audienceTables, ...(opts.tables ?? [])],
    extensions: [...(opts.mounted === false ? [] : [audienceConsole]), ...(opts.extensions ?? [])],
    config: {
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: SECRET, methods: { default: 'fake', drivers: { fake: {} } } },
      audience: { ...opts.audience },
    },
  });
  return { ...t, clock, db: t.app.get(DB) };
}

export interface SeedUser {
  tenantId: string;
  createdAt: Date;
  email?: string;
  locale?: string;
  /** The visitor that the user became, attached at `attachedAt` (default: the creation time). */
  visitor?: { touch?: FirstTouch & Record<string, unknown>; referral?: Record<string, unknown>; attachedAt?: Date };
  devices?: Array<{ surface: string; os?: string; form?: string; tgPlatform?: string; country?: string; seenAt?: Date }>;
}

/** Writes one user with its visitor and devices. Gives the user id. */
export async function seedUser(db: Db, s: SeedUser): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, tenantId: s.tenantId, email: s.email ?? null, locale: s.locale ?? 'en', createdAt: s.createdAt, updatedAt: s.createdAt });
  if (s.visitor !== undefined) await attachVisitor(db, s.tenantId, id, { ...s.visitor, attachedAt: s.visitor.attachedAt ?? s.createdAt });
  for (const [i, d] of (s.devices ?? []).entries()) {
    const seen = d.seenAt ?? s.createdAt;
    await db.insert(devices).values({
      tenantId: s.tenantId,
      userId: id,
      deviceKey: `k${i}-${id}`,
      surface: d.surface,
      os: d.os ?? null,
      form: d.form ?? 'unknown',
      tgPlatform: d.tgPlatform ?? null,
      firstPlace: d.country === undefined ? {} : { country: d.country },
      firstSeenAt: new Date(s.createdAt.getTime() + i),
      lastSeenAt: seen,
    });
  }
  return id;
}

/** Writes a visitor row that `userId` became at `attachedAt`. */
export async function attachVisitor(
  db: Db,
  tenantId: string,
  userId: string,
  v: { touch?: FirstTouch & Record<string, unknown>; referral?: Record<string, unknown>; attachedAt: Date },
): Promise<void> {
  await db.insert(visitors).values({
    tenantId,
    cookieHash: randomUUID(),
    userId,
    firstTouch: v.touch ?? {},
    referral: v.referral ?? null,
    createdAt: v.attachedAt,
    lastSeenAt: v.attachedAt,
    attachedAt: v.attachedAt,
  });
}

/** `NOW` minus `days` days and `hours` hours. */
export function ago(days: number, hours = 0): Date {
  return new Date(Date.parse(NOW) - days * 86_400_000 - hours * 3_600_000);
}
