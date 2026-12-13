// `lw db seed audience-volume`: 50 000 end users over 90 days for a volume reading of the Audience
// page. Each user has the visitor it became with a first touch, an acquisition record, one or two
// devices, Telegram and web push rows for some, and active days. Set-based SQL writes each batch.
// The raw SQL names the tables by their default names; the Db renames them under a table map.
import { DEFAULT_TENANT_ID, type Db, type Seed, sql } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { SQL } from 'drizzle-orm';

const DAY_S = 86_400;

export interface VolumeOptions {
  users: number;
  days: number;
  now: Date;
  /** The users of one batch: one statement per table. */
  batch?: number;
}

export interface VolumeDoor {
  touch: Record<string, unknown>;
  referral: Record<string, unknown> | null;
  /** The answer of the framework source rules for this door, checked by the volume test. */
  source: string;
  channel: string;
  rule: string;
}

/** The first touches, picked by `i % 10`, so direct and search are the largest. */
export const VOLUME_DOORS: VolumeDoor[] = [
  { touch: { referrer: 'https://www.google.com/' }, referral: null, source: 'search', channel: 'google', rule: 'search-referrer' },
  { touch: { referrer: 'https://www.google.com/' }, referral: null, source: 'search', channel: 'google', rule: 'search-referrer' },
  { touch: { referrer: 'https://www.bing.com/' }, referral: null, source: 'search', channel: 'bing', rule: 'search-referrer' },
  { touch: { referrer: 'https://t.co/abc', utm: { utm_source: 'x', utm_medium: 'social' } }, referral: null, source: 'social', channel: 'x', rule: 'utm-social' },
  { touch: { referrer: 'https://www.facebook.com/' }, referral: null, source: 'social', channel: 'facebook', rule: 'social-referrer' },
  { touch: { utm: { utm_source: 'newsletter', utm_medium: 'email' } }, referral: null, source: 'email', channel: 'newsletter', rule: 'utm-email' },
  { touch: { referrer: 'https://news.example.org/post' }, referral: null, source: 'websites', channel: 'example.org', rule: 'referrer' },
  { touch: {}, referral: { inviterId: 'volume-inviter' }, source: 'invite', channel: 'invite', rule: 'invite' },
  { touch: {}, referral: null, source: 'direct', channel: 'direct', rule: 'direct' },
  { touch: {}, referral: null, source: 'direct', channel: 'direct', rule: 'direct' },
];

/** The device sets, picked by `(i / 10) % 6`. `os` takes the spelling of the auth user agent parser. */
const MIXES: Array<Array<{ surface: string; os: string; form: string; tg: string | null }>> = [
  [{ surface: 'browser', os: 'Windows', form: 'desktop', tg: null }],
  [{ surface: 'pwa', os: 'Android', form: 'phone', tg: null }],
  [
    { surface: 'miniapp', os: 'iOS', form: 'phone', tg: 'ios' },
    { surface: 'browser', os: 'macOS', form: 'desktop', tg: null },
  ],
  [{ surface: 'browser', os: 'iOS', form: 'phone', tg: null }],
  [{ surface: 'miniapp', os: 'Android', form: 'phone', tg: 'android' }],
  [{ surface: 'browser', os: 'Linux', form: 'desktop', tg: null }],
];

/** The country of the first device, picked by `(i * 13) % 12`. An empty value leaves the place empty. */
const COUNTRIES = ['US', 'DE', 'BR', 'IN', 'RU', 'GB', 'FR', 'ID', 'MX', 'TR', 'ES', ''];
const SEO_ENGINES = ['google', 'bing', 'yandex'];
const SEO_QUERIES = 200;
const SEO_PAGES = 150;
/** The bot id of the playground test bot token. */
const BOT_ID = 424_242;
const SEEDED = [
  'auth_users',
  'auth_visitors',
  'auth_devices',
  'audience_acquisitions',
  'telegram_users',
  'notify_subscriptions',
  'notify_push_prompts',
  'analytics_events',
  'audience_seo_queries',
  'audience_seo_pages',
];

const list = (values: readonly string[]): SQL =>
  sql`array[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::text[]`;

const doors = sql`d(k, touch, referral, source, channel, rule) as (values ${sql.join(
  VOLUME_DOORS.map((d, k) => sql`(${k}::int, ${JSON.stringify(d.touch)}::jsonb, ${d.referral === null ? null : JSON.stringify(d.referral)}::jsonb, ${d.source}::text, ${d.channel}::text, ${d.rule}::text)`),
  sql`, `,
)})`;

