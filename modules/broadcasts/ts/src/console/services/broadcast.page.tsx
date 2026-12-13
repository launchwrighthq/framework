// The composer: the words per locale with a translation draft, the
// channels, the audience with a live count, the A/B test, the templates and the send time.
import { consolePage, useConsole, useNavigate, useParams, usePoll, useWrite, type Write } from '@launchwrighthq/console/react';
import { messageOf } from '@launchwrighthq/kernel/errors';
import { BlockSkeleton, Button, Checkbox, Input, Select, Textarea } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { CampaignView } from '../../http/campaigns.mts';
import type { Message, Words } from '../../services/words.mts';
import type { TemplateView } from '../http/broadcasts.mts';

export const meta = consolePage({
  path: '/broadcasts/:id',
  permission: 'broadcasts.read',
  title: 'Broadcast',
});

/** The answer of `GET /broadcasts/options`. */
export interface ComposerOptions {
  criteria: Array<{ key: string; label: string }>;
  channels: string[];
  translate: boolean;
  abtests: boolean;
}

/** What the composer edits. */
export interface Draft {
  name: string;
  channels: string[];
  criteria: string;
  words: Words;
  abtest: string;
  groupWords: string;
  sendAt: string;
}

const EMPTY: Draft = { name: '', channels: [], criteria: '{}', words: { fallback: 'en', byLocale: { en: { text: '' } } }, abtest: '', groupWords: '', sendAt: '' };

/** The JSON of a text field, or the error text. */
function parseJson(text: string): { value: unknown } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

const draftOf = (c: CampaignView): Draft => ({
  name: c.name,
  channels: c.channels,
  criteria: JSON.stringify(c.audience.criteria, null, 2),
  words: c.words,
  abtest: c.abtest ?? '',
  groupWords: c.groupWords === null ? '' : JSON.stringify(c.groupWords, null, 2),
  sendAt: '',
});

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
    const criteria = parseJson(text);
    return client.post<{ count: number }>('/broadcasts/audience/count', { criteria: 'value' in criteria ? criteria.value : {} });
  }, [client, text]);
  const poll = usePoll(read, null, { key: text, skip: 'error' in parsed });
  if ('error' in parsed) return <p role="alert">The criteria are not JSON: {parsed.error}</p>;
  if (poll.error !== null) return <p role="alert">The count did not load: {poll.error.message}</p>;
  return <p aria-live="polite">{poll.data === undefined ? 'Counting the audience.' : `${poll.data.count} people match.`}</p>;
}

/** The message of one locale. */
function MessageFields({ locale, message, onChange }: { locale: string; message: Message; onChange: (m: Message) => void }): ReactNode {
  return (
    <fieldset>
      <legend>{locale}</legend>
      <Input
        label={`Title (${locale})`}
        value={message.title ?? ''}
        onChange={(e) => {
          const next: Message = { ...message, title: e.target.value };
          if (e.target.value === '') delete next.title;
          onChange(next);
        }}
      />
      <Textarea label={`Text (${locale})`} value={message.text} onChange={(e) => onChange({ ...message, text: e.target.value })} />
      <Input
        label={`Button label (${locale})`}
        value={message.action?.label ?? ''}
        onChange={(e) => onChange({ ...message, action: { label: e.target.value, url: message.action?.url ?? '' } })}
      />
      <Input
        label={`Button link (${locale})`}
        value={message.action?.url ?? ''}
        onChange={(e) => onChange({ ...message, action: { label: message.action?.label ?? '', url: e.target.value } })}
      />
    </fieldset>
  );
}

/** The body that `POST` and `PATCH /broadcasts` take, or the error of a JSON field. */
export function bodyOf(d: Draft): { body: Record<string, unknown> } | { error: string } {
  const criteria = parseJson(d.criteria);
  if ('error' in criteria) return { error: `Criteria: ${criteria.error}` };
  const groupWords = d.groupWords.trim() === '' ? { value: null } : parseJson(d.groupWords);
  if ('error' in groupWords) return { error: `Group words: ${groupWords.error}` };
  const byLocale: Words['byLocale'] = {};
  for (const [locale, m] of Object.entries(d.words.byLocale)) {
    const { action, ...rest } = m;
    byLocale[locale] = action === undefined || (action.label === '' && action.url === '') ? rest : { ...rest, action };
  }
  return {
    body: {
      name: d.name,
      channels: d.channels,
      audience: { criteria: criteria.value },
      words: { ...d.words, byLocale },
      abtest: d.abtest.trim() === '' ? null : d.abtest.trim(),
      groupWords: groupWords.value,
    },
  };
}

/** The page: the composer of the campaign of the path, or of a new one at `/broadcasts/new`. */
export default function Broadcast(): ReactNode {
  const { id = 'new' } = useParams();
  return <Composer id={id} />;
}

/** What a section of the composer gets: the draft, its setter, and whether the campaign can change. */
interface SectionProps {
  draft: Draft;
  onChange: (d: Draft) => void;
  editable: boolean;
}

