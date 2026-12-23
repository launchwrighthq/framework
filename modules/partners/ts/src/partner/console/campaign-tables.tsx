/** @jsxImportSource react */
// The tables of one campaign page: the funnels with the spend over each step, the figures by link
// and by lead day with their totals, and the network figures of an imported campaign. The
// operator tables add an Our net column.
import { StatStrip } from '@launchwrighthq/console/react';
import { ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { CampaignPageView } from '../../http/campaign-page.mts';
import { campaignDay, percentBp, usd } from './campaign-money.mts';
import { count, shows } from './figures.tsx';

const share = (part: number, whole: number): string => (whole === 0 ? '-' : `${((part / whole) * 100).toFixed(1)}%`);
const per = (minor: number, n: number): number | null => (n === 0 ? null : Math.round(minor / n));

function Table({ label, head, rows, total }: { label: string; head: readonly string[]; rows: ReadonlyArray<{ key: string; cells: ReactNode[] }>; total: ReactNode[] | null }): ReactNode {
  return (
    <table className="lw-partners-table" aria-label={label}>
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={h} className={i === 0 ? undefined : 'lw-partners-num'}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            {r.cells.map((c, i) => (
              <td key={i} className={i === 0 ? undefined : 'lw-partners-num'}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {total !== null && rows.length > 0 ? (
        <tfoot>
          <tr>
            {total.map((c, i) => (
              <td key={i} className={i === 0 ? undefined : 'lw-partners-num'}>
                {c}
              </td>
            ))}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}

/** The funnels over the links and the days of the campaign, each step with the spend per person. */
export function CampaignFunnels({ funnels }: { funnels: CampaignPageView['funnels'] }): ReactNode {
  const [picked, setPicked] = useState<string | null>(null);
  const funnel = funnels.find((f) => f.name === picked) ?? funnels[0];
  if (funnel === undefined) return null;
  const first = funnel.steps[0]?.people ?? 0;
  return (
    <>
      {funnels.length > 1 ? <ToggleGroup label="Funnel" value={funnel.name} onChange={setPicked} items={funnels.map((f) => ({ value: f.name, label: f.label }))} /> : null}
      <Table
        label={`${funnel.label} funnel`}
        head={['Step', 'People', 'Share', 'Spend each']}
        rows={funnel.steps.map((s) => ({ key: s.key, cells: [s.label, count(s.people), share(s.people, first), s.spendPerPersonMinor === null ? '-' : `${usd(s.spendPerPersonMinor)} each`] }))}
        total={null}
      />
    </>
  );
}

/** One column of a figures table: its head, the cell of a row and the cell of the totals. */
interface FigureColumn<R> {
  head: string;
  cell: (r: R) => ReactNode;
  total: ReactNode;
}

function FigureTable<R>({ label, rows, keyOf, columns }: { label: string; rows: readonly R[]; keyOf: (r: R) => string; columns: ReadonlyArray<FigureColumn<R>> }): ReactNode {
  return <Table label={label} head={columns.map((c) => c.head)} rows={rows.map((r) => ({ key: keyOf(r), cells: columns.map((c) => c.cell(r)) }))} total={columns.map((c) => c.total)} />;
}

const sumOf = <R,>(rows: readonly R[], pick: (r: R) => number | undefined): number => rows.reduce((n, r) => n + (pick(r) ?? 0), 0);

type LinkFigures = CampaignPageView['byLink'][number];

/** The figures by link. A figure that the viewer may not see has no column. */
export function ByLinkTable({ rows, operator }: { rows: CampaignPageView['byLink']; operator: boolean }): ReactNode {
  const leads = sumOf(rows, (r) => r.leads);
  const paying = sumOf(rows, (r) => r.paying);
  const earned = sumOf(rows, (r) => r.earnedMinor);
  const paid = shows(rows, 'paying');
  const earns = shows(rows, 'earnedMinor');
  const columns: Array<FigureColumn<LinkFigures>> = [
    { head: 'Link', cell: (r) => `c${r.code} ${r.name}`, total: 'Total' },
    { head: 'Leads', cell: (r) => count(r.leads), total: count(leads) },
    { head: 'Share', cell: (r) => share(r.leads, leads), total: share(leads, leads) },
  ];
  if (paid) {
    columns.push({ head: 'Paying', cell: (r) => count(r.paying ?? 0), total: count(paying) }, { head: 'Paying of leads', cell: (r) => share(r.paying ?? 0, r.leads), total: share(paying, leads) });
  }
  if (earns) columns.push({ head: 'Return', cell: (r) => usd(r.earnedMinor ?? 0), total: usd(earned) }, { head: 'LTV', cell: (r) => usd(r.ltvMinor ?? null), total: usd(per(earned, leads)) });
  if (paid && earns) columns.push({ head: 'Per payer', cell: (r) => usd(per(r.earnedMinor ?? 0, r.paying ?? 0)), total: usd(per(earned, paying)) });
  if (operator) columns.push({ head: 'Our net', cell: (r) => usd(r.ourNetMinor ?? 0), total: usd(sumOf(rows, (r) => r.ourNetMinor)) });
  return <FigureTable label="By link" rows={rows} keyOf={(r) => r.id} columns={columns} />;
}

type DayFigures = CampaignPageView['leadDays'][number];

const roas = (earned: number, spend: number): string => (spend === 0 ? '-' : percentBp(Math.round((earned / spend) * 10_000)));

/** The figures by lead day. A figure that the viewer may not see has no column. */
export function LeadDayTable({ rows, operator }: { rows: CampaignPageView['leadDays']; operator: boolean }): ReactNode {
  const spend = sumOf(rows, (r) => r.spendMinor);
  const leads = sumOf(rows, (r) => r.leads);
  const paying = sumOf(rows, (r) => r.paying);
  const earned = sumOf(rows, (r) => r.earnedMinor);
  const columns: Array<FigureColumn<DayFigures>> = [
    { head: 'Lead day', cell: (r) => campaignDay(r.day), total: 'Total' },
    { head: 'Spend', cell: (r) => usd(r.spendMinor), total: usd(spend) },
    { head: 'Leads', cell: (r) => count(r.leads), total: count(leads) },
    { head: 'CPL', cell: (r) => usd(r.cplMinor), total: usd(per(spend, leads)) },
  ];
  if (shows(rows, 'paying')) columns.push({ head: 'Paying', cell: (r) => count(r.paying ?? 0), total: count(paying) }, { head: 'CAC', cell: (r) => usd(r.cacMinor ?? null), total: usd(per(spend, paying)) });
  if (shows(rows, 'earnedMinor')) {
    columns.push(
      { head: 'Return to date', cell: (r) => usd(r.earnedMinor ?? 0), total: usd(earned) },
      { head: 'ROAS', cell: (r) => roas(r.earnedMinor ?? 0, r.spendMinor), total: roas(earned, spend) },
      { head: 'LTV', cell: (r) => usd(r.ltvMinor ?? null), total: usd(per(earned, leads)) },
    );
  }
  if (operator) columns.push({ head: 'Our net', cell: (r) => usd(r.ourNetMinor ?? 0), total: usd(sumOf(rows, (r) => r.ourNetMinor)) });
  return <FigureTable label="By lead day" rows={rows} keyOf={(r) => r.day} columns={columns} />;
}

/** Impressions, clicks, CTR, CPC, CPM and click to lead of an imported campaign. */
export function NetworkStrip({ network }: { network: NonNullable<CampaignPageView['network']> }): ReactNode {
  return (
    <StatStrip
      label="Network"
      cells={[
        { key: 'impressions', label: 'Impressions', value: count(network.impressions) },
        { key: 'clicks', label: 'Clicks', value: count(network.clicks) },
        { key: 'ctr', label: 'CTR', value: percentBp(network.ctrBp) },
        { key: 'cpc', label: 'CPC', value: usd(network.cpcMinor) },
        { key: 'cpm', label: 'CPM', value: usd(network.cpmMinor) },
        { key: 'clickToLead', label: 'Click to lead', value: percentBp(network.clickToLeadBp) },
      ]}
    />
  );
}
