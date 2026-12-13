// `lw db seed audience`: end users of the last 40 days for the Audience page. Each user has the
// visitor it became, with a first touch, and one or two devices. Run `lw audience backfill` after
// it: the backfill classifies each user with the source rules of the config.
import { devices, type FirstTouch, users, visitors } from '@launchwrighthq/auth/schema';
import { DEFAULT_TENANT_ID, type Seed } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';

const DAY_MS = 86_400_000;
/** The users of the seed. Each one takes the next door, locale and device mix in turn. */
const USERS = 40;

interface Door {
  touch: FirstTouch & Record<string, unknown>;
  referral?: Record<string, unknown>;
}

/** The first touches, one per framework rule that a web visitor can meet, and the product rule `note-share`. */
const DOORS: Door[] = [
  { touch: { referrer: 'https://www.google.com/' } },
  { touch: { referrer: 'https://www.bing.com/' } },
  { touch: { referrer: 'https://t.co/abc', utm: { utm_source: 'x', utm_medium: 'social' } } },
  { touch: { utm: { utm_source: 'note-share', utm_medium: 'telegram' } } },
  { touch: { utm: { utm_source: 'newsletter', utm_medium: 'email' } } },
  { touch: { referrer: 'https://news.example.org/post' } },
  { touch: {}, referral: { inviterId: 'seed-inviter' } },
  { touch: {} },
];

const LOCALES = ['en', 'ru', 'pt-BR'];

type DeviceSeed = { surface: string; os: string; form: string; tgPlatform?: string; country: string };

/** `os` takes the spelling of the auth user agent parser, which the device figures read. */
const DEVICE_MIX: DeviceSeed[][] = [
  [{ surface: 'browser', os: 'Windows', form: 'desktop', country: 'DE' }],
  [{ surface: 'pwa', os: 'Android', form: 'phone', country: 'US' }],
  [
    { surface: 'miniapp', os: 'iOS', form: 'phone', tgPlatform: 'ios', country: 'BR' },
    { surface: 'browser', os: 'macOS', form: 'desktop', country: 'BR' },
  ],
];

const seed: Seed = async ({ db, out }) => {
  const now = Date.now();
  for (let i = 0; i < USERS; i += 1) {
    const at = new Date(now - (i % 40) * DAY_MS - (i % 7) * 3_600_000);
    const door = DOORS[i % DOORS.length] as Door;
    const [user] = await db
      .insert(users)
      .values({ tenantId: DEFAULT_TENANT_ID, displayName: `Audience ${i + 1}`, locale: LOCALES[i % LOCALES.length] as string, createdAt: at, updatedAt: at, lastSeenAt: at })
      .returning({ id: users.id });
    if (user === undefined) throw new LaunchwrightError('app.seed.audience', `users.insert returned no row for seed user ${i + 1}`);
    const [visitor] = await db
      .insert(visitors)
      .values({ tenantId: DEFAULT_TENANT_ID, cookieHash: `seed-audience-${user.id}`, userId: user.id, firstTouch: door.touch, referral: door.referral ?? null, createdAt: at, lastSeenAt: at, attachedAt: at })
      .returning({ id: visitors.id });
    for (const [n, d] of (DEVICE_MIX[i % DEVICE_MIX.length] as DeviceSeed[]).entries()) {
      await db.insert(devices).values({
        tenantId: DEFAULT_TENANT_ID,
        userId: user.id,
        visitorId: visitor?.id ?? null,
        deviceKey: `seed-audience-${user.id}-${n}`,
        surface: d.surface,
        os: d.os,
        form: d.form,
        tgPlatform: d.tgPlatform ?? null,
        firstPlace: { country: d.country },
        firstSeenAt: new Date(at.getTime() + n),
        lastSeenAt: at,
      });
    }
  }
  out(`seeded ${USERS} audience users; run lw audience backfill to classify them`);
};

export default seed;
