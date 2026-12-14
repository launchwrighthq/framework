/** @jsxImportSource react */
// The Bots card of the Terms tab: the bots switch of the partner and its cap of live bots, through
// the twin route `/partners/:slug/bots/terms`. Off, the partner loses the Bots tab and its bots stop
// serving; the operator keeps the pages.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Input, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';

interface BotTerms {
  enabled: boolean;
  maxBots: number | null;
  defaultMax: number;
}

export function BotsTermsCard({ slug }: { slug: string }): ReactNode {
  const { client, can } = useConsole();
  const path = `/partners/${encodeURIComponent(slug)}/bots/terms`;
  const read = usePoll((signal) => client.get<BotTerms>(path, undefined, signal), null, { key: slug });
  const [cap, setCap] = useState<string | null>(null);
  const save = useWrite((next: { enabled: boolean; maxBots: number | null }) => client.put<BotTerms>(path, next), {
    done: 'The bot terms are saved.',
    onDone: (out) => {
      read.amend(() => out);
      setCap(null);
    },
  });
  const t = read.data;
  if (t === undefined) return null;
  const writer = can('partners.write');
  const text = cap ?? (t.maxBots === null ? '' : String(t.maxBots));
  const parsed = text.trim() === '' ? null : Number(text);
  const bad = parsed !== null && !(Number.isInteger(parsed) && parsed >= 0 && parsed <= 100);
  return (
    <Card title="Bots" description="Custom bots of the partner: each is a Telegram bot of the manager, leased to the partner.">
      <Toggle label="Custom bots" checked={t.enabled} disabled={save.busy || !writer} onChange={(on) => void save.run({ enabled: on, maxBots: t.maxBots })} />
      <Input label="Most live bots" hint={`Empty: the default of ${t.defaultMax}. 0 stops new requests.`} type="number" min={0} max={100} value={text} disabled={!writer} error={bad ? 'A number from 0 to 100.' : undefined} onChange={(e) => setCap(e.currentTarget.value)} />
      {writer ? (
        <div className="lw-console-actions">
          <Button disabled={save.busy || cap === null || bad} onClick={() => void save.run({ enabled: t.enabled, maxBots: parsed })}>
            Save
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
