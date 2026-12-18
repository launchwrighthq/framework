// The user figures of the users page and the dashboard: users online now, every user, and the new
// users of the last 7 days against the 7 days before. Each figure reads only when its module is
// installed and the operator holds its leaf; the new users come from the `audience` module.
import { Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type ChartSeries, StackedBars, StatStrip, type StatStripCell } from '../../react/services/charts.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { type Poll, usePoll } from '../../react/services/data.mts';
import { useListTotals } from './list-totals.mts';

/** The fields of the acquisition answer of `audience` that the figures read. */
export interface AcquisitionView {
  total: number;
  rows: ReadonlyArray<{ key: string; value: number }>;
  buckets: ReadonlyArray<{ at: string; values: Readonly<Record<string, number>> }>;
}

/** The query of the 30-day daily acquisition read. */
const ACQUISITION_QUERY = { by: 'source', mode: 'new', range: '30d' } as const;
const WEEK_DAYS = 7;

/** The new users of the last 7 daily buckets and of the 7 before. `prior` is null when the buckets do not reach back 14 days. */
export function newUserWeeks(buckets: AcquisitionView['buckets']): { current: number; prior: number | null } {
  const sum = (part: AcquisitionView['buckets']): number => part.reduce((n, b) => n + Object.values(b.values).reduce((m, v) => m + v, 0), 0);
  const current = sum(buckets.slice(-WEEK_DAYS));
  const prior = buckets.length >= 2 * WEEK_DAYS ? sum(buckets.slice(-2 * WEEK_DAYS, -WEEK_DAYS)) : null;
  return { current, prior };
}

/** The 30-day acquisition read, or a skipped poll without `audience`. */
export function useNewUsers(): Poll<AcquisitionView> & { on: boolean } {
  const { client, can, me } = useConsole();
  const on = me.modules.includes('audience') && can('audience.read');
  const poll = usePoll((signal) => client.get<AcquisitionView>('/audience/acquisition', ACQUISITION_QUERY, signal), null, { skip: !on, cacheKey: 'audience.acquisition:new:30d' });
  return { ...poll, on };
}

/** The online count, or a skipped poll without `analytics`. */
export function useOnlineCount(intervalMs: number): Poll<{ count: number }> & { on: boolean } {
  const { client, can, me } = useConsole();
  const on = me.modules.includes('analytics') && can('console.analytics.read');
  const poll = usePoll((signal) => client.get<{ count: number }>('/online', undefined, signal), intervalMs, { skip: !on, cacheKey: 'online.rows' });
  return { ...poll, on };
}

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);

/** The stat strip of the users: online now, every user and the new users of the week with the change. */
export function UserFigures({ label = 'Users now', extra = [] }: { label?: string; extra?: readonly StatStripCell[] }): ReactNode {
  const { can, me } = useConsole();
  const online = useOnlineCount(15_000);
  const usersOn = me.modules.includes('auth') && can('users.read');
  const totals = useListTotals(usersOn ? '/users' : '', 'q', usersOn ? [''] : [], 60_000);
  const fresh = useNewUsers();
  const week = fresh.data === undefined ? null : newUserWeeks(fresh.data.buckets);
  const cells: StatStripCell[] = [
    ...(online.on ? [{ key: 'online', label: 'Online now', value: online.data === undefined ? '-' : count(online.data.count), hint: 'Heartbeat in the last 5 minutes', loading: online.data === undefined && online.error === null }] : []),
    ...(usersOn ? [{ key: 'total', label: 'Every user', value: totals.data?.[''] === undefined ? '-' : count(totals.data['']), loading: totals.data === undefined && totals.error === null }] : []),
    ...(fresh.on
      ? [
          {
            key: 'new',
            label: 'New, last 7 days',
            value: week === null ? '-' : count(week.current),
            hint: fresh.data === undefined ? undefined : `${count(fresh.data.total)} in 30 days`,
            ...(week !== null && week.prior !== null ? { delta: { current: week.current, prior: week.prior } } : {}),
            loading: fresh.data === undefined && fresh.error === null,
          },
        ]
      : []),
    ...extra,
  ];
  if (cells.length === 0) return null;
  return <StatStrip label={label} cells={cells} />;
}

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** The bars of the new users per day, one segment per source. */
export function NewUsersBars({ data }: { data: AcquisitionView | undefined }): ReactNode {
  const series: ChartSeries[] = (data?.rows ?? []).map((r) => ({ key: r.key, label: r.key }));
  const rows = (data?.buckets ?? []).map((b) => ({ at: b.at, ...b.values }));
  return <StackedBars label="New users per day by source" rows={rows} series={series} loading={data === undefined} formatTime={(at) => DAY.format(new Date(at))} ticks={{ y: 4, x: 5 }} />;
}

/** The new users per day of the last 30 days in a card. Nothing without `audience`. */
export function NewUsersChart(): ReactNode {
  const fresh = useNewUsers();
  if (!fresh.on) return null;
  return (
    <Card title="New users" description="Per day by source, last 30 days" className="lw-console-chart-card">
      {fresh.error !== null && fresh.data === undefined ? <p role="alert">The new users did not load: {fresh.error.message}</p> : <NewUsersBars data={fresh.data} />}
    </Card>
  );
}
