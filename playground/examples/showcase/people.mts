// The people of the showcase: end users with names and emails on example.com, each with the
// visitor it came from, one or two devices, a session per device and active days. A person joins
// on its own day of the last 30, so the user charts have a curve.
import { randomBytes } from 'node:crypto';
import { ANALYTICS } from '@launchwrighthq/analytics';
import { DEVICES, SESSIONS, USER_CREATED_HOOKS, USERS, VISITORS } from '@launchwrighthq/auth';
import { users } from '@launchwrighthq/auth/schema';
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';
import { REFERRAL_CAPTURE } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { ago, type ShowcaseClock } from './clock.mts';

const TENANT = DEFAULT_TENANT_ID;

export const NAMES = [
  'Ava Thompson', 'Liam Carter', 'Noah Brooks', 'Emma Reed', 'Olivia Hayes', 'Lucas Bennett', 'Mia Foster', 'Ethan Price',
  'Sofia Ward', 'Mason Gray', 'Isla Murphy', 'Leo Sanders', 'Chloe Russell', 'Jack Coleman', 'Grace Perry', 'Henry Long',
  'Zoe Patterson', 'Owen Hughes', 'Lily Flores', 'Caleb Butler', 'Nora Simmons', 'Ryan Barnes', 'Ella Fisher', 'Adam Henderson',
  'Ruby Jenkins', 'Felix Powell', 'Hannah Ross', 'Max Griffin', 'Clara Wood', 'Daniel Kelly', 'Maya Howard', 'Samuel Ward',
  'Iris Cooper', 'Oscar Bell', 'Alice Rivera', 'Victor Shaw',
] as const;

/** A first touch per person, in turn: search, social, mail, a site that links here, and direct. */
const DOORS = [
  { referrer: 'https://www.google.com/' },
  { referrer: 'https://t.co/abc', utm: { utm_source: 'x', utm_medium: 'social' } },
  { utm: { utm_source: 'newsletter', utm_medium: 'email' } },
  { referrer: 'https://news.example.org/post' },
  {},
  { referrer: 'https://www.bing.com/' },
];

interface DeviceSeed {
  surface: 'browser' | 'pwa' | 'miniapp';
  device: string;
  userAgent: string;
  tgPlatform?: string;
}

