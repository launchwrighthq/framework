// The Devices card: distinct users seen in a range per surface group and OS. A user counts once
// per group and OS, so a user on two surfaces counts twice.
import { devices } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import type { RangeWindow } from './ranges.mts';

export const DEVICE_GROUPS = ['telegram', 'pwa', 'web'] as const;
export type DeviceGroup = (typeof DEVICE_GROUPS)[number];
/** The OS rows of each group, in the order of the card. */
export const DEVICE_ROWS: Record<DeviceGroup, readonly string[]> = {
  telegram: ['ios', 'android', 'desktop', 'web', 'other'],
  pwa: ['ios', 'android', 'desktop', 'other'],
  web: ['desktop', 'android', 'ios', 'other'],
};

/** Per tenant, per group, per OS: distinct users. */
export type DeviceCounts = Record<string, Record<string, Record<string, number>>>;

export interface DeviceFigures {
  groups: Array<{ group: DeviceGroup; total: number; rows: Array<{ os: string; users: number }> }>;
}

const GROUP = sql`case surface when 'miniapp' then 'telegram' when 'pwa' then 'pwa' else 'web' end`;
const BROWSER_OS = sql`case
  when os in ('iOS', 'iPadOS') then 'ios'
  when os = 'Android' then 'android'
  when form = 'desktop' or os in ('Windows', 'macOS', 'Linux', 'ChromeOS') then 'desktop'
  else 'other' end`;
const TELEGRAM_OS = sql`case
  when tg_platform = 'ios' then 'ios'
  when tg_platform in ('android', 'android_x') then 'android'
  when tg_platform in ('tdesktop', 'macos', 'unigram') then 'desktop'
  when tg_platform in ('web', 'weba', 'webk', 'webz') then 'web'
  else 'other' end`;

/** The counts of every tenant, for a snapshot. A device counts when it was seen in the window. */
export async function deviceCounts(db: Db, window: Pick<RangeWindow, 'from' | 'to'>): Promise<DeviceCounts> {
  const result = await db.execute(sql`
    select tenant_id::text as tenant, ${GROUP} as grp, case when surface = 'miniapp' then ${TELEGRAM_OS} else ${BROWSER_OS} end as os,
      count(distinct user_id)::int as n
    from ${devices}
    where user_id is not null and forgotten_at is null and surface in ('miniapp', 'pwa', 'browser')
      and last_seen_at >= ${window.from} and first_seen_at < ${window.to}
    group by 1, 2, 3`);
  const out: DeviceCounts = {};
  for (const r of (result as unknown as { rows: Array<{ tenant: string; grp: string; os: string; n: number }> }).rows) {
    const tenant = (out[r.tenant] ??= {});
    const group = (tenant[r.grp] ??= {});
    group[r.os] = Number(r.n);
  }
  return out;
}

/** The card figures of `tenantIds` from the counts of every tenant. */
export function deviceFigures(counts: DeviceCounts, tenantIds: readonly string[]): DeviceFigures {
  return {
    groups: DEVICE_GROUPS.map((group) => {
      const rows = DEVICE_ROWS[group].map((os) => ({ os, users: tenantIds.reduce((n, t) => n + (counts[t]?.[group]?.[os] ?? 0), 0) }));
      return { group, total: rows.reduce((n, r) => n + r.users, 0), rows };
    }),
  };
}
