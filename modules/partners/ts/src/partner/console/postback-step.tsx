/** @jsxImportSource react */
// The postback step of the integration wizard: up to 10 addresses, each with its method, its
// events, its parameter table, the request preview of one event and, once saved, a test send.
import { useConsole } from '@launchwrighthq/console/react';
import { messageOf } from '@launchwrighthq/kernel/errors';
import { Badge, Button, Card, Checkbox, CodePanel, CopyButton, Input, Select, Tabs, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';
import { fieldDoc } from '../../services/postback-fields.mts';
import type { PostbackRow } from './integrations-data.tsx';
import { usePartnerScope } from './scope.tsx';
import { TestSend } from './test-send.tsx';
import { FieldGroup } from './field-group.tsx';

export type ParamDraft = PostbackRow['params'][number];

export interface PostbackDraft {
  /** The list key of the draft. */
  key: string;
  /** The saved postback, or null for a new one. */
  id: string | null;
  method: 'GET' | 'POST';
  url: string;
  allEvents: boolean;
  events: string[];
  params: ParamDraft[];
}

export interface KindOption {
  name: string;
  label: string;
}

/** The most postbacks of one integration that the wizard offers. The server keeps the cap. */
export const POSTBACKS_SHOWN = 10;

let draftCount = 0;
/** A new postback. `allEvents` false: the writer may not send payments, which all events include. */
export const newPostback = ({ allEvents }: { allEvents: boolean }): PostbackDraft => ({
  key: `new-${(draftCount += 1)}`,
  id: null,
  method: 'GET',
  url: '',
  allEvents,
  events: [],
  params: [
    { name: 'click_id', source: 'field', field: 'click_id' },
    { name: 'event', source: 'field', field: 'event' },
  ],
});

export const draftOf = (p: PostbackRow): PostbackDraft => ({ key: p.id, id: p.id, method: p.method, url: p.url, allEvents: p.allEvents, events: [...p.events], params: p.params.map((x) => ({ ...x })) });

/** The body of a postback write. */
export const postbackBody = (d: PostbackDraft) => ({ method: d.method, url: d.url.trim(), allEvents: d.allEvents, events: d.allEvents ? [] : d.events, params: d.params });

/** `click_id` as `Click id`. */
const fieldLabel = (field: string): string => {
  const text = field.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const sourceOf = (p: ParamDraft): string => (p.source === 'field' ? `field:${p.field}` : p.source);

function paramFor(name: string, source: string): ParamDraft {
  if (source.startsWith('field:')) return { name, source: 'field', field: source.slice('field:'.length) };
  if (source === 'map') return { name, source: 'map', map: {} };
  if (source === 'param') return { name, source: 'param', param: '' };
  return { name, source: 'value', value: '' };
}

function ParamRow({ param, fields, kinds, onChange, onRemove }: { param: ParamDraft; fields: readonly string[]; kinds: readonly KindOption[]; onChange: (p: ParamDraft) => void; onRemove: () => void }): ReactNode {
  const options = [
    ...fields.map((f) => ({ value: `field:${f}`, label: fieldLabel(f) })),
    { value: 'value', label: 'A fixed value' },
    { value: 'map', label: 'A value per event' },
    { value: 'param', label: 'A link parameter' },
  ];
  const meaning = param.source === 'field' ? fieldDoc(param.field)?.meaning : undefined;
  return (
    <div className="lw-partners-param-row">
      <Input label="Parameter" value={param.name} maxLength={64} onChange={(e) => onChange({ ...param, name: e.currentTarget.value })} />
      <Select label={`Value of ${param.name || 'the parameter'}`} options={options} value={sourceOf(param)} onChange={(e) => onChange(paramFor(param.name, e.currentTarget.value))} />
      {param.source === 'value' ? <Input label="Value" value={param.value} maxLength={256} onChange={(e) => onChange({ ...param, value: e.currentTarget.value })} /> : null}
      {param.source === 'param' ? <Input label="Link parameter" value={param.param} maxLength={24} onChange={(e) => onChange({ ...param, param: e.currentTarget.value })} /> : null}
      <Button variant="ghost" size="sm" aria-label={`Remove ${param.name || 'the parameter'}`} onClick={onRemove}>
        Remove
      </Button>
      {meaning !== undefined ? <p className="lw-partners-muted">{meaning}</p> : null}
      {param.source === 'map'
        ? kinds.map((k) => (
            <Input key={k.name} label={`${param.name}: ${k.label}`} value={param.map[k.name] ?? ''} maxLength={256} onChange={(e) => onChange({ ...param, map: { ...param.map, [k.name]: e.currentTarget.value } })} />
          ))
        : null}
    </div>
  );
}

interface Preview {
  request: { method: 'GET' | 'POST'; url: string; body: string | null } | null;
  error: string | null;
}

/** The headers that `webhooks` outbound adds to each attempt. The secret stays a formula. */
const headerText = (method: 'GET' | 'POST', event: string): string =>
  [
    `Lw-Signature: t=<unix seconds>,v2=<hex HMAC-SHA256 of "<t>.<delivery id>.<${method === 'GET' ? 'query' : 'body'}>">`,
    `Lw-Event: ${event}`,
    'Lw-Delivery: <delivery id>',
    'User-Agent: Launchwright-Webhooks/1',
    ...(method === 'POST' ? ['Content-Type: application/json'] : []),
  ].join('\n');

const queryLines = (url: string): string => (URL.canParse(url) ? [...new URL(url).searchParams].map(([k, v]) => `${k}=${v}`).join('\n') : '');

/** The request of one sample event as the server builds it. */
function RequestPreview({ draft, kinds }: { draft: PostbackDraft; kinds: readonly KindOption[] }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const events = draft.allEvents ? kinds : kinds.filter((k) => draft.events.includes(k.name));
  const [kind, setKind] = useState('');
  const event = events.some((k) => k.name === kind) ? kind : (events[0]?.name ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  const path = scope.path('/integrations/postbacks/preview');
  const body = JSON.stringify({ method: draft.method, url: draft.url.trim(), params: draft.params, kinds: [event] });
  useEffect(() => {
    if (draft.url.trim() === '' || event === '') return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      const done = (p: Preview): void => {
        if (alive) setPreview(p);
      };
      client.post<{ rows: Array<{ request: NonNullable<Preview['request']> }> }>(path, JSON.parse(body)).then(
        (r) => done({ request: r.rows[0]?.request ?? null, error: null }),
        (err: unknown) => done({ request: null, error: messageOf(err) }),
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [body, client, path, draft.url, event]);
  const request = preview?.request;
  return (
    <section className="lw-partners-preview" aria-label="Request, as it will be sent">
      <Select label="Event to preview" options={events.map((k) => ({ value: k.name, label: k.label }))} value={event} onChange={(e) => setKind(e.currentTarget.value)} />
      {preview?.error ? <p className="lw-console-form-error">{preview.error}</p> : null}
      {request ? (
        <>
          <span className="lw-partners-address">
            <Badge tone="primary">{request.method}</Badge>
            <code className="lw-partners-mono" data-testid="preview-url">
              {request.url}
            </code>
            <CopyButton text={request.url} label="Copy" />
          </span>
          <Tabs
            label="Request parts"
            items={[
              { id: 'params', label: request.method === 'GET' ? 'Params' : 'Body', content: () => <CodePanel label={request.method === 'GET' ? 'query' : 'json'} code={request.body ?? queryLines(request.url)} /> },
              { id: 'headers', label: 'Headers', content: () => <CodePanel label="headers" code={headerText(request.method, event)} /> },
            ]}
          />
          <p className="lw-partners-muted">One event at a time: a value that this event does not carry is left out.</p>
        </>
      ) : null}
    </section>
  );
}

export interface PostbackEditorProps {
  draft: PostbackDraft;
  index: number;
  integrationId: string | null;
  fields: readonly string[];
  kinds: readonly KindOption[];
  /** The writer may send all events. */
  canSendAll: boolean;
  onChange: (d: PostbackDraft) => void;
  onRemove: () => void;
}

function PostbackEditor({ draft, index, integrationId, fields, kinds, canSendAll, onChange, onRemove }: PostbackEditorProps): ReactNode {
  const set = (patch: Partial<PostbackDraft>): void => onChange({ ...draft, ...patch });
  const mapKinds = draft.allEvents ? kinds : kinds.filter((k) => draft.events.includes(k.name));
  return (
    <Card title={index === 0 ? 'First postback' : `Postback ${index + 1}`} actions={<Button variant="ghost" size="sm" onClick={onRemove}>Remove postback</Button>}>
      <Input label="Address" type="url" placeholder="https://tracker.example/pb?cid={click_id}" value={draft.url} onChange={(e) => set({ url: e.currentTarget.value })} />
      <ToggleGroup label="Method" value={draft.method} onChange={(v) => set({ method: v === 'POST' ? 'POST' : 'GET' })} items={[{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }]} />
      <ToggleGroup label="Events" value={draft.allEvents ? 'all' : 'chosen'} onChange={(v) => set({ allEvents: v === 'all' })} items={[...(canSendAll || draft.allEvents ? [{ value: 'all', label: 'All events' }] : []), { value: 'chosen', label: 'Chosen' }]} />
      {draft.allEvents ? null : (
        <div className="lw-partners-chips" role="group" aria-label="Chosen events">
          {kinds.map((k) => (
            <Checkbox key={k.name} label={k.label} checked={draft.events.includes(k.name)} onChange={(e) => set({ events: e.currentTarget.checked ? [...draft.events, k.name] : draft.events.filter((x) => x !== k.name) })} />
          ))}
        </div>
      )}
      <FieldGroup className="lw-partners-fieldset" label={`Parameters, sent as the ${draft.method === 'GET' ? 'query string' : 'JSON body'}`}>
        {draft.params.map((p, i) => (
          <ParamRow
            key={i}
            param={p}
            fields={fields}
            kinds={mapKinds}
            onChange={(next) => set({ params: draft.params.map((x, j) => (j === i ? next : x)) })}
            onRemove={() => set({ params: draft.params.filter((_, j) => j !== i) })}
          />
        ))}
        <Button variant="ghost" size="sm" onClick={() => set({ params: [...draft.params, { name: '', source: 'value', value: '' }] })}>
          Add parameter
        </Button>
      </FieldGroup>
      <RequestPreview draft={draft} kinds={kinds} />
      {integrationId !== null && draft.id !== null ? <TestSend integrationId={integrationId} postbackId={draft.id} kinds={mapKinds} /> : <p className="lw-partners-muted">The test send comes after the first save.</p>}
    </Card>
  );
}

export interface PostbackStepProps {
  integrationId: string | null;
  drafts: readonly PostbackDraft[];
  fields: readonly string[];
  kinds: readonly KindOption[];
  /** The writer may send all events: it holds `payments.read`. */
  canSendAll: boolean;
  onChange: (drafts: PostbackDraft[]) => void;
}

export function PostbackStep({ integrationId, drafts: list, fields, kinds, canSendAll, onChange }: PostbackStepProps): ReactNode {
  return (
    <>
      {list.map((d, i) => (
        <PostbackEditor
          key={d.key}
          draft={d}
          index={i}
          integrationId={integrationId}
          fields={fields}
          kinds={kinds}
          canSendAll={canSendAll}
          onChange={(next) => onChange(list.map((x) => (x.key === d.key ? next : x)))}
          onRemove={() => onChange(list.filter((x) => x.key !== d.key))}
        />
      ))}
      {list.length < POSTBACKS_SHOWN ? (
        <Button variant="secondary" onClick={() => onChange([...list, newPostback({ allEvents: canSendAll })])}>
          Add postback
        </Button>
      ) : null}
    </>
  );
}
