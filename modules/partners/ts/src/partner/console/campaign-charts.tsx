/** @jsxImportSource react */
// The charts of a campaign: spend against earned with a dashed rule at the payback day, and leads
// per day as bars with the cost per lead as a line on a right axis, as the two have two units.
import { ChartFrame, type ChartRow, domainOf, linePath } from '@launchwrighthq/console/react';
import type { ReactNode } from 'react';
import { campaignDay, usd } from './campaign-money.mts';
import { shows } from './figures.tsx';

const W = 600;

const yOf = (v: number, d: { min: number; max: number }, h: number): number => h - ((v - d.min) / (d.max - d.min)) * h;
const xOf = (i: number, n: number): number => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
const color = (n: number): string => `var(--lw-console-chart-${n})`;

function Legend({ items }: { items: ReadonlyArray<{ label: string; color: number }> }): ReactNode {
  return (
    <ul className="lw-console-legend">
      {items.map((s) => (
        <li key={s.label}>
          <span className="lw-partners-swatch" style={{ background: color(s.color) }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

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

/** Spend and earned to date per day, and a dashed rule on the day that earned passes spend. */
export function SpendEarnedChart({ days, paybackDay, height = 220 }: SpendEarnedProps): ReactNode {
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
  );
}

export interface LeadsCplProps {
  days: ReadonlyArray<{ day: string; leads: number; cplMinor: number | null }>;
  height?: number;
}

/** Leads per day as bars on the left axis and the cost per lead as a line on the right axis. */
export function LeadsCplChart({ days, height = 220 }: LeadsCplProps): ReactNode {
  const rows: ChartRow[] = days.map((d) => ({ at: d.day, leads: d.leads, cpl: d.cplMinor }));
  const leads = domainOf(rows, ['leads']);
  const cpl = domainOf(rows, ['cpl']);
  const slot = W / Math.max(1, rows.length);
  const line = rows.map((r, i) => (typeof r.cpl === 'number' ? `${i === 0 || rows[i - 1]?.cpl == null ? 'M' : 'L'}${(i + 0.5) * slot} ${yOf(r.cpl, cpl, height)}` : '')).join(' ');
  return (
    <ChartFrame
      label="Leads and cost per lead, per day"
      height={height}
      empty={rows.length === 0}
      axis={{ top: String(leads.max), bottom: '0', first: campaignDay(days[0]?.day ?? ''), last: campaignDay(days.at(-1)?.day ?? '') }}
      legend={<Legend items={[{ label: 'Leads', color: 1 }, { label: 'CPL (right axis)', color: 2 }]} />}
    >
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {rows.map((r, i) => {
          const v = typeof r.leads === 'number' ? r.leads : 0;
          const y = yOf(v, leads, height);
          return (
            <rect key={String(r.at)} x={i * slot + slot * 0.15} width={slot * 0.7} y={y} height={height - y} fill={color(1)}>
              <title>{`${campaignDay(String(r.at))}: ${v} leads, CPL ${usd(typeof r.cpl === 'number' ? r.cpl : null)}`}</title>
            </rect>
          );
        })}
        <path d={line} stroke={color(2)} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" data-series="cpl" />
      </svg>
      <span className="lw-console-chart-axis lw-partners-axis-right-top">{usd(cpl.max)}</span>
      <span className="lw-console-chart-axis lw-partners-axis-right-bottom">{usd(0)}</span>
    </ChartFrame>
  );
}