/** The template picker and the channel boxes. */
function ChannelFields({ draft, onChange, editable, templates, channels }: SectionProps & { templates: TemplateView[]; channels: string[] }): ReactNode {
  return (
    <>
      {templates.length > 0 && editable ? (
        <Select
          label="Start from a template"
          placeholder="Pick a template"
          options={templates.map((t) => ({ value: t.id, label: t.name }))}
          onChange={(e) => {
            const t = templates.find((r) => r.id === e.target.value);
            if (t !== undefined) onChange({ ...draft, channels: t.channels, words: t.words });
          }}
        />
      ) : null}
      <fieldset>
        <legend>Channels</legend>
        {channels.map((c) => (
          <Checkbox
            key={c}
            label={c}
            checked={draft.channels.includes(c)}
            disabled={!editable}
            onChange={(e) => onChange({ ...draft, channels: e.target.checked ? [...draft.channels, c] : draft.channels.filter((x) => x !== c) })}
          />
        ))}
      </fieldset>
    </>
  );
}

/** The fallback locale, the message of each locale, a new locale and the translate button. */
function WordsFields({
  draft,
  onChange,
  editable,
  setMessage,
  translate,
}: SectionProps & { setMessage: (locale: string, m: Message) => void; translate: Write<[Draft], unknown> | undefined }): ReactNode {
  const [newLocale, setNewLocale] = useState('');
  return (
    <fieldset>
      <legend>Words</legend>
      <Select
        label="Fallback locale"
        value={draft.words.fallback}
        disabled={!editable}
        options={Object.keys(draft.words.byLocale).map((l) => ({ value: l, label: l }))}
        onChange={(e) => onChange({ ...draft, words: { ...draft.words, fallback: e.target.value } })}
      />
      {Object.entries(draft.words.byLocale).map(([locale, m]) => (
        <MessageFields key={locale} locale={locale} message={m} onChange={(next) => setMessage(locale, next)} />
      ))}
      {editable ? (
        <>
          <Input label="Add a locale" value={newLocale} placeholder="de" onChange={(e) => setNewLocale(e.target.value.trim())} />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={newLocale === '' || draft.words.byLocale[newLocale] !== undefined}
            onClick={() => {
              setMessage(newLocale, { text: '' });
              setNewLocale('');
            }}
          >
            Add locale
          </Button>
          {translate !== undefined ? (
            <Button type="button" size="sm" variant="secondary" loading={translate.busy} onClick={() => void translate.run(draft)}>
              Translate from {draft.words.fallback}
            </Button>
          ) : null}
        </>
      ) : null}
    </fieldset>
  );
}

/** The criteria keys, the criteria JSON with its live count, and the A/B test fields. */
function AudienceFields({ draft, onChange, editable, criteria, abtests }: SectionProps & { criteria: ComposerOptions['criteria']; abtests: boolean }): ReactNode {
  return (
    <>
      <fieldset>
        <legend>Audience</legend>
        <ul aria-label="Criteria">
          {criteria.map((c) => (
            <li key={c.key}>
              <code>{c.key}</code>: {c.label}
            </li>
          ))}
        </ul>
        <Textarea label="Criteria (JSON)" value={draft.criteria} disabled={!editable} onChange={(e) => onChange({ ...draft, criteria: e.target.value })} />
        <AudienceCount criteria={draft.criteria} />
      </fieldset>
      {abtests ? (
        <fieldset>
          <legend>A/B test</legend>
          <Input label="Test name" value={draft.abtest} disabled={!editable} onChange={(e) => onChange({ ...draft, abtest: e.target.value })} />
          <Textarea label="Words per group (JSON)" value={draft.groupWords} disabled={!editable} onChange={(e) => onChange({ ...draft, groupWords: e.target.value })} />
        </fieldset>
      ) : null}
    </>
  );
}

/** The send time and the save, template and send buttons. Each button needs its permission. */
function SendActions({
  draft,
  onChange,
  save,
  saveTemplate,
  send,
  onSent,
}: Omit<SectionProps, 'editable'> & { save: Write<[Draft], unknown>; saveTemplate: Write<[Draft], unknown>; send: Write<[Draft], unknown>; onSent: () => void }): ReactNode {
  const { can } = useConsole();
  return (
    <>
      <Input label="Send at (empty: now)" type="datetime-local" value={draft.sendAt} onChange={(e) => onChange({ ...draft, sendAt: e.target.value })} />
      <Button type="submit" loading={save.busy}>
        Save draft
      </Button>
      {can('broadcasts.templates.write') ? (
        <Button type="button" variant="secondary" loading={saveTemplate.busy} onClick={() => void saveTemplate.run(draft)}>
          Save as template
        </Button>
      ) : null}
      {can('broadcasts.send') ? (
        <Button
          type="button"
          variant="primary"
          loading={send.busy}
          onClick={() =>
            void send.run(draft).then((sent) => {
              if (sent !== undefined) onSent();
            })
          }
        >
          {draft.sendAt === '' ? 'Send now' : 'Schedule'}
        </Button>
      ) : null}
    </>
  );
}

