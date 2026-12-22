/** @jsxImportSource react */
// The charts of a campaign: spend against earned with a dashed rule at the payback day, and leads
// per day as bars with the cost per lead as a line on a right axis, as the two have two units.
import { type ChartRow, StackedBars, TimeSeries } from '@launchwrighthq/console/react';
import type { ReactNode } from 'react';
import { campaignDay, usd } from './campaign-money.mts';
import { shows } from './figures.tsx';

export interface SpendEarnedProps {
  /** `earnedMinor` is absent while the viewer may not see what the partner earns. The chart then shows spend alone. */
  days: ReadonlyArray<{ day: string; spendMinor: number; earnedMinor?: number | undefined }>;
  paybackDay: string | null;
  height?: number;
}

/** The payback line over the chart: `Paid back Dec 8, day 19`, or `Not paid back yet`. */
export function paybackText(days: SpendEarnedProps['days'], paybackDay: string | null): string {
  if (paybackDay === null) return 'Not paid back yet';
  const at = days.findIndex((d) => d.day === paybackDay);
  return `Paid back ${campaignDay(paybackDay)}${at < 0 ? '' : `, day ${at + 1}`}`;
}

const day = (at: string | number): string => campaignDay(String(at));

/** Spend and earned to date per day, and a dashed rule on the day that earned passes spend. */
export function SpendEarnedChart({ days, paybackDay, height = 220 }: SpendEarnedProps): ReactNode {
<<<<<<< HEAD
  const earns = shows(days, 'earnedMinor');
  const rows: ChartRow[] = days.map((d) => ({ at: d.day, spend: d.spendMinor, earned: d.earnedMinor ?? null }));
  const domain = domainOf(rows, earns ? ['spend', 'earned'] : ['spend']);
  const at = paybackDay === null ? -1 : days.findIndex((d) => d.day === paybackDay);
  return (
    <ChartFrame
      label={earns ? 'Spend and earned' : 'Spend'}
      height={height}
      empty={rows.length === 0}
      axis={{ top: usd(domain.max), bottom: usd(domain.min), first: campaignDay(days[0]?.day ?? ''), last: campaignDay(days.at(-1)?.day ?? '') }}
      legend={<Legend items={[{ label: 'Spend', color: 1 }, ...(earns ? [{ label: 'Return', color: 2 }] : [])]} />}
    >
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={linePath(rows, 'spend', domain, W, height)} stroke={color(1)} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" data-series="spend" />
        {earns ? <path d={linePath(rows, 'earned', domain, W, height)} stroke={color(2)} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" data-series="earned" /> : null}
        {at >= 0 ? <line data-payback={paybackDay ?? ''} x1={xOf(at, rows.length)} x2={xOf(at, rows.length)} y1={0} y2={height} stroke="currentColor" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
    </ChartFrame>
=======
  const rows: ChartRow[] = days.map((d) => ({ at: d.day, spend: d.spendMinor, earned: d.earnedMinor }));
  return (
    <TimeSeries
      label="Spend and earned"
      rows={rows}
      series={[
        { key: 'spend', label: 'Spend' },
        { key: 'earned', label: 'Return' },
      ]}
      formatValue={usd}
      formatTime={day}
      height={height}
      {...(paybackDay === null ? {} : { mark: { at: paybackDay, label: 'Payback' } })}
    />
>>>>>>> main
  );
}

export interface LeadsCplProps {
  days: ReadonlyArray<{ day: string; leads: number; cplMinor: number | null }>;
  height?: number;
}

/** Leads per day as bars on the left axis and the cost per lead as a line on the right axis. */
export function LeadsCplChart({ days, height = 220 }: LeadsCplProps): ReactNode {
  const rows: ChartRow[] = days.map((d) => ({ at: d.day, leads: d.leads, cpl: d.cplMinor }));
  return (
    <StackedBars
      label="Leads and cost per lead, per day"
      rows={rows}
      series={[{ key: 'leads', label: 'Leads' }]}
      line={{ series: { key: 'cpl', label: 'CPL (right axis)' }, formatValue: usd }}
      formatTime={day}
      height={height}
    />
  );
}
