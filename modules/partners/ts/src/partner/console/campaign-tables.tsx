/** @jsxImportSource react */
// The tables of one campaign page: the funnels with the spend over each step, the figures by link
// and by lead day with their totals, and the network figures of an imported campaign. The
// operator tables add an Our net column.
import { StatStrip } from '@launchwrighthq/console/react';
import { ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { CampaignPageView } from '../../http/campaign-page.mts';
import { campaignDay, percentBp, usd } from './campaign-money.mts';
import { count } from './figures.tsx';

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

export function ByLinkTable({ rows, operator }: { rows: CampaignPageView['byLink']; operator: boolean }): ReactNode {
  const leads = rows.reduce((n, r) => n + r.leads, 0);
  const paying = rows.reduce((n, r) => n + r.paying, 0);
  const earned = rows.reduce((n, r) => n + r.earnedMinor, 0);
  const our = rows.reduce((n, r) => n + (r.ourNetMinor ?? 0), 0);
  const head = ['Link', 'Leads', 'Share', 'Paying', 'Paying of leads', 'Return', 'LTV', 'Per payer', ...(operator ? ['Our net'] : [])];
  return (
    <Table
      label="By link"
      head={head}
      rows={rows.map((r) => ({
        key: r.id,
        cells: [`c${r.code} ${r.name}`, count(r.leads), share(r.leads, leads), count(r.paying), share(r.paying, r.leads), usd(r.earnedMinor), usd(r.ltvMinor), usd(per(r.earnedMinor, r.paying)), ...(operator ? [usd(r.ourNetMinor ?? 0)] : [])],
      }))}
      total={['Total', count(leads), share(leads, leads), count(paying), share(paying, leads), usd(earned), usd(per(earned, leads)), usd(per(earned, paying)), ...(operator ? [usd(our)] : [])]}
    />
  );
}

export function LeadDayTable({ rows, operator }: { rows: CampaignPageView['leadDays']; operator: boolean }): ReactNode {
  const sum = (pick: (r: CampaignPageView['leadDays'][number]) => number): number => rows.reduce((n, r) => n + pick(r), 0);
  const spend = sum((r) => r.spendMinor);
  const leads = sum((r) => r.leads);
  const paying = sum((r) => r.paying);
  const earned = sum((r) => r.earnedMinor);
  const roas = (e: number, s: number): string => (s === 0 ? '-' : percentBp(Math.round((e / s) * 10_000)));
  const head = ['Lead day', 'Spend', 'Leads', 'CPL', 'Paying', 'CAC', 'Return to date', 'ROAS', 'LTV', ...(operator ? ['Our net'] : [])];
  return (
    <Table
      label="By lead day"
      head={head}
      rows={rows.map((r) => ({
        key: r.day,
        cells: [campaignDay(r.day), usd(r.spendMinor), count(r.leads), usd(r.cplMinor), count(r.paying), usd(r.cacMinor), usd(r.earnedMinor), roas(r.earnedMinor, r.spendMinor), usd(r.ltvMinor), ...(operator ? [usd(r.ourNetMinor ?? 0)] : [])],
      }))}
      total={['Total', usd(spend), count(leads), usd(per(spend, leads)), count(paying), usd(per(spend, paying)), usd(earned), roas(earned, spend), usd(per(earned, leads)), ...(operator ? [usd(sum((r) => r.ourNetMinor ?? 0))] : [])]}
    />
  );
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