/** The writes of the composer: save, send, translate and save as template. */
function useComposerWrites(id: string, isNew: boolean, setDraft: (update: (was: Draft) => Draft) => void, refreshTemplates: () => void) {
  const { client } = useConsole();
  const save = useWrite(async (d: Draft) => {
    const made = bodyOf(d);
    if ('error' in made) throw new Error(made.error);
    return isNew ? client.post<CampaignView>('/broadcasts', made.body) : client.request<CampaignView>('PATCH', `/broadcasts/${id}`, { body: made.body });
  });
  const send = useWrite(async (d: Draft) => {
    const saved = await save.run(d);
    if (saved === undefined) throw new Error('The campaign was not saved.');
    return client.post<CampaignView>(`/broadcasts/${saved.id}/send`, d.sendAt === '' ? {} : { at: new Date(d.sendAt).toISOString() });
  });
  const translate = useWrite(async (d: Draft) => {
    const from = d.words.fallback;
    const source = d.words.byLocale[from];
    const to = Object.keys(d.words.byLocale).filter((l) => l !== from);
    if (source === undefined || to.length === 0) throw new Error('Add a second locale first.');
    return client.post<{ drafts: Record<string, Message> }>('/broadcasts/translate', { from, to, message: source });
  }, {
    done: 'The drafts are in. Read each one before you send.',
    onDone: (r) => setDraft((was) => ({ ...was, words: { ...was.words, byLocale: { ...was.words.byLocale, ...r.drafts } } })),
  });
  const saveTemplate = useWrite(async (d: Draft) => client.post<TemplateView>('/broadcasts/templates', { name: d.name, channels: d.channels, words: d.words }), {
    onDone: () => refreshTemplates(),
    refusals: { 'broadcasts.template.exists': 'A template has this name already.' },
  });
  return { save, send, translate, saveTemplate };
}

/** The placeholder height of a campaign that reads: the name, the channels and the first locale of the composer. */
const COMPOSER_HEIGHT = 480;

/** The composer of campaign `id`, or of a new campaign when `id` is `new`. */
export function Composer({ id }: { id: string }): ReactNode {
  const { client, can } = useConsole();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const options = usePoll(useCallback((signal: AbortSignal) => client.get<ComposerOptions>('/broadcasts/options', undefined, signal), [client]), null, { cacheKey: 'broadcasts.options' });
  const templates = usePoll(useCallback((signal: AbortSignal) => client.get<{ rows: TemplateView[] }>('/broadcasts/templates', undefined, signal), [client]), null);
  const campaign = usePoll(
    useCallback((signal: AbortSignal) => client.get<CampaignView>(`/broadcasts/${encodeURIComponent(id)}`, undefined, signal), [client, id]),
    null,
    { key: id, skip: isNew },
  );
  const [draft, setDraft] = useState<Draft>(EMPTY);
  useEffect(() => {
    if (campaign.data !== undefined) setDraft(draftOf(campaign.data));
  }, [campaign.data]);
  const editable = isNew || campaign.data?.state === 'draft' || campaign.data?.state === 'scheduled';
  const { save, send, translate, saveTemplate } = useComposerWrites(id, isNew, setDraft, () => templates.refresh());

  const setMessage = (locale: string, m: Message) => setDraft((was) => ({ ...was, words: { ...was.words, byLocale: { ...was.words.byLocale, [locale]: m } } }));
  const opts = options.data;
  if (!isNew && campaign.data === undefined) return campaign.error === null ? <BlockSkeleton height={COMPOSER_HEIGHT} /> : <p role="alert">The campaign did not load: {campaign.error.message}</p>;
  const section = { draft, onChange: setDraft, editable };
  return (
    <form
      aria-label="Composer"
      onSubmit={(e) => {
        e.preventDefault();
        void save.run(draft).then((saved) => {
          if (saved !== undefined && isNew) void navigate(`/broadcasts/${saved.id}`);
        });
      }}
    >
      {campaign.data !== undefined ? <p>State: {campaign.data.state}</p> : null}
      <Input label="Name" value={draft.name} disabled={!editable} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <ChannelFields {...section} templates={templates.data?.rows ?? []} channels={opts?.channels ?? []} />
      <WordsFields {...section} setMessage={setMessage} translate={opts?.translate === true ? translate : undefined} />
      <AudienceFields {...section} criteria={opts?.criteria ?? []} abtests={opts?.abtests === true} />
      {editable && can('broadcasts.write') ? (
        <SendActions draft={draft} onChange={setDraft} save={save} saveTemplate={saveTemplate} send={send} onSent={() => void navigate('/broadcasts')} />
      ) : null}
    </form>
  );
}
