/** @jsxImportSource react */
// The Fact kinds card of the Terms tab: which events of the app the integrations of the partner may
// send. Every kind, or the chosen kinds; a goal of the partner always passes, and a payment kind
// also needs the payments switch.
import { useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Checkbox, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';
import { FieldGroup } from '../../partner/console/field-group.tsx';

type FactKinds = TermsCardView['factKinds'];

const REFUSALS: Record<string, string> = { 'partners.terms.invalid': 'The app has no such event.' };

export function FactKindsCard({ slug, value, onSaved }: { slug: string; value: FactKinds; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const [chosen, setChosen] = useState<string[] | null>(value.allowed);
  const save = useWrite(() => client.put<TermsCardView>(`/partners/${encodeURIComponent(slug)}/fact-kinds`, { kinds: chosen }), { done: 'The fact kinds are saved.', refusals: REFUSALS, onDone: onSaved });
  const writer = can('partners.write');
  const changed = JSON.stringify(chosen) !== JSON.stringify(value.allowed);
  const flip = (name: string, on: boolean): void => setChosen((was) => (on ? [...(was ?? []), name] : (was ?? []).filter((k) => k !== name)));
  return (
    <Card title="Fact kinds" description="The events that the integrations of the partner may send. A goal of the partner always goes out; a payment also needs the payments switch.">
      <ToggleGroup
        label="Kinds"
        value={chosen === null ? 'all' : 'chosen'}
        onChange={(v) => setChosen(v === 'all' ? null : value.kinds.map((k) => k.name))}
        items={[
          { value: 'all', label: 'Every kind' },
          { value: 'chosen', label: 'Chosen kinds' },
        ]}
      />
      {chosen === null ? (
        <p className="lw-partners-muted">Every event of the app, also an event that the app adds later.</p>
      ) : (
        <FieldGroup className="lw-partners-fieldset" label="Chosen kinds">
          {value.kinds.map((k) => (
            <Checkbox key={k.name} label={k.label} checked={chosen.includes(k.name)} disabled={!writer} onChange={(e) => flip(k.name, e.currentTarget.checked)} />
          ))}
        </FieldGroup>
      )}
      {writer ? (
        <div className="lw-console-actions">
          <Button disabled={save.busy || !changed} onClick={() => void save.run()}>
            Save kinds
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
