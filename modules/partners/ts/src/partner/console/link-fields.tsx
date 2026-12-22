/** @jsxImportSource react */
// The field groups of the link dialog: the content target with its search, the offer with its typed
// fields, the goal prompt and the parameter rows.
import { JsonEditor, TypedFields, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Button, Checkbox, Input, SearchableSelect, type SearchOption, Select } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { LinkView } from '../../http/links.mts';
import { paramFaults } from '../../services/links-params.mts';
import { FieldGroup } from './field-group.tsx';
import { faultText, type GoalPrompt, type LinkOptions, type LinkParamRow, objectOfJson, type OfferDraft } from './link-draft.mts';
import { checkValues, fieldsOfSchema, filledValues, firstValues, type ObjectSchema } from './schema-fields.mts';
import { usePartnerScope } from './scope.tsx';

interface TargetItem {
  key: string;
  title: string;
}

interface FoundItems {
  rows: TargetItem[];
  /** The live item of the asked key, or null. */
  picked: TargetItem | null;
}

/** The items that the server finds for the typed text, and the picked item although the text misses it. */
function useTargetItems(kind: string, picked: string): { options: SearchOption[]; search: (text: string) => void } {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [q, search] = useState('');
  const found = usePoll(
    async (signal) => ({ ...(await client.get<FoundItems>(scope.path('/links/targets'), { kind, q, ...(picked === '' ? {} : { key: picked }) }, signal)), kind, q, key: picked }),
    null,
    { key: `${kind}:${q}:${picked}`, skip: kind === '' },
  );
  const answer = found.data?.kind === kind ? found.data : undefined;
  if (answer === undefined) return { options: [], search };
  // The server may match more than the title, so the text of the answer finds each of its rows.
  const options: SearchOption[] = answer.rows.map((r) => ({ value: r.key, label: r.title, keywords: [answer.q] }));
  if (picked !== '' && answer.key === picked && !answer.rows.some((r) => r.key === picked)) {
    options.push(answer.picked === null ? { value: picked, label: `${picked}, not live`, disabled: true } : { value: picked, label: answer.picked.title });
  }
  return { options, search };
}

export function TargetPick({ options, value, onChange }: { options: LinkOptions; value: LinkView['target']; onChange: (t: LinkView['target']) => void }): ReactNode {
  const kind = value?.kind ?? '';
  const target = options.targets.find((t) => t.name === kind);
  const items = useTargetItems(kind, value?.key ?? '');
  const kinds = [{ value: '', label: 'Main page' }, ...options.targets.map((t) => ({ value: t.name, label: t.label }))];
  const typed = (e: FormEvent<HTMLElement>): void => {
    if (e.target instanceof HTMLInputElement) items.search(e.target.value);
  };
  const pick = (key: string): void => {
    items.search('');
    onChange({ kind, key, ...(value?.position !== undefined ? { position: value.position } : {}) });
  };
  return (
    <>
      <Select label="Opens" options={kinds} value={kind} onChange={(e) => onChange(e.target.value === '' ? null : { kind: e.target.value, key: '' })} />
      {target !== undefined ? (
        <div onChange={typed} onBlur={() => items.search('')}>
          <SearchableSelect label={target.label} placeholder="Type to search" options={items.options} value={value === null || value.key === '' ? null : value.key} onChange={pick} />
        </div>
      ) : null}
      {target?.position != null ? (
        <Input
          label={`From, ${target.position.label.toLowerCase()}`}
          type="number"
          min={0}
          max={target.position.max}
          value={value?.position ?? ''}
          onChange={(e) => onChange({ kind, key: value?.key ?? '', ...(e.currentTarget.value === '' ? {} : { position: Number(e.currentTarget.value) }) })}
        />
      ) : null}
    </>
  );
}

function OfferFields({ schema, value, onChange }: { schema: ObjectSchema; value: OfferDraft; onChange: (patch: Partial<OfferDraft>) => void }): ReactNode {
  const fields = fieldsOfSchema(schema);
  if (fields !== null) return <TypedFields fields={fields} value={value.fields} errors={checkValues(schema, value.fields).errors} onChange={(next) => onChange({ fields: filledValues(next) })} />;
  return <JsonEditor label="Offer fields" hint="A JSON object." rows={3} value={value.json ?? JSON.stringify(value.fields)} onChange={(json) => onChange({ json, fields: objectOfJson(json) ?? value.fields })} />;
}

