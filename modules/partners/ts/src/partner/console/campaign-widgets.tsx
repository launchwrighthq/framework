/** @jsxImportSource react */
// The campaign widgets of the partner Overview. Campaigns sums every live campaign in the range of
// the widget against the period before. Campaign shows one picked campaign over its own days, so
// its frame offers no range.
import { Link, useConsole, usePoll, useWidgetData, type WidgetFilter, type WidgetProps } from '@launchwrighthq/console/react';
import { BlockSkeleton, EmptyState } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { CampaignWire } from '../../http/campaigns-schema.mts';
import { LeadsCplChart, paybackText, SpendEarnedChart } from './campaign-charts.tsx';
import { dayRange, usd } from './campaign-money.mts';
import { CampaignState, CampaignTiles } from './campaign-parts.tsx';
import { count, partnerRange, useOverviewPart } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';

export const CAMPAIGN_PLACEHOLDER = <BlockSkeleton height={176} />;

/** `partner.campaigns`: the live campaigns summed in the range, against the period before. */
export function CampaignsWidget({ range }: WidgetProps): ReactNode {
  const data = useWidgetData(useOverviewPart('campaigns', range));
  if (data === undefined) return CAMPAIGN_PLACEHOLDER;
  const part = data.campaigns;
  if (part === null || part === undefined) return <EmptyState title="Campaigns are hidden" description="This needs the campaigns.read permission." />;
  return <CampaignTiles label="Campaigns" figures={part.range} prior={part.prior} range={partnerRange(range)} spendHint={`${count(part.live)} campaigns`} />;
}

/** `partner.campaign`: one picked campaign with its tiles to date and two compact charts. */
export function CampaignWidget({ filters }: WidgetProps): ReactNode {
  const scope = usePartnerScope();
  const id = filters.campaign ?? '';
  const data = useWidgetData(useOverviewPart('campaign', null, undefined, id === '' ? undefined : id));
  if (id === '') return <EmptyState title="Pick a campaign" description="Use the campaign select of this widget." />;
  if (data === undefined) return CAMPAIGN_PLACEHOLDER;
  const part = data.campaign;
  if (part === null || part === undefined) return <EmptyState title="The campaign is gone" description="Remove this widget, or pick another campaign." />;
  const c = part.campaign;
  const budget = c.budgetMinor === null ? '' : `, budget ${usd(c.budgetMinor)}`;
  return (
    <div className="lw-partners-campaign-widget">
      <p className="lw-partners-chips">
        {scope.operator ? <strong>{c.name}</strong> : <Link to={`/campaigns/${c.id}`}>{c.name}</Link>}
        <CampaignState status={c.status} />
        <span>{`${dayRange(c.startsOn, c.endsOn)}, ${c.days} days${budget}`}</span>
      </p>
      <CampaignTiles label="Campaign" figures={c.figures} prior={null} range="all" />
      <div className="lw-partners-two">
        <div>
          {part.paybackDay !== undefined ? <p className="lw-partners-muted">{paybackText(part.cumulative, part.paybackDay)}</p> : null}
          <SpendEarnedChart days={part.cumulative} paybackDay={part.paybackDay ?? null} height={160} />
        </div>
        <LeadsCplChart days={part.leadDays} height={160} />
      </div>
    </div>
  );
}

/** The campaigns of the partner as the options of the campaign select, archived ones included. */
export function useCampaignOptions(): WidgetFilter['options'] {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<{ rows: CampaignWire[] }>(scope.path('/campaigns'), { range: 'all', archived: true }, signal), null, {
    key: `${scope.path('')}:campaign-options`,
    skip: !scope.canRead('campaigns.read') || !scope.hasFeature('campaigns'),
  });
  return (read.data?.rows ?? []).map((c) => ({ value: c.id, label: c.name }));
}

/** The campaign select of the Campaign widget. */
export const campaignFilter = (options: WidgetFilter['options']): WidgetFilter => ({ key: 'campaign', label: 'Campaign', options: [{ value: '', label: 'Pick a campaign' }, ...options], default: '' });
