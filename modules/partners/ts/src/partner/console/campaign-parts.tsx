/** @jsxImportSource react */
// The shared parts of the campaign pages: the state badge, the performance tiles in two rows
// (Acquisition over Payoff), the head line of one campaign and the "no lead on these days" note.
import { type Counter, CounterGroup, type ConsoleRange } from '@launchwrighthq/console/react';
import { Badge, InfoTooltip, StatusBadge, useNow } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { CampaignWire, FiguresView } from '../../http/campaigns-schema.mts';
import { campaignDay, dayRange, percentBp, signedPercentBp, signedUsd, todayUtc, usd } from './campaign-money.mts';
import { NETWORK_LABELS } from './spend-import-steps.tsx';

/** The UTC day of the clock of the page, read once at mount. */
export const useToday = (): string => todayUtc(useNow({ tickMs: 0 }));

const STATES: Record<CampaignWire['status'], { label: string; tone: 'success' | 'neutral' | 'info' }> = {
  running: { label: 'Running', tone: 'success' },
  ended: { label: 'Ended', tone: 'info' },
  archived: { label: 'Archived', tone: 'neutral' },
};

export function CampaignState({ status }: { status: CampaignWire['status'] }): ReactNode {
  const s = STATES[status];
  return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
}

/** The days of a campaign with their count, `Nov 20 to now` over `25 days`. */
export function CampaignDays({ c }: { c: Pick<CampaignWire, 'startsOn' | 'endsOn' | 'days'> }): ReactNode {
  return (
    <span className="lw-partners-stack">
      <span>{dayRange(c.startsOn, c.endsOn)}</span>
      <small>{`${c.days} ${c.days === 1 ? 'day' : 'days'}`}</small>
    </span>
  );
}

/**
 * A campaign with no lead on its days whose links had leads outside them: the 0 says why. Null
 * when the campaign has leads or its links had none.
 */
export function NoLeadNote({ c }: { c: CampaignWire }): ReactNode {
  if (c.figures.leads > 0 || c.lastLeadOutside === null) return null;
  const text = `No lead on ${dayRange(c.startsOn, c.endsOn)} yet. These links' last lead: ${campaignDay(c.lastLeadOutside)}. A campaign counts its own days only.`;
  return <InfoTooltip label={`Why ${c.name} has no lead`} text={text} />;
}

/** The tiles of the Acquisition row: what the leads cost. A cost that rises is bad news. */
function acquisition(f: FiguresView, p: FiguresView | null, spendHint: ReactNode): Counter[] {
  return [
    { key: 'spend', label: 'Spend to date', value: f.spendMinor, prior: p?.spendMinor ?? null, format: usd, inverse: true, ...(spendHint === null ? {} : { hint: spendHint }) },
    { key: 'leads', label: 'Leads', value: f.leads, prior: p?.leads ?? null },
    ...(f.paying === undefined ? [] : [{ key: 'paying', label: 'Paying', value: f.paying, prior: p?.paying ?? null }]),
    { key: 'cpl', label: 'CPL', value: f.cplMinor, prior: p?.cplMinor ?? null, format: usd, inverse: true },
    ...(f.cacMinor === undefined ? [] : [{ key: 'cac', label: 'CAC', value: f.cacMinor, prior: p?.cacMinor ?? null, format: usd, inverse: true }]),
  ];
}

/** The tiles of the Payoff row, none without `settlements.read`; the operator also sees our net and our ROAS. */
function payoff(f: FiguresView, p: FiguresView | null): Counter[] {
  const our = f.our;
  if (f.returnMinor === undefined) return [];
  return [
    { key: 'return', label: 'Return', value: f.returnMinor, prior: p?.returnMinor ?? null, format: usd },
    { key: 'ltv', label: 'LTV', value: f.ltvMinor ?? null, prior: p?.ltvMinor ?? null, format: usd },
    { key: 'profit', label: 'Profit', value: f.profitMinor ?? null, prior: p?.profitMinor ?? null, format: signedUsd },
    { key: 'roi', label: 'ROI', value: f.roiBp ?? null, prior: p?.roiBp ?? null, format: signedPercentBp },
    { key: 'roas', label: 'ROAS', value: f.roasBp ?? null, prior: p?.roasBp ?? null, format: (bp) => percentBp(bp) },
    ...(our === undefined
      ? []
      : [
          { key: 'ourNet', label: 'Our net', value: our.netMinor ?? null, prior: p?.our?.netMinor ?? null, format: usd },
          { key: 'ourRoas', label: 'Our ROAS', value: our.roasBp ?? null, prior: p?.our?.roasBp ?? null, format: (bp: number) => percentBp(bp) },
        ]),
  ];
}

export interface CampaignTilesProps {
  label: string;
  figures: FiguresView;
  /** The figures of the period before the range; null for `all` or a widget with no range. */
  prior: FiguresView | null;
  range: ConsoleRange;
  /** The line under Spend to date, such as `5 campaigns` or `of $2,400.00 budget`. */
  spendHint?: ReactNode;
}

/** The performance tiles: costs on the first row, returns on the second. */
export function CampaignTiles({ label, figures, prior, range, spendHint = null }: CampaignTilesProps): ReactNode {
  const compare = prior !== null;
  const returns = payoff(figures, prior);
  return (
    <div className="lw-partners-campaign-tiles" role="group" aria-label={label}>
      <CounterGroup label="Acquisition" range={range} compare={compare} counters={acquisition(figures, prior, spendHint)} />
      {returns.length > 0 ? <CounterGroup label="Payoff" range={range} compare={compare} counters={returns} /> : null}
    </div>
  );
}

/** The name of the ad network of an imported campaign: the label of a known network, else the stored name. */
export function networkLabel(network: string | null): string {
  if (network === null) return 'the network';
  return (NETWORK_LABELS as Readonly<Record<string, string>>)[network] ?? network;
}

/** The chips of the head of one campaign: its state, where its spend comes from, and each link. */
export function CampaignChips({ c, operator }: { c: CampaignWire; operator: boolean }): ReactNode {
  return (
    <span className="lw-partners-chips">
      {operator ? <Badge tone="primary">Operator view</Badge> : null}
      <CampaignState status={c.status} />
      <Badge>{c.source === 'imported' ? `Imported from ${networkLabel(c.network)}` : 'Manual spend'}</Badge>
      {c.links.map((l) => (
        <Badge key={l.id}>{`c${l.code} ${l.name}`}</Badge>
      ))}
    </span>
  );
}
