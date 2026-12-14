/** @jsxImportSource react */
// The first three steps of the integration wizard: the type, the name and the links, and the goals
// that the integration reports. Each step edits one draft that the wizard owns.
import { Checkbox, Input, RadioGroup, ToggleGroup } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { LinkView } from '../../http/links.mts';
import { INTEGRATION_TYPES, type IntegrationType, TYPE_HINTS, TYPE_LABELS } from './integrations-data.tsx';
import type { GoalRow } from './partner-goals.page.tsx';
import type { MapRow } from './pixel-options.mts';
import type { PostbackDraft } from './postback-step.tsx';

/** What the wizard writes. `credential` stays undefined until the person types a new one. */
export interface IntegrationDraft {
  type: IntegrationType;
  name: string;
  allLinks: boolean;
  linkIds: string[];
  goals: number[];
  ids: Record<string, string>;
  rows: MapRow[] | null;
  credential: string | undefined;
  postbacks: PostbackDraft[];
}

export type DraftChange = (patch: Partial<IntegrationDraft>) => void;

export function TypeStep({ draft, onChange }: { draft: IntegrationDraft; onChange: DraftChange }): ReactNode {
  return (
    <RadioGroup
      legend="Type"
      value={draft.type}
      onChange={(next) => onChange({ type: next as IntegrationType, rows: null, ids: {}, postbacks: [] })}
      items={INTEGRATION_TYPES.map((t) => ({
        value: t,
        label: (
          <span className="lw-partners-stack">
            <span>{TYPE_LABELS[t]}</span>
            <small>{TYPE_HINTS[t]}</small>
          </span>
        ),
      }))}
    />
  );
}

const flip = (list: readonly string[], id: string, on: boolean): string[] => (on ? [...list, id] : list.filter((x) => x !== id));

export function NameStep({ draft, links, onChange }: { draft: IntegrationDraft; links: readonly LinkView[]; onChange: DraftChange }): ReactNode {
  return (
    <>
      <Input label="Name" maxLength={40} hint="1 to 40 characters." value={draft.name} onChange={(e) => onChange({ name: e.currentTarget.value })} />
      <ToggleGroup
        label="Links"
        value={draft.allLinks ? 'all' : 'chosen'}
        onChange={(v) => onChange({ allLinks: v === 'all' })}
        items={[
          { value: 'all', label: 'All links' },
          { value: 'chosen', label: 'Chosen links' },
        ]}
      />
      {draft.allLinks ? (
        <p className="lw-partners-muted">Every link of the partner, also a link that you add later.</p>
      ) : (
        <fieldset className="lw-partners-fieldset">
          <legend>Chosen links</legend>
          {links.map((l) => (
            <Checkbox key={l.id} label={`${l.name} (c${l.code})`} checked={draft.linkIds.includes(l.id)} onChange={(e) => onChange({ linkIds: flip(draft.linkIds, l.id, e.currentTarget.checked) })} />
          ))}
        </fieldset>
      )}
    </>
  );
}

export function GoalsStep({ draft, goals, onChange }: { draft: IntegrationDraft; goals: readonly GoalRow[]; onChange: DraftChange }): ReactNode {
  if (goals.length === 0) return <p className="lw-partners-muted">The partner has no goals yet. Add one on the Goals page to report it.</p>;
  return (
    <fieldset className="lw-partners-fieldset">
      <legend>Goals that the integration reports</legend>
      {goals.map((g) => (
        <Checkbox
          key={g.number}
          label={`Goal ${g.number}: ${g.name}`}
          checked={draft.goals.includes(g.number)}
          onChange={(e) => onChange({ goals: e.currentTarget.checked ? [...draft.goals, g.number].sort((a, b) => a - b) : draft.goals.filter((n) => n !== g.number) })}
        />
      ))}
    </fieldset>
  );
}
