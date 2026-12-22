/** @jsxImportSource react */
// The Offers card of the Terms tab: the offers switch writes at once; the lifetime cap and the cap
// per 24 hours save together, and blank takes a cap away. The card shows the offers given so far.
import { useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Input, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';
import { readCap } from './terms-draft.mts';

type Offers = TermsCardView['offers'];

const shownCap = (cap: number | null): string => (cap === null ? '' : String(cap));

export function OffersTermsCard({ slug, value, onSaved }: { slug: string; value: Offers; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const [draft, setDraft] = useState<{ lifetime: string; perDay: string } | null>(null);
  const caps = draft ?? { lifetime: shownCap(value.lifetime), perDay: shownCap(value.perDay) };
  const save = useWrite((body: { offers?: boolean; offersMax?: number | null; offersPerDay?: number | null }) => client.put<TermsCardView>(`/partners/${encodeURIComponent(slug)}/terms`, body), {
    done: 'The offer terms are saved.',
    onDone: (out) => {
      setDraft(null);
      onSaved(out);
    },
  });
  const lifetime = readCap(caps.lifetime, { min: 1 });
  const perDay = readCap(caps.perDay, { min: 1 });
  const bad = lifetime.error !== undefined || perDay.error !== undefined;
  const writer = can('partners.write');
  const given = `${value.given.lifetime} given in all, ${value.given.lastDay} in the last 24 hours.`;
  return (
    <Card title="Offers" description="The offers that the links of the partner give to new users. A house partner gives none.">
      <Toggle label="Offers" checked={value.on} disabled={save.busy || !writer} onChange={(next) => void save.run({ offers: next })} />
      <div className="lw-console-form">
        <Input label="Most offers in all" hint="Blank: no cap." inputMode="numeric" placeholder="No cap" value={caps.lifetime} disabled={!writer} error={lifetime.error} onChange={(e) => setDraft({ ...caps, lifetime: e.currentTarget.value })} />
        <Input label="Most offers in 24 hours" hint="Blank: no cap." inputMode="numeric" placeholder="No cap" value={caps.perDay} disabled={!writer} error={perDay.error} onChange={(e) => setDraft({ ...caps, perDay: e.currentTarget.value })} />
      </div>
      <small>{given}</small>
      {writer ? (
        <div className="lw-console-actions">
          <Button disabled={save.busy || draft === null || bad} onClick={() => void save.run({ offersMax: lifetime.value, offersPerDay: perDay.value })}>
            Save the caps
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
