/** @jsxImportSource react */
// The Landings card of the operator Terms tab: the landing builder switch and the generations per
// UTC day. Without a model the builder stays off for every partner, and the card says so.
import { ConsoleApiError, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Card, Input, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { LandingTermsView } from '../http/landing-terms.mts';
import { readCap } from './terms-draft.mts';

const REFUSALS: Record<string, string> = { 'partners.terms.invalid': 'Generations per day is 0 to 100, or empty for the default.' };

export function LandingsCard({ slug }: { slug: string }): ReactNode {
  const { client, can } = useConsole();
  const path = `/partners/${encodeURIComponent(slug)}/landing-terms`;
  const read = usePoll((signal) => client.get<LandingTermsView>(path, undefined, signal), null, { key: slug });
  const [perDay, setPerDay] = useState<string | null>(null);
  const save = useWrite((body: Record<string, unknown>) => client.put<LandingTermsView>(path, body), {
    done: 'The landing terms are saved.',
    refusals: REFUSALS,
    onDone: (out) => {
      read.amend(() => out);
      setPerDay(null);
    },
  });
  const t = read.data;
  // An app without the landings part answers 404: the card stays away.
  if (t === undefined) return read.error === null || (read.error instanceof ConsoleApiError && read.error.status === 404) ? null : <Alert tone="error">{read.error.message}</Alert>;
  const writer = can('partners.write');
  const typed = perDay ?? (t.generationsPerDay === null ? '' : String(t.generationsPerDay));
  const cap = readCap(typed, { min: 0, max: 100 });
  return (
    <Card title="Landings" description="The AI landing builder of the partner. Off, the partner picks landings from the gallery only.">
      {!t.model ? <Alert tone="info">The builder needs the llm module. Until a model is set, partners pick from the gallery.</Alert> : null}
      <Toggle label="Landing builder" checked={t.builder} disabled={save.busy || !writer} onChange={(builder) => void save.run({ builder })} />
      <div className="lw-console-form">
        <Input label="Generations per day" hint="Blank: the default of the project. 0 stops new generations." inputMode="numeric" value={typed} disabled={!writer} error={cap.error} onChange={(e) => setPerDay(e.currentTarget.value)} />
      </div>
      {writer ? (
        <div className="lw-console-actions">
          <Button variant="secondary" disabled={save.busy || perDay === null || cap.error !== undefined} onClick={() => void save.run({ generationsPerDay: cap.value })}>
            Save
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
