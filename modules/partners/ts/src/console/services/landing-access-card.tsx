/** @jsxImportSource react */
// The Landing access card of the Terms tab: the doors that the landing links of the partner may
// open, and the templates that its landing builder may take. A placement refuses a door outside the
// list, and the builder refuses a template outside it.
import { useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Checkbox, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';
import { FieldGroup } from '../../partner/console/field-group.tsx';

type Access = NonNullable<TermsCardView['landing']>;

const DOOR_LABELS: Record<string, string> = { web: 'Web app', pwa: 'Installed app', telegram: 'Telegram Mini App' };

const REFUSALS: Record<string, string> = { 'partners.terms.invalid': 'Keep one door at least, and only templates of the app.' };

const flipped = (list: readonly string[], name: string, on: boolean): string[] => (on ? [...list, name] : list.filter((x) => x !== name));

export function LandingAccessCard({ slug, value, onSaved }: { slug: string; value: Access; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const [doors, setDoors] = useState<string[]>(value.doors);
  const [templates, setTemplates] = useState<string[] | null>(value.templates);
  const save = useWrite(() => client.put<TermsCardView>(`/partners/${encodeURIComponent(slug)}/terms`, { landingDoors: doors, landingTemplates: templates }), {
    done: 'The landing access is saved.',
    refusals: REFUSALS,
    onDone: onSaved,
  });
  const writer = can('partners.write');
  const changed = JSON.stringify([...doors].sort()) !== JSON.stringify([...value.doors].sort()) || JSON.stringify(templates) !== JSON.stringify(value.templates);
  return (
    <Card title="Landing access" description="The doors that the landing links of the partner open, and the templates of its landing builder.">
      <FieldGroup className="lw-partners-fieldset" label="Doors">
        {value.choices.doors.map((d) => (
          <Checkbox key={d} label={DOOR_LABELS[d] ?? d} checked={doors.includes(d)} disabled={!writer} onChange={(e) => setDoors(flipped(doors, d, e.currentTarget.checked))} />
        ))}
      </FieldGroup>
      <ToggleGroup
        label="Templates"
        value={templates === null ? 'all' : 'chosen'}
        onChange={(v) => setTemplates(v === 'all' ? null : value.choices.templates.map((t) => t.name))}
        items={[
          { value: 'all', label: 'Every template' },
          { value: 'chosen', label: 'Chosen templates' },
        ]}
      />
      {templates === null ? (
        <p className="lw-partners-muted">Every template of the app, also a template that the app adds later.</p>
      ) : (
        <FieldGroup className="lw-partners-fieldset" label="Chosen templates">
          {value.choices.templates.map((t) => (
            <Checkbox key={t.name} label={t.label} checked={templates.includes(t.name)} disabled={!writer} onChange={(e) => setTemplates(flipped(templates, t.name, e.currentTarget.checked))} />
          ))}
        </FieldGroup>
      )}
      {writer ? (
        <div className="lw-console-actions">
          <Button disabled={save.busy || !changed || doors.length === 0} onClick={() => void save.run()}>
            Save access
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