const mixes = sql`m(k, n, surface, os, form, tg) as (values ${sql.join(
  MIXES.flatMap((set, k) => set.map((d, n) => sql`(${k}::int, ${n}::int, ${d.surface}::text, ${d.os}::text, ${d.form}::text, ${d.tg}::text)`)),
  sql`, `,
)})`;

/**
 * Users `[from, to)`: ids from `md5`, so each statement of a batch finds the same user. `at` is
 * the creation time, spread over `days`; `seen` is the last time the user was seen.
 */
function people(from: number, to: number, o: VolumeOptions): SQL {
  const now = sql`${o.now.toISOString()}::timestamptz`;
  return sql`p as (select i, md5('audience-volume-u-' || i)::uuid as uid, md5('audience-volume-v-' || i)::uuid as vid, at, i % ${VOLUME_DOORS.length}::int as door, (i / 10) % ${MIXES.length}::int as mix,
      case when i % 10 = 0 then greatest(at, ${now} - (i % 3) * interval '1 day') else least(${now}, at + (i % 20) * interval '1 day') end as seen
    from (select i, ${now} - ((i::bigint * 7919) % ${o.days * DAY_S}::bigint) * interval '1 second' as at from generate_series(${from}::int, ${to - 1}::int) as i) s)`;
}

function batchStatements(from: number, to: number, o: VolumeOptions): SQL[] {
  const p = people(from, to, o);
  const tenant = sql`${DEFAULT_TENANT_ID}::uuid`;
  const now = sql`${o.now.toISOString()}::timestamptz`;
  return [
    sql`with ${p} insert into auth_users (id, tenant_id, email, display_name, locale, status, last_seen_at, created_at, updated_at)
      select uid, ${tenant}, case when i % 5 <> 0 then 'volume-' || i || '@playground.test' end, 'Volume ' || i, (${list(['en', 'ru', 'pt-BR'])})[1 + i % 3], 'active', seen, at, at from p`,
    sql`with ${p}, ${doors} insert into auth_visitors (id, tenant_id, cookie_hash, user_id, first_touch, referral, created_at, last_seen_at, attached_at)
      select vid, ${tenant}, 'audience-volume-' || i, uid, d.touch, d.referral, at, seen, at from p join d on d.k = p.door`,
    sql`with ${p}, ${doors}, ${mixes} insert into audience_acquisitions (tenant_id, user_id, source, channel, rule, surface, utm_source, utm_medium, referrer_host, created_at)
      select ${tenant}, uid, d.source, d.channel, d.rule, m.surface, d.touch->'utm'->>'utm_source', d.touch->'utm'->>'utm_medium', substring(d.touch->>'referrer' from '^https?://([^/]+)'), at
      from p join d on d.k = p.door join m on m.k = p.mix and m.n = 0`,
    sql`with ${p}, ${mixes} insert into auth_devices (id, tenant_id, user_id, visitor_id, device_key, surface, os, form, tg_platform, first_place, first_seen_at, last_seen_at)
      select md5('audience-volume-d-' || i || '-' || m.n)::uuid, ${tenant}, uid, vid, 'audience-volume-' || i || '-' || m.n, m.surface, m.os, m.form, m.tg,
        case when c.country = '' then '{}'::jsonb else jsonb_build_object('country', c.country) end, at + m.n * interval '1 hour', seen
      from p join m on m.k = p.mix cross join lateral (select (${list(COUNTRIES)})[1 + (p.i * 13) % ${COUNTRIES.length}::int] as country) c`,
    sql`with ${p}, ${mixes} insert into telegram_users (tenant_id, bot_id, tg_user_id, chat_id, user_id, locale, write_access_at, write_access_source, blocked_at, created_at, updated_at)
      select ${tenant}, ${BOT_ID}::bigint, 7000000000 + i, 7000000000 + i, uid::text, (${list(['en', 'ru', 'pt-BR', 'uk'])})[1 + i % 4],
        case when i % 4 <> 0 then at end, case when i % 4 <> 0 then (${list(['message', 'write_access_allowed', 'miniapp'])})[1 + i % 3] end, case when i % 17 = 0 then seen end, at, at
      from p join m on m.k = p.mix and m.n = 0 where m.surface = 'miniapp'`,
    sql`with ${p}, ${mixes} insert into notify_subscriptions (tenant_id, user_id, visitor_id, device_id, channel, address, keys, created_at)
      select ${tenant}, uid::text, vid, md5('audience-volume-d-' || i || '-' || m.n)::uuid, 'webpush', 'https://push.playground.test/volume/' || i || '-' || m.n, '{"p256dh":"volume","auth":"volume"}'::jsonb, seen
      from p join m on m.k = p.mix where m.surface = 'pwa' or (m.surface = 'browser' and i % 4 = 0)`,
    sql`with ${p}, ${mixes} insert into notify_push_prompts (tenant_id, device_id, user_id, visitor_id, outcome, asked_at, answered_at, updated_at)
      select ${tenant}, md5('audience-volume-d-' || i || '-' || m.n)::uuid, uid::text, vid, (${list(['asked', 'granted', 'denied'])})[1 + (i / 3) % 3], at, case when (i / 3) % 3 <> 0 then at end, at
      from p join m on m.k = p.mix where m.surface in ('pwa', 'browser') and i % 3 = 0`,
    // One active day per user and UTC day: the creation day, then days that thin out with age; every tenth user stays.
    sql`with ${p} insert into analytics_events (tenant_id, name, actor_id, props, at)
      select ${tenant}, 'auth.user.active', uid::text, '{}'::jsonb, e.at
      from p cross join lateral generate_series(0, floor(extract(epoch from (${now} - p.at)) / ${DAY_S})::int) as d
        cross join lateral (select case when d = 0 then p.at else date_trunc('day', p.at, 'UTC') + d * interval '1 day' + (p.i % 1440) * interval '1 minute' end as at) e
      where e.at < ${now} and (d = 0 or ((p.i::bigint * 2654435761 + d * 97531) % 1000) < 1000 * (0.35 * exp(-d / 12.0) + case when p.i % 10 = 0 then 0.3 else 0.03 end))`,
  ];
}