export function OfferPick({ options, value, onChange }: { options: LinkOptions; value: OfferDraft | null; onChange: (o: OfferDraft | null) => void }): ReactNode {
  const kinds = [{ value: '', label: 'No offer' }, ...options.offers.map((o) => ({ value: o.name, label: o.label }))];
  const option = options.offers.find((o) => o.name === value?.kind);
  const pick = (kind: string): void => onChange(kind === '' ? null : { kind, fields: firstValues(options.offers.find((o) => o.name === kind)?.fields ?? {}), limit: value?.limit ?? null });
  return (
    <>
      <Select label="Offer" options={kinds} value={value?.kind ?? ''} onChange={(e) => pick(e.target.value)} />
      {value !== null ? (
        <>
          {option !== undefined ? <OfferFields schema={option.fields} value={value} onChange={(patch) => onChange({ ...value, ...patch })} /> : null}
          <Input
            label="Limit for this link"
            hint="Claims from this link at most. 0 means no limit."
            type="number"
            min={0}
            value={value.limit ?? 0}
            onChange={(e) => onChange({ ...value, limit: Number(e.currentTarget.value) > 0 ? Number(e.currentTarget.value) : null })}
          />
        </>
      ) : null}
    </>
  );
}

const ASKS = [
  { value: '', label: 'No prompt' },
  { value: 'pwa', label: 'Install the PWA' },
  { value: 'email', label: 'Add an email' },
  { value: 'telegram', label: 'Connect Telegram' },
];

export function PromptPick({ options, value, onChange }: { options: LinkOptions; value: GoalPrompt | null; onChange: (p: GoalPrompt | null) => void }): ReactNode {
  const set = (patch: Partial<GoalPrompt>): void => onChange({ ask: value?.ask ?? 'pwa', perDay: value?.perDay ?? 2, rank: value?.rank ?? 0, gate: value?.gate ?? null, ...patch });
  return (
    <FieldGroup className="lw-partners-fieldset" label="Goal prompt">
      <Select label="Ask the user to" options={ASKS} value={value?.ask ?? ''} onChange={(e) => (e.target.value === '' ? onChange(null) : set({ ask: e.target.value as GoalPrompt['ask'] }))} />
      {value !== null ? (
        <>
          <Input label="Prompts per day" type="number" min={1} max={24} value={value.perDay} onChange={(e) => set({ perDay: Number(e.currentTarget.value) })} />
          <Input label="Rank" hint="Lower asks first." type="number" min={0} max={99} value={value.rank} onChange={(e) => set({ rank: Number(e.currentTarget.value) })} />
          <Select
            label="Gate on"
            options={[{ value: '', label: 'No gate' }, ...options.counters.map((c) => ({ value: c.name, label: c.label }))]}
            value={value.gate?.counter ?? ''}
            onChange={(e) => set({ gate: e.target.value === '' ? null : { counter: e.target.value, atLeast: value.gate?.atLeast ?? 1 } })}
          />
          {value.gate !== null ? (
            <Input label="Threshold" type="number" min={1} value={value.gate.atLeast} onChange={(e) => set({ gate: { counter: value.gate?.counter ?? '', atLeast: Number(e.currentTarget.value) } })} />
          ) : null}
        </>
      ) : null}
    </FieldGroup>
  );
}

export function ParamRows({ rows, onChange }: { rows: LinkParamRow[]; onChange: (rows: LinkParamRow[]) => void }): ReactNode {
  const set = (i: number, patch: Partial<LinkParamRow>): void => onChange(rows.map((r, at) => (at === i ? { ...r, ...patch } : r)));
  const faults = paramFaults(rows);
  return (
    <FieldGroup className="lw-partners-fieldset" label="Parameters">
      {rows.map((r, i) => {
        const fault = faults[i] ?? null;
        return (
          <div key={i}>
            <div className="lw-partners-param">
              <Checkbox label={`Pass parameter ${i + 1}`} checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} />
              <Input label={`Name of parameter ${i + 1}`} value={r.name} onChange={(e) => set(i, { name: e.currentTarget.value })} />
              <Input label={`Read parameter ${i + 1} from`} hint="Empty: the same name." value={r.from ?? ''} onChange={(e) => set(i, { from: e.currentTarget.value === '' ? undefined : e.currentTarget.value })} />
              <span className="lw-partners-address">
                <Checkbox label={`Parameter ${i + 1} required`} checked={r.required} onChange={(e) => set(i, { required: e.target.checked })} />
                <Button variant="ghost" size="sm" aria-label={`Remove parameter ${i + 1}`} onClick={() => onChange(rows.filter((_, at) => at !== i))}>
                  Remove
                </Button>
              </span>
            </div>
            {fault !== null ? (
              <p className="lw-console-form-error" role="alert">
                {faultText(fault)}
              </p>
            ) : null}
          </div>
        );
      })}
      <Button variant="ghost" size="sm" onClick={() => onChange([...rows, { name: '', enabled: true, required: false }])}>
        Add parameter
      </Button>
    </FieldGroup>
  );
}
