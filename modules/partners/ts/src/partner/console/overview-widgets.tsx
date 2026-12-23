/** @jsxImportSource react */
// The widgets of the partner Overview. Each reads one part of `GET /overview` over its own range,
// so a slow part fails alone in its frame. Payouts reads the Settlements page and Payment totals
// the Payments page.
import { BarList, CounterGroup, DataGrid, Link, useConsole, usePoll, useWidgetData, type WidgetProps } from '@launchwrighthq/console/react';
import { StackedBars, TimeSeries } from '@launchwrighthq/console/react/charts';
import { BlockSkeleton, ChartSkeleton, EmptyState, ListSkeleton, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { OverviewView } from '../../http/overview.mts';
import type { SettlementsView } from '../../http/settlements.mts';
import { count, money, partnerRange, shortDay, shows, useOverviewPart } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';
import { termsLine } from './settlements-parts.tsx';

export const CHART_PLACEHOLDER = <ChartSkeleton kind="bars" height={240} />;
export const TILES_PLACEHOLDER = <BlockSkeleton height={88} />;
export const LIST_PLACEHOLDER = <ListSkeleton rows={6} />;

/** The counters of the tiles. A payment figure that the viewer may not see has no tile. */
const tilesOf = (data: OverviewView, link: boolean) => {
  const t = data.tiles;
  const p = data.prior;
  const cash = (n: number) => money(n, data.currency);
  return [
    { key: 'opens', label: 'Opens', value: t?.opens ?? null, prior: p?.opens ?? null },
    { key: 'newUsers', label: 'New users', value: t?.newUsers ?? null, prior: p?.newUsers ?? null },
    { key: 'goalMet', label: 'Goal met', value: t?.goalMet ?? null, prior: p?.goalMet ?? null },
    ...(t?.payingUsers === undefined ? [] : [{ key: 'payingUsers', label: 'Paying users', value: t.payingUsers, prior: p?.payingUsers ?? null }]),
    ...(link || t?.payments === undefined ? [] : [{ key: 'payments', label: 'Payments', value: t.payments, prior: p?.payments ?? null }]),
    ...(t?.revenueMinor === undefined ? [] : [{ key: 'revenue', label: 'Net revenue', value: t.revenueMinor, prior: p?.revenueMinor ?? null, format: cash }]),
  ];
};

/** `partner.tiles`: the counters of the range against the prior period. */
export function TilesWidget({ range }: WidgetProps): ReactNode {
  const data = useWidgetData(useOverviewPart('tiles', range));
  if (data === undefined) return TILES_PLACEHOLDER;
  return <CounterGroup label="Overview" range={partnerRange(range)} counters={tilesOf(data, false)} />;
}

/** `partner.payouts`: the terms, the balances and the earned sums; a member with `settlements.write` opens the request. */
export function PayoutsWidget({ range }: WidgetProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const query = { range: partnerRange(range), earnings: 'today' };
  const data = useWidgetData(usePoll((signal) => client.get<SettlementsView>(scope.path('/settlements'), query, signal), 60_000, { key: JSON.stringify(query) }));
  if (data === undefined) return TILES_PLACEHOLDER;
  const cash = (n: number) => money(n, data.terms.currency);
  return (
    <div className="lw-partners-tiles" role="group" aria-label="Payouts">
      <Tile label="Terms" value={termsLine(data.terms)} hint={data.terms.model === 'off' ? 'No payouts yet' : `each payment waits ${data.terms.payoutDays} days`} />
      <Tile label="Available" value={cash(data.balance.availableMinor)} hint={`Pending ${cash(data.balance.pendingMinor)}`}>
        {!scope.operator && data.canRequest ? <Link to="/settlements?request=1">Request</Link> : null}
      </Tile>
      <Tile label="Earned in range" value={cash(data.earned.inRangeMinor)} hint="net of refunds" />
      <Tile label="Total earned" value={cash(data.earned.totalMinor)} hint={`paid out ${cash(data.withdrawn.minor)}`} />
    </div>
  );
}

export function Tile({ label, value, hint, children }: { label: string; value: ReactNode; hint?: ReactNode; children?: ReactNode }): ReactNode {
  return (
    <section className="lw-partners-tile" aria-label={label}>
      <span className="lw-partners-tile-label">{label}</span>
      <span className="lw-partners-tile-value">{value}</span>
      {children}
      {hint !== undefined ? <small>{hint}</small> : null}
    </section>
  );
}

/** `partner.usersDaily`: new and returning users per UTC day. */
export function UsersDailyWidget({ range }: WidgetProps): ReactNode {
  const data = useWidgetData(useOverviewPart('active', range));
  if (data === undefined) return CHART_PLACEHOLDER;
  const rows = (data.active ?? []).map((d) => ({ at: d.day, new: d.new, returning: d.returning }));
  return (
    <StackedBars
      label="Users per UTC day"
      rows={rows}
      series={[
        { key: 'new', label: 'New' },
        { key: 'returning', label: 'Returning' },
      ]}
      formatTime={(at) => shortDay(String(at))}
    />
  );
}

/** `partner.conversion`: the steps of one funnel, each with its share of the first step. */
export function ConversionWidget({ range, link }: WidgetProps & { link?: string }): ReactNode {
  const data = useWidgetData(useOverviewPart('funnels', range, link));
  const [picked, setPicked] = useState<string | null>(null);
  if (data === undefined) return LIST_PLACEHOLDER;
  const funnels = data.funnels ?? [];
  const funnel = funnels.find((f) => f.name === picked) ?? funnels[0];
  if (funnel === undefined) return <EmptyState title="No funnel" />;
  const first = funnel.steps[0]?.people ?? 0;
  return (
    <>
      {funnels.length > 1 ? <ToggleGroup label="Funnel" value={funnel.name} onChange={setPicked} items={funnels.map((f) => ({ value: f.name, label: f.label }))} /> : null}
      <BarList label={`${funnel.label} funnel`} expanded rows={funnel.steps.map((s) => ({ key: s.key, label: s.label, value: s.people, share: first === 0 ? null : s.people / first }))} />
    </>
  );
}

/** `partner.daily`: by sign-up day, the users who registered, met a goal and paid first. */
export function DailyWidget({ range }: WidgetProps): ReactNode {
  const data = useWidgetData(useOverviewPart('daily', range));
  if (data === undefined) return CHART_PLACEHOLDER;
  const rows = (data.daily ?? []).map((d) => ({ at: d.day, registered: d.registered, goalMet: d.goalMet, paidFirst: d.paidFirst ?? null }));
  return (
    <TimeSeries
      label="Conversions per UTC day"
      rows={rows}
      series={[
        { key: 'registered', label: 'Registered' },
        { key: 'goalMet', label: 'Goal met' },
        ...(shows(data.daily, 'paidFirst') ? [{ key: 'paidFirst', label: 'Paid first' }] : []),
      ]}
      formatTime={(at) => shortDay(String(at))}
    />
  );
}

/** `partner.geo`: users by the country of the first device, or revenue for a viewer who sees payments. */
export function GeoWidget({ range }: WidgetProps): ReactNode {
  const data = useWidgetData(useOverviewPart('geo', range));
  const [picked, setPicked] = useState<'users' | 'revenue'>('users');
  if (data === undefined) return LIST_PLACEHOLDER;
  const rows = data.geo ?? [];
  const revenue = shows(rows, 'revenueMinor');
  const by = revenue ? picked : 'users';
  const value = (r: (typeof rows)[number]) => (by === 'users' ? r.users : (r.revenueMinor ?? 0));
  const total = rows.reduce((n, r) => n + value(r), 0);
  const bars = rows.map((r) => ({ key: r.country ?? 'unknown', label: r.country ?? 'Unknown', value: value(r), share: total === 0 ? null : value(r) / total })).sort((a, b) => b.value - a.value);
  return (
    <>
      {revenue ? (
        <ToggleGroup
          label="Geo by"
          value={by}
          onChange={(v) => setPicked(v === 'revenue' ? 'revenue' : 'users')}
          items={[
            { value: 'users', label: 'Users' },
            { value: 'revenue', label: 'Net revenue' },
          ]}
        />
      ) : null}
      <BarList label="Countries" rows={bars} formatValue={by === 'users' ? count : (n) => money(n, data.currency)} />
    </>
  );
}

/** `partner.payments`: net revenue per UTC day, and earned for a viewer with `settlements.read`; nothing while the viewer may not see payments. */
export function PaymentsWidget({ range }: WidgetProps): ReactNode {
  const data = useWidgetData(useOverviewPart('payments', range));
  if (data === undefined) return CHART_PLACEHOLDER;
  if (data.payments === undefined) return <EmptyState title="Payments are hidden" description="Your manager turns payment figures on." />;
  const share = data.payments.model === 'share' && data.payments.shareBp !== undefined ? `, revenue share ${data.payments.shareBp / 100}%` : '';
  const rows = data.payments.days.map((d) => ({ at: d.day, revenue: d.revenueMinor ?? null, earned: d.earnedMinor ?? null }));
  return (
    <TimeSeries
      label="Payments per UTC day"
      rows={rows}
      series={[
        { key: 'revenue', label: 'Net revenue' },
        ...(shows(data.payments.days, 'earnedMinor') ? [{ key: 'earned', label: `Earned${share}` }] : []),
      ]}
      formatValue={(n) => money(n, data.currency)}
      formatTime={(at) => shortDay(String(at))}
    />
  );
}

type ByLinkRow = NonNullable<OverviewView['links']>[number];

/** `partner.byLink`: one row per link with its figures. A row opens the link with `links.read`. */
export function ByLinkWidget({ range }: WidgetProps): ReactNode {
  const scope = usePartnerScope();
  const data = useWidgetData(useOverviewPart('links', range));
  if (data === undefined) return LIST_PLACEHOLDER;
  const open = scope.canRead('links.read') && !scope.operator;
  return (
    <DataGrid<ByLinkRow>
      id="partner-by-link"
      label="By link"
      plain
      rows={data.links ?? []}
      rowKey={(r) => r.id}
      emptyText="No links yet."
      columns={[
        { key: 'name', label: 'Link', grow: true, render: (r) => (open ? <Link to={`/links?open=${r.id}`}>{r.name}</Link> : r.name) },
        { key: 'opens', label: 'Opens', kind: 'number' },
        { key: 'newUsers', label: 'New users', kind: 'number' },
        ...(shows(data.links, 'paying') ? [{ key: 'paying', label: 'Paying', kind: 'number' as const }] : []),
        ...(shows(data.links, 'revenueMinor') ? [{ key: 'revenueMinor', label: 'Net revenue', render: (r: ByLinkRow) => money(r.revenueMinor ?? 0, data.currency) }] : []),
      ]}
    />
  );
}

/** `link.stat`: the counters and the link funnel of the picked link. */
export function LinkWidget({ range, filters }: WidgetProps): ReactNode {
  const link = filters.link ?? '';
  const data = useWidgetData(useOverviewPart('tiles', range, link === '' ? undefined : link));
  if (link === '') return <EmptyState title="Pick a link" description="Use the link select of this widget." />;
  if (data === undefined) return TILES_PLACEHOLDER;
  return (
    <>
      <CounterGroup label="Link" range={partnerRange(range)} counters={tilesOf(data, true)} />
      <ConversionWidget range={range} filters={filters} link={link} />
    </>
  );
}

/** `partner.paymentTotals`: the tiles of the Payments page over the range. */
export function PaymentTotalsWidget({ range }: WidgetProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const query = { range: partnerRange(range), page: 1, pageSize: 1 };
  const read = usePoll((signal) => client.get<{ tiles: { payments: number; payingUsers: number; renewals: number; amountMinor: number; refundedMinor: number; currency: string } }>(scope.path('/payments'), query, signal), 60_000, {
    key: JSON.stringify(query),
  });
  const data = useWidgetData(read);
  if (data === undefined) return TILES_PLACEHOLDER;
  const t = data.tiles;
  return (
    <div className="lw-partners-tiles" role="group" aria-label="Payment totals">
      <Tile label="Net revenue" value={money(t.amountMinor, t.currency)} />
      <Tile label="Refunded" value={money(t.refundedMinor, t.currency)} />
      <Tile label="Payments" value={count(t.payments)} />
      <Tile label="Renewals" value={count(t.renewals)} />
      <Tile label="Paying users" value={count(t.payingUsers)} />
    </div>
  );
}