/** Search console rows: `SEO_QUERIES` queries and `SEO_PAGES` pages per engine and day. */
function seoStatements(o: VolumeOptions): SQL[] {
  const grid = sql`generate_series(1, ${o.days}::int) as d cross join unnest(${list(SEO_ENGINES)}) as e(engine)`;
  const day = sql`(${o.now.toISOString()}::timestamptz at time zone 'UTC')::date - d`;
  const figures = (n: string) => sql`cross join lateral (select ((${sql.raw(n)} * 7 + d * 3) % 50) + 1 as clicks, (((${sql.raw(n)} * 7 + d * 3) % 50) + 1) * 20 as impressions, 1 + ${sql.raw(n)} % 30 as position) f`;
  return [
    sql`insert into audience_seo_queries (tenant_id, engine, day, query, clicks, impressions, position_sum)
      select ${DEFAULT_TENANT_ID}::uuid, e.engine, ${day}, 'volume query ' || q, f.clicks, f.impressions, f.impressions * f.position
      from ${grid} cross join generate_series(1, ${SEO_QUERIES}::int) as q ${figures('q')}`,
    sql`insert into audience_seo_pages (tenant_id, engine, day, url, clicks, impressions, position_sum)
      select ${DEFAULT_TENANT_ID}::uuid, e.engine, ${day}, case when g % 2 = 0 then 'https://playground.test/notes/' || md5('volume-note-' || g)::uuid else 'https://playground.test/page-' || g end, f.clicks, f.impressions, f.impressions * f.position
      from ${grid} cross join generate_series(1, ${SEO_PAGES}::int) as g ${figures('g')}`,
  ];
}

/** Writes the volume in batches. Throws `app.seed.audience_volume` when the users of the seed exist already. */
export async function seedAudienceVolume(db: Db, o: VolumeOptions): Promise<void> {
  const first = await db.execute(sql`select 1 from auth_users where id = md5('audience-volume-u-0')::uuid`);
  if ((first as unknown as { rows: unknown[] }).rows.length > 0) {
    throw new LaunchwrightError('app.seed.audience_volume', 'The audience volume users exist already. Run lw db reset first.');
  }
  const batch = o.batch ?? 5_000;
  for (let from = 0; from < o.users; from += batch) {
    for (const statement of batchStatements(from, Math.min(o.users, from + batch), o)) await db.execute(statement);
  }
  for (const statement of seoStatements(o)) await db.execute(statement);
  // Autovacuum analyzes a table after a bulk write like this one; do it now, so a reading right
  // after the seed meets the plans of a running database, not the plans of empty statistics.
  await db.execute(sql`analyze ${sql.raw(SEEDED.join(', '))}`);
}

const seed: Seed = async ({ db, out }) => {
  const o = { users: 50_000, days: 90, now: new Date() };
  await seedAudienceVolume(db, o);
  out(`seeded ${o.users} audience users over ${o.days} days with devices, active days and search console rows`);
};

export default seed;