const MAC: DeviceSeed = { surface: 'browser', device: 'Safari on macOS', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15' };
const WINDOWS: DeviceSeed = { surface: 'browser', device: 'Chrome on Windows', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
const ANDROID: DeviceSeed = { surface: 'pwa', device: 'Chrome on Android', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' };
const IPHONE: DeviceSeed = { surface: 'miniapp', device: 'Telegram on iPhone', tgPlatform: 'ios', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' };
const DEVICE_MIX: DeviceSeed[][] = [[MAC, IPHONE], [WINDOWS], [ANDROID], [IPHONE], [WINDOWS, ANDROID], [MAC]];

const PLACES = [
  { country: 'US', city: 'Austin', timezone: 'America/Chicago' },
  { country: 'DE', city: 'Berlin', timezone: 'Europe/Berlin' },
  { country: 'BR', city: 'Recife', timezone: 'America/Recife' },
  { country: 'GB', city: 'Leeds', timezone: 'Europe/London' },
  { country: 'IN', city: 'Pune', timezone: 'Asia/Kolkata' },
  { country: 'FR', city: 'Lyon', timezone: 'Europe/Paris' },
  { country: 'ES', city: 'Valencia', timezone: 'Europe/Madrid' },
];
const LOCALES = ['en', 'en', 'pt-BR', 'en', 'ru'];

export interface Person {
  id: string;
  name: string;
  email: string;
  joinedAt: Date;
}

/** The email of a name: `first.last@example.com`. */
export function emailOf(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.')}@example.com`;
}

/**
 * Moves the creation time of a user to `at`. `UserService.create` stamps the database time, which
 * the showcase clock does not move, so this one typed update spreads the users over 30 days.
 */
export async function backdate(app: App, userId: string, at: Date, lastSeenAt: Date = at): Promise<void> {
  await app.get(DB).update(users).set({ createdAt: at, updatedAt: at, lastSeenAt }).where(eq(users.id, userId));
}

/** A new visitor with `firstTouch`, through the referral capture when `url` names a link. */
async function visitor(app: App, firstTouch: Record<string, unknown>, url?: string): Promise<string> {
  const row = await app.get(VISITORS).touch(TENANT, randomBytes(32).toString('base64url'), firstTouch);
  if (url !== undefined) await app.get(REFERRAL_CAPTURE).capture(TENANT, row.id, { kind: 'web', url });
  return row.id;
}

/** The IP of device `n` of person `i`, in the documentation range of RFC 5737. */
const deviceIp = (i: number, n: number): string => `203.0.113.${(i * 7 + n) % 250}`;

/** A user of `visitorId`, made as a sign-up makes one: the user-created hooks run in its transaction. */
async function signUp(app: App, visitorId: string, name: string, locale: string, now: Date, place: Record<string, string>): Promise<string> {
  return app.get(DB).transaction(async (tx) => {
    const user = await app.get(USERS).create(TENANT, { email: emailOf(name), displayName: name, locale }, { tx });
    for (const hook of app.get(USER_CREATED_HOOKS).list()) await hook.created({ tx, tenantId: TENANT, userId: user.id, visitorId, provider: 'email', place, now });
    return user.id;
  });
}

/** The devices and sessions of a user, the active days up to now, and the join time on the user row. */
async function useApp(app: App, clock: ShowcaseClock, userId: string, i: number, joinedAt: Date, daysAgo: number): Promise<void> {
  const place = PLACES[i % PLACES.length] as (typeof PLACES)[number];
  const actor = { userId, tenantId: TENANT, via: 'session' as const };
  for (const [n, d] of (DEVICE_MIX[i % DEVICE_MIX.length] as DeviceSeed[]).entries()) {
    clock.at(new Date(joinedAt.getTime() + n * 3_600_000));
    const report = { deviceKey: `showcase-${userId.slice(-12)}-${n}`, surface: d.surface, timezone: place.timezone, ...(d.tgPlatform ? { tgPlatform: d.tgPlatform } : {}) };
    const where = { country: place.country, city: place.city, timezone: place.timezone, ip: deviceIp(i, n), device: d.device, userAgent: d.userAgent };
    const { device } = await app.get(DEVICES).seen({ tenantId: TENANT, userId }, report, where);
    await app.get(SESSIONS).create({ tenantId: TENANT, userId, method: 'email-otp', place: where, deviceId: device.id, surface: d.surface });
  }
  for (let day = daysAgo; day >= 0; day -= 1 + (i % 3)) await app.get(ANALYTICS).track('auth.user.active', {}, actor, ago(day, i % 12));
  clock.reset();
  await backdate(app, userId, joinedAt, ago(i % 4, i % 9));
}

/**
 * Seeds the people, the oldest first. A person after the first six may come through the referral
 * link of an earlier person, which `inviteUrl` gives. Every fourth of them signs up from the IP of
 * the inviter, so the referral claim is held. Every ninth person ends blocked.
 */
export async function seedPeople(app: App, clock: ShowcaseClock, inviteUrl: (inviterId: string) => Promise<string>): Promise<Person[]> {
  const out: Person[] = [];
  for (const [i, name] of NAMES.entries()) {
    const daysAgo = 29 - Math.floor((i * 29) / (NAMES.length - 1));
    const joinedAt = ago(daysAgo, (i * 5) % 11);
    clock.at(joinedAt);
    const inviter = i >= 6 && i % 3 === 0 ? out[i % 6] : undefined;
    const url = inviter === undefined ? undefined : await inviteUrl(inviter.id);
    const visitorId = await visitor(app, DOORS[i % DOORS.length] as Record<string, unknown>, url);
    const place: Record<string, string> = inviter !== undefined && i % 4 === 0 ? { ip: deviceIp(i % 6, 0) } : {};
    const id = await signUp(app, visitorId, name, LOCALES[i % LOCALES.length] as string, joinedAt, place);
    await useApp(app, clock, id, i, joinedAt, daysAgo);
    if (i % 9 === 8) await app.get(USERS).setStatus(TENANT, id, 'blocked');
    out.push({ id, name, email: emailOf(name), joinedAt });
  }
  clock.reset();
  return out;
}
