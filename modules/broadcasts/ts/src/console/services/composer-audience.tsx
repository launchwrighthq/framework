// The audience of the composer: a typed field per core criterion, or a JSON editor for any other
// key, the criteria as chips, and the live count of the people that match.
import { ChipMultiPicker, ChipPicker, FormField, FormSection, JsonEditor, StatePill, useConsole, usePoll } from '@launchwrighthq/console/react';
import { useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { parseJson } from './composer-draft.mts';

/** One criterion of `GET /broadcasts/options`. */
export interface CriterionOption {
  key: string;
  label: string;
}

type Criteria = Record<string, unknown>;
type Span = { minDays?: number; maxDays?: number };

/** The criteria that have a typed field. Another key, such as `tenants`, needs the JSON editor. */
const TYPED = new Set(['locales', 'channels', 'signupAge', 'lastSeen', 'roles']);

/** The criteria object of the text, or null when the text is no JSON object. */
function criteriaOf(text: string): Criteria | null {
  const parsed = parseJson(text);
  if (!('value' in parsed) || parsed.value === null || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return null;
  return parsed.value as Criteria;
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const spanOf = (value: unknown): Span => (value !== null && typeof value === 'object' ? (value as Span) : {});

function spanText(span: Span): string {
  const { minDays, maxDays } = span;
  if (minDays !== undefined && maxDays !== undefined) return `${minDays} to ${maxDays} days ago`;
  if (minDays !== undefined) return `${minDays} days ago or more`;
  return `in the last ${maxDays ?? 0} days`;
}

/** The criteria in words, one chip each. No criterion is everyone. */
export function audienceChips(text: string, options: readonly CriterionOption[]): string[] {
  const c = criteriaOf(text);
  if (c === null) return [];
  const words = Object.entries(c).map(([key, value]) => {
    if (key === 'locales') return `Locale ${list(value).join(', ')}`;
    if (key === 'channels') return `Reached on ${list(value).join(', ')}`;
    if (key === 'roles') return `Role ${list(value).join(', ')}`;
    if (key === 'signupAge') return `Signed up ${spanText(spanOf(value))}`;
    if (key === 'lastSeen') return `Last seen ${spanText(spanOf(value))}`;
    return options.find((o) => o.key === key)?.label ?? key;
  });
  return words.length === 0 ? ['Everyone'] : words;
}

/** The live count of the people that `criteria` gives. It reads again 400 ms after the last change. */
export function AudienceCount({ criteria }: { criteria: string }): ReactNode {
  const { client } = useConsole();
  const [text, setText] = useState(criteria);
  useEffect(() => {
    const t = setTimeout(() => setText(criteria), 400);
    return () => clearTimeout(t);
  }, [criteria]);
  const parsed = parseJson(text);
  const read = useCallback(async () => {
    const value = parseJson(text);
    return client.post<{ count: number }>('/broadcasts/audience/count', { criteria: 'value' in value ? value.value : {} });
  }, [client, text]);
  const poll = usePoll(read, null, { key: text, skip: 'error' in parsed });
  let body: ReactNode;
  if ('error' in parsed) body = <p role="alert">The criteria are not JSON: {parsed.error}</p>;
  else if (poll.error !== null) body = <p role="alert">The count did not load: {poll.error.message}</p>;
  else
    body = (
      <p aria-live="polite">
        {poll.data === undefined ? (
          'Counting the audience.'
        ) : (
          <>
            <strong className="lw-broadcast-reach-value">{poll.data.count.toLocaleString('en-US')}</strong> people match.
          </>
        )}
      </p>
    );
  return (
    <div className="lw-broadcast-reach">
      <span className="lw-broadcast-reach-label">Reach now</span>
      {body}
    </div>
  );
}

/** A list of words split by commas. It keeps the typed text, so a trailing comma stays while the operator types. */
function ListField({ label, info, value, onChange }: { label: string; info: string; value: string[]; onChange: (next: string[]) => void }): ReactNode {
  const k = useKitClass('input');
  const [typed, setTyped] = useState(value.join(', '));
  return (
    <FormField label={label} info={info}>
      {(control) => (
        <input
          {...control}
          className={k('field')}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            onChange(
              e.target.value
                .split(',')
                .map((w) => w.trim())
                .filter((w) => w !== ''),
            );
          }}
        />
      )}
    </FormField>
  );
}

/** A span of days: at least and at most. */
function SpanFields({ label, value, onChange }: { label: string; value: Span; onChange: (next: Span) => void }): ReactNode {
  const k = useKitClass('input');
  const day = (key: keyof Span, text: string): void => {
    const next = { ...value };
    if (text === '') delete next[key];
    else next[key] = Math.max(0, Math.trunc(Number(text)));
    onChange(next);
  };
  return (
    <>
      <FormField label={`${label}, at least (days ago)`}>
        {(control) => <input {...control} className={k('field')} type="number" min={0} inputMode="numeric" value={value.minDays ?? ''} onChange={(e) => day('minDays', e.target.value)} />}
      </FormField>
      <FormField label={`${label}, at most (days ago)`}>
        {(control) => <input {...control} className={k('field')} type="number" min={0} inputMode="numeric" value={value.maxDays ?? ''} onChange={(e) => day('maxDays', e.target.value)} />}
      </FormField>
    </>
  );
}

interface CriteriaFieldsProps {
  criteria: Criteria;
  keys: ReadonlySet<string>;
  channels: readonly string[];
  set: (key: string, value: unknown) => void;
}

/** One typed field per core criterion that the server offers. An empty field drops its criterion. */
function CriteriaFields({ criteria, keys, channels, set }: CriteriaFieldsProps): ReactNode {
  const words = (key: string) => (next: string[]) => set(key, next.length === 0 ? undefined : next);
  const span = (key: string) => (next: Span) => set(key, next.minDays === undefined && next.maxDays === undefined ? undefined : next);
  return (
    <>
      {keys.has('channels') && channels.length > 0 ? (
        <div className="lw-console-field" data-wide="true">
          <span className="lw-console-field-head">Reached on</span>
          <ChipMultiPicker label="Reached on" options={channels.map((c) => ({ value: c, label: c }))} value={list(criteria.channels)} onChange={words('channels')} />
        </div>
      ) : null}
      {keys.has('locales') ? <ListField label="Locales" info="Language codes split by commas, for example en, de. A code matches its regional forms too." value={list(criteria.locales)} onChange={words('locales')} /> : null}
      {keys.has('roles') ? <ListField label="Roles" info="Role slugs split by commas. A person with one of them matches." value={list(criteria.roles)} onChange={words('roles')} /> : null}
      {keys.has('signupAge') ? <SpanFields label="Signed up" value={spanOf(criteria.signupAge)} onChange={span('signupAge')} /> : null}
      {keys.has('lastSeen') ? <SpanFields label="Last seen" value={spanOf(criteria.lastSeen)} onChange={span('lastSeen')} /> : null}
    </>
  );
}

export interface AudienceSectionProps {
  /** The criteria as JSON text. */
  criteria: string;
  onChange: (criteria: string) => void;
  options: readonly CriterionOption[];
  channels: readonly string[];
}

/** The "Who gets it" card: the criteria fields or their JSON, the chips of the criteria and the reach. */
export function AudienceSection({ criteria, onChange, options, channels }: AudienceSectionProps): ReactNode {
  const parsed = criteriaOf(criteria);
  const typed = parsed !== null && Object.keys(parsed).every((key) => TYPED.has(key));
  const [mode, setMode] = useState<'fields' | 'json'>(typed ? 'fields' : 'json');
  const fields = mode === 'fields' && typed;
  const keys = new Set(options.map((o) => o.key).filter((key) => TYPED.has(key)));
  const set = (key: string, value: unknown): void => {
    const next: Criteria = { ...parsed };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange(JSON.stringify(next, null, 2));
  };
  return (
    <FormSection
      title="Who gets it"
      info="Everyone of the tenant gets the campaign unless a criterion narrows it. All criteria must match."
      columns={2}
      actions={<ChipPicker label="Criteria editor" options={[{ value: 'fields', label: 'Fields' }, { value: 'json', label: 'JSON' }]} value={fields ? 'fields' : 'json'} onChange={(next) => setMode(next === 'fields' ? 'fields' : 'json')} />}
    >
      {fields && parsed !== null ? (
        <CriteriaFields criteria={parsed} keys={keys} channels={channels} set={set} />
      ) : (
        <JsonEditor
          label="Criteria"
          value={criteria}
          onChange={onChange}
          rows={6}
          {...(options.length === 0 ? {} : { info: options.map((o) => `${o.key}: ${o.label}`).join('. ') })}
          {...(typed ? {} : { hint: 'The fields hold locales, channels, roles, sign-up age and last seen. Another key stays in JSON.' })}
        />
      )}
      <div className="lw-console-field" data-wide="true">
        <span className="lw-console-field-head">Audience</span>
        <div className="lw-broadcast-chips" role="list" aria-label="Audience">
          {audienceChips(criteria, options).map((chip) => (
            <span key={chip} role="listitem">
              <StatePill tone="neutral">{chip}</StatePill>
            </span>
          ))}
        </div>
      </div>
      <div data-wide="true">
        <AudienceCount criteria={criteria} />
      </div>
    </FormSection>
  );
}
