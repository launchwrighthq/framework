/** @jsxImportSource react */
// One campaign page of the partner console: the head with its state, spend source, links, days and
// tags; the performance tiles in a range; the funnels with the spend over each step; spend and
// earned with the payback day; LTV by lead age; leads and cost per lead per day; the network
// figures; and the tables by link and by lead day. The operator view adds our net and our ROAS.
import { consolePage, RangeSelect, TimeSeries, useConsole, useParams, usePoll } from '@launchwrighthq/console/react';
import { Badge, Button, Card, SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { CampaignPageView } from '../../http/campaign-page.mts';
import { LeadsCplChart, paybackText, SpendEarnedChart } from './campaign-charts.tsx';
import { CampaignDialog } from './campaign-dialog.tsx';
import { dayRange, usd } from './campaign-money.mts';
import { CampaignChips, CampaignTiles } from './campaign-parts.tsx';
import { ByLinkTable, CampaignFunnels, LeadDayTable, NetworkStrip } from './campaign-tables.tsx';
import { partnerRange, PARTNER_RANGES } from './figures.tsx';
import { useLinks } from './grid-filters.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';

export const meta = consolePage({
  path: '/campaigns/:id',
  permission: 'campaigns.read',
  feature: 'campaigns',
  kinds: ['partner'],
  title: 'Campaign',
});

/** The read of one campaign page in a range, shared with the Campaign widget. */
export function useCampaignPage(id: string, range: string) {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const query = { range };
  return usePoll((signal) => client.get<CampaignPageView>(scope.path(`/campaigns/${encodeURIComponent(id)}`), query, signal), 60_000, { key: `${scope.path('')}:${id}:${range}`, skip: id === '' });
}

/** Spend with earned, and LTV by lead age. A viewer who may not see what the partner earns gets the spend alone. */
function Charts({ page }: { page: CampaignPageView }): ReactNode {
  if (page.paybackDay === undefined || page.ltvByAge === undefined) {
    return (
      <Card title="Spend">
        <SpendEarnedChart days={page.cumulative} paybackDay={null} />
      </Card>
    );
  }
  return (
    <div className="lw-partners-two">
      <Card title="Spend and earned" description={paybackText(page.cumulative, page.paybackDay)}>
        <SpendEarnedChart days={page.cumulative} paybackDay={page.paybackDay} />
      </Card>
      <Card title="LTV by lead age" description="Each point counts leads at least N days old.">
        <TimeSeries
          label="LTV by lead age"
          rows={page.ltvByAge.map((r) => ({ at: r.age, ltv: r.ltvMinor ?? null }))}
          series={[{ key: 'ltv', label: 'LTV' }]}
          formatValue={(n) => usd(n)}
          formatTime={(at) => `${at} ${at === 1 ? 'day' : 'days'}`}
        />
      </Card>
    </div>
  );
}

export interface CampaignPanelProps {
  id: string;
  level?: 1 | 2;
  /** The way back to the list, for the operator tab. */
  onBack?: () => void;
}

/** One campaign page, for the partner console and the Campaigns tab of the operator. */
export function CampaignPanel({ id, level = 1, onBack }: CampaignPanelProps): ReactNode {
  const scope = usePartnerScope();
  const [range, setRange] = useState(partnerRange('all'));
  const [editing, setEditing] = useState(false);
  const links = useLinks();
  const read = useCampaignPage(id, range);
  const page = read.data;
  if (page === undefined) return read.error !== null ? <p className="lw-console-form-error">{read.error.message}</p> : null;
  const c = page.campaign;
  const editable = scope.canWrite('campaigns.write') && c.status !== 'archived' && c.source === 'manual';
  return (
    <div className="lw-partners-campaign">
      <PanelHead
        level={level}
        title={c.name}
        record
        description={`${dayRange(c.startsOn, c.endsOn)}, ${c.days} days`}
        status={
          <span className="lw-partners-chips">
            <CampaignChips c={c} operator={scope.operator} />
            {c.tags.map((t) => (
              <Badge key={t.id}>{t.name}</Badge>
            ))}
          </span>
        }
        actions={
          <>
            {onBack !== undefined ? (
              <Button variant="ghost" onClick={onBack}>
                All campaigns
              </Button>
            ) : null}
            {editable ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null}
          </>
        }
      />
      <SectionHead level={2} title="Performance" actions={<RangeSelect variant="ghost" label="Range of the figures" ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />} />
      <CampaignTiles label="Performance" figures={c.range} prior={c.prior} range={range} spendHint={c.budgetMinor === null ? null : `of ${usd(c.budgetMinor)} budget`} />
      <Card title="Conversion">
        <CampaignFunnels funnels={page.funnels} />
      </Card>
      <Charts page={page} />
      <Card title="Leads and cost per lead, per day">
        <LeadsCplChart days={page.leadDays} />
      </Card>
      {page.network !== null ? (
        <Card title="Network">
          <NetworkStrip network={page.network} />
        </Card>
      ) : null}
      <Card title="By link">
        <ByLinkTable rows={page.byLink} operator={scope.operator} />
      </Card>
      <Card title="By lead day">
        <LeadDayTable rows={page.leadDays} operator={scope.operator} />
      </Card>
      {editing ? (
        <CampaignDialog
          campaign={c}
          links={links}
          onClose={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            read.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

export default function PartnerCampaign(): ReactNode {
  const { id = '' } = useParams();
  return <CampaignPanel id={id} />;
}
