/** @jsxImportSource react */
// The Terms tab of one partner in the operator console: the Payouts card, the Fact kinds card and
// the Spend card with the campaigns switch, the Offers card with the offers switch and its caps,
// the Broadcasts card with the broadcasts switch and the daily cap, the Bots card with the bots switch and cap, the Landings card with the builder
// switch and its cap, and the Landing access card with the doors and the templates.
// The model (off, revenue share or CPA) shows only its own fields; CPA lists the goals with a price
// each. The wallet needs `partners.settlement`. Each save asks for a reason, and the terms history
// keeps it.
import { DataGrid, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Card, Input, Select, Toggle, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';
import { decimal, minorOf } from '../../partner/console/figures.tsx';
import { BotsTermsCard } from './bots-terms-card.tsx';
import { FactKindsCard } from './fact-kinds-card.tsx';
import { LandingAccessCard } from './landing-access-card.tsx';
import { LandingsCard } from './landings-card.tsx';
import { OffersTermsCard } from './offers-terms-card.tsx';
import type { GoalRow } from '../../partner/console/partner-goals.page.tsx';

type Terms = TermsCardView['terms'];

const MODELS = [
  { value: 'off', label: 'Off' },
  { value: 'share', label: 'Revenue share' },
  { value: 'cpa', label: 'CPA' },
];

const RULES = [
  { value: 'each', label: 'Each goal' },
  { value: 'first', label: 'First goal only' },
  { value: 'highest', label: 'Highest goal' },
];

const REFUSALS: Record<string, string> = {
  'partners.wallet.address': 'That address does not fit the network.',
  'partners.terms.currency': 'The currency cannot change once the partner earned.',
};

/** The form state: the sums as the operator types them. */
interface Draft {
  model: string;
  share: string;
  payoutDays: string;
  cpaHoldDays: string;
  cpaRule: string;
  minimum: string;
  prices: Record<string, string>;
  rail: string;
  address: string;
  reason: string;
}

const draftOf = (t: Terms): Draft => ({
  model: t.model,
  share: String(t.shareBp / 100),
  payoutDays: String(t.payoutDays),
  cpaHoldDays: String(t.cpaHoldDays),
  cpaRule: t.cpaRule,
  minimum: t.minRequestMinor === null ? '' : decimal(t.minRequestMinor, t.currency),
  prices: Object.fromEntries(Object.entries(t.goalPrices).map(([n, minor]) => [n, decimal(minor, t.currency)])),
  rail: t.rail ?? '',
  address: t.address ?? '',
  reason: '',
});

/** The body of `PUT /terms`: the fields of the model in the draft. */
function termsBody(d: Draft, t: Terms): Record<string, unknown> {
  const prices = Object.fromEntries(Object.entries(d.prices).map(([n, text]) => [n, text.trim() === '' ? 0 : (minorOf(text, t.currency) ?? 0)]));
  return {
    model: d.model,
    ...(d.model === 'share' ? { shareBp: Math.round(Number(d.share) * 100), payoutDays: Number(d.payoutDays) } : {}),
    ...(d.model === 'cpa' ? { cpaHoldDays: Number(d.cpaHoldDays), cpaRule: d.cpaRule, goalPrices: prices } : {}),
    minRequestMinor: d.minimum.trim() === '' ? null : minorOf(d.minimum, t.currency),
    ...(d.reason.trim() !== '' ? { reason: d.reason.trim() } : {}),
  };
}

function GoalPrices({ goals, draft, currency, onChange }: { goals: readonly GoalRow[]; draft: Draft; currency: string; onChange: (prices: Record<string, string>) => void }): ReactNode {
  return (
    <DataGrid<GoalRow>
      id="partner-goal-prices"
      label="Goal prices"
      plain
      rows={goals}
      rowKey={(g) => String(g.number)}
      emptyText="The partner has no goals yet."
      columns={[
        { key: 'number', label: 'Goal', width: 64 },
        { key: 'name', label: 'Name', grow: true },
        {
          key: 'price',
          label: `Price, ${currency}`,
          width: 160,
          render: (g) => (
            <Input label={`Price of goal ${g.number}`} inputMode="decimal" value={draft.prices[String(g.number)] ?? ''} onChange={(e) => onChange({ ...draft.prices, [String(g.number)]: e.currentTarget.value })} />
          ),
        },
      ]}
    />
  );
}

function ModelFields({ d, set, currency, goals }: { d: Draft; set: (patch: Partial<Draft>) => void; currency: string; goals: readonly GoalRow[] }): ReactNode {
  const minimum = <Input label={`Minimum to request, ${currency}`} hint="Blank: the default of the project." inputMode="decimal" value={d.minimum} onChange={(e) => set({ minimum: e.currentTarget.value })} />;
  if (d.model === 'share') {
    return (
      <div className="lw-console-form">
        <Input label="Revenue share, %" type="number" min={0} max={100} step="0.01" value={d.share} onChange={(e) => set({ share: e.currentTarget.value })} />
        <Input label="Payout period, days" hint="7 or more, per payment." type="number" min={7} value={d.payoutDays} onChange={(e) => set({ payoutDays: e.currentTarget.value })} />
        {minimum}
      </div>
    );
  }
  if (d.model === 'cpa') {
    return (
      <>
        <div className="lw-console-form">
          <Input label="CPA hold, days" hint="0: available at once." type="number" min={0} value={d.cpaHoldDays} onChange={(e) => set({ cpaHoldDays: e.currentTarget.value })} />
          {minimum}
          <Select label="Payout rule" options={RULES} value={d.cpaRule} onChange={(e) => set({ cpaRule: e.target.value })} />
        </div>
        <GoalPrices goals={goals} draft={d} currency={currency} onChange={(prices) => set({ prices })} />
      </>
    );
  }
  return null;
}

/** The Spend card: the campaigns switch writes at once. Off, the partner loses the Campaigns pages; the operator keeps them. */
function SpendCard({ slug, on, onSaved }: { slug: string; on: boolean; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const save = useWrite((next: boolean) => client.put<TermsCardView>(`/partners/${encodeURIComponent(slug)}/terms`, { campaigns: next }), { done: 'The campaigns switch is saved.', onDone: onSaved });
  return (
    <Card title="Spend" description="The Campaigns pages of the partner: ad spend in any currency, its leads and its payback.">
      <Toggle label="Campaigns and spend" checked={on} disabled={save.busy || !can('partners.write')} onChange={(next) => void save.run(next)} />
    </Card>
  );
}

/** The Broadcasts card: the broadcasts switch and the daily cap of broadcast requests. */
function BroadcastsCard({ slug, on, perDay, onSaved }: { slug: string; on: boolean; perDay: number | null; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const [cap, setCap] = useState<string | null>(null);
  const shown = cap ?? (perDay === null ? '' : String(perDay));
  const save = useWrite((next: { broadcasts?: boolean; broadcastsPerDay?: number | null }) => client.put<TermsCardView>(`/partners/${encodeURIComponent(slug)}/terms`, next), {
    done: 'The broadcast terms are saved.',
    onDone: (out) => {
      setCap(null);
      onSaved(out);
    },
  });
  const writer = can('partners.write');
  return (
    <Card title="Broadcasts" description="The Broadcasts pages of the partner: messages to its own users after an operator approves each one.">
      <Toggle label="Broadcasts" checked={on} disabled={save.busy || !writer} onChange={(next) => void save.run({ broadcasts: next })} />
      <Input label="Requests per day" type="number" min={0} max={50} placeholder="Default" value={shown} disabled={!writer} onChange={(e) => setCap(e.currentTarget.value)} />
      {writer ? (
        <div className="lw-console-actions">
          <Button disabled={save.busy || cap === null} onClick={() => void save.run({ broadcastsPerDay: shown.trim() === '' ? null : Number(shown) })}>
            Save the cap
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/** The Payouts card of one partner. */
export function TermsTab({ slug }: { slug: string }): ReactNode {
  const { client, can } = useConsole();
  const base = `/partners/${encodeURIComponent(slug)}`;
  const card = usePoll((signal) => client.get<TermsCardView>(`${base}/terms`, undefined, signal), null, { key: slug });
  const goals = usePoll((signal) => client.get<{ rows: GoalRow[] }>(`${base}/goals`, undefined, signal), null, { key: slug });
  const [draft, setDraft] = useState<Draft | null>(null);
  const t = card.data?.terms;
  const d = draft ?? (t === undefined ? null : draftOf(t));
  const set = (patch: Partial<Draft>): void => setDraft((was) => ({ ...(was ?? (d as Draft)), ...patch }));
  const save = useWrite(
    async (next: Draft, terms: Terms) => {
      let out = await client.put<TermsCardView>(`${base}/terms`, termsBody(next, terms));
      const wallet = { rail: next.rail === '' ? null : next.rail, address: next.address.trim() === '' ? null : next.address.trim() };
      if (can('partners.settlement') && (wallet.rail !== terms.rail || wallet.address !== terms.address)) {
        out = await client.put<TermsCardView>(`${base}/wallet`, { ...wallet, ...(next.reason.trim() !== '' ? { reason: next.reason.trim() } : {}) });
      }
      return out;
    },
    {
      done: 'The terms are saved.',
      refusals: REFUSALS,
      onDone: (out) => {
        card.amend(() => out);
        setDraft(null);
      },
    },
  );
  if (card.error !== null && card.data === undefined) return <Alert tone="error">{card.error.message}</Alert>;
  if (t === undefined || d === null || card.data === undefined) return null;
  const writer = can('partners.write');
  const rails = [{ value: '', label: 'No wallet' }, ...card.data.rails.map((r) => ({ value: r.name, label: r.label }))];
  return (
    <>
      <Card title="Payouts">
        <ToggleGroup label="Payout model" items={MODELS} value={d.model} onChange={(model) => set({ model })} />
        <ModelFields d={d} set={set} currency={t.currency} goals={(goals.data?.rows ?? []).filter((g) => !g.removed)} />
        <h3>Payout wallet</h3>
        <div className="lw-console-form">
          <Select label="Network" options={rails} value={d.rail} disabled={!can('partners.settlement')} onChange={(e) => set({ rail: e.target.value })} />
          <Input label="Address" value={d.address} disabled={!can('partners.settlement')} onChange={(e) => set({ address: e.currentTarget.value })} />
        </div>
        {writer ? (
          <>
            <Input label="Reason for the change" maxLength={500} value={d.reason} onChange={(e) => set({ reason: e.currentTarget.value })} />
            <div className="lw-console-actions">
              <Button disabled={save.busy || draft === null} onClick={() => void save.run(d, t)}>
                Save
              </Button>
            </div>
          </>
        ) : null}
      </Card>
      <FactKindsCard slug={slug} value={card.data.factKinds} onSaved={(out) => card.amend(() => out)} />
      <SpendCard slug={slug} on={card.data.switches.campaigns} onSaved={(out) => card.amend(() => out)} />
      <OffersTermsCard slug={slug} value={card.data.offers} onSaved={(out) => card.amend(() => out)} />
      <BroadcastsCard slug={slug} on={card.data.switches.broadcasts} perDay={card.data.broadcastsPerDay} onSaved={(out) => card.amend(() => out)} />
      <BotsTermsCard slug={slug} />
      <LandingsCard slug={slug} />
      {card.data.landing !== undefined ? <LandingAccessCard slug={slug} value={card.data.landing} onSaved={(out) => card.amend(() => out)} /> : null}
    </>
  );
}
