/** @jsxImportSource react */
// The charts of a campaign: spend against earned with a dashed rule at the payback day, and leads
// per day as bars with the cost per lead as a line on a right axis, as the two have two units.
import { type ChartRow, StackedBars, TimeSeries } from '@launchwrighthq/console/react/charts';
import type { ReactNode } from 'react';
import { campaignDay, usd } from './campaign-money.mts';

export interface SpendEarnedProps {
  days: ReadonlyArray<{ day: string; spendMinor: number; earnedMinor: number }>;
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
