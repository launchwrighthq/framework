/** @jsxImportSource react */
// The Terms tab of one partner in the operator console: the Payouts card, the Payout wallet card, the
// Fact kinds card, the Spend card with the campaigns switch, the Offers card with the offers switch
// and its caps, the Broadcasts card with the broadcasts switch and the daily cap, the Bots card with
// the bots switch and cap, the Landings card with the builder switch and its cap, and the Landing
// access card with the doors and the templates. Each card saves by itself.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Card, Input, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';
import { BotsTermsCard } from './bots-terms-card.tsx';
import { FactKindsCard } from './fact-kinds-card.tsx';
import { LandingAccessCard } from './landing-access-card.tsx';
import { LandingsCard } from './landings-card.tsx';
import { OffersTermsCard } from './offers-terms-card.tsx';
import { PayoutsCard } from './payouts-card.tsx';
import { readCap } from './terms-draft.mts';
import { WalletCard } from './wallet-card.tsx';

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
  const daily = readCap(shown, { min: 0, max: 50 });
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
      <Input label="Requests per day" inputMode="numeric" placeholder="Default" value={shown} disabled={!writer} error={daily.error} onChange={(e) => setCap(e.currentTarget.value)} />
      {writer ? (
        <div className="lw-console-actions">
          <Button disabled={save.busy || cap === null || daily.error !== undefined} onClick={() => void save.run({ broadcastsPerDay: daily.value })}>
            Save the cap
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/** The cards of the Terms tab of one partner. A save answers with the whole card, which every part then shows. */
export function TermsTab({ slug }: { slug: string }): ReactNode {
  const { client } = useConsole();
  const card = usePoll((signal) => client.get<TermsCardView>(`/partners/${encodeURIComponent(slug)}/terms`, undefined, signal), null, { key: slug });
  if (card.error !== null && card.data === undefined) return <Alert tone="error">{card.error.message}</Alert>;
  if (card.data === undefined) return null;
  const { terms, rails, factKinds, switches, offers, broadcastsPerDay, landing } = card.data;
  const saved = (out: TermsCardView): void => card.amend(() => out);
  return (
    <>
      <PayoutsCard slug={slug} value={terms} onSaved={saved} />
      <WalletCard slug={slug} value={terms} rails={rails} onSaved={saved} />
      <FactKindsCard slug={slug} value={factKinds} onSaved={saved} />
      <SpendCard slug={slug} on={switches.campaigns} onSaved={saved} />
      <OffersTermsCard slug={slug} value={offers} onSaved={saved} />
      <BroadcastsCard slug={slug} on={switches.broadcasts} perDay={broadcastsPerDay} onSaved={saved} />
      <BotsTermsCard slug={slug} />
      <LandingsCard slug={slug} />
      {landing !== undefined ? <LandingAccessCard slug={slug} value={landing} onSaved={saved} /> : null}
    </>
  );
}
