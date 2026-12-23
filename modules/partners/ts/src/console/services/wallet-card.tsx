/** @jsxImportSource react */
// The Payout wallet card of the Terms tab: the network and the address, with a Save of its own under
// `partners.settlement`. An operator without that leaf reads the wallet.
import { useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Input, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';

interface WalletDraft {
  rail: string;
  address: string;
  reason: string;
}

const REFUSALS: Record<string, string> = {
  'partners.wallet.address': 'That address does not fit the network.',
};

export function WalletCard({ slug, value, rails, onSaved }: { slug: string; value: TermsCardView['terms']; rails: TermsCardView['rails']; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const [draft, setDraft] = useState<WalletDraft | null>(null);
  const d = draft ?? { rail: value.rail ?? '', address: value.address ?? '', reason: '' };
  const address = d.address.trim();
  const railError = d.rail === '' && address !== '' ? 'Pick the network of the address.' : undefined;
  const addressError = d.rail !== '' && address === '' ? 'Write the address on this network.' : undefined;
  const save = useWrite(
    () =>
      client.put<TermsCardView>(`/partners/${encodeURIComponent(slug)}/wallet`, {
        rail: d.rail === '' ? null : d.rail,
        address: address === '' ? null : address,
        ...(d.reason.trim() !== '' ? { reason: d.reason.trim() } : {}),
      }),
    {
      done: 'The wallet is saved.',
      refusals: REFUSALS,
      onDone: (out) => {
        setDraft(null);
        onSaved(out);
      },
    },
  );
  const writer = can('partners.settlement');
  const off = save.busy || draft === null || railError !== undefined || addressError !== undefined;
  const options = [{ value: '', label: 'No wallet' }, ...rails.map((r) => ({ value: r.name, label: r.label }))];
  return (
    <Card
      title="Payout wallet"
      description="Needs the permission to settle payouts, not the one to change terms."
      actions={
        writer ? (
          <Button disabled={off} onClick={() => void save.run()}>
            Save wallet
          </Button>
        ) : undefined
      }
    >
      <div className="lw-console-form">
        <Select label="Network" options={options} value={d.rail} disabled={!writer} error={railError} onChange={(e) => setDraft({ ...d, rail: e.target.value, address: e.target.value === '' ? '' : d.address })} />
        <Input label="Address" value={d.address} disabled={!writer} error={addressError} onChange={(e) => setDraft({ ...d, address: e.currentTarget.value })} />
      </div>
      {writer ? <Input label="Reason for the change" maxLength={500} value={d.reason} onChange={(e) => setDraft({ ...d, reason: e.currentTarget.value })} /> : null}
    </Card>
  );
}
