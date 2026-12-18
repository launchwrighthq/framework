// The composer: the message per locale with a translation draft and a live phone preview, the
// send time, the audience with a live count, the A/B test, and the actions in a sticky footer.
import {
  ActionButton,
  ChipPicker,
  consolePage,
  DateField,
  FormField,
  FormLayout,
  FormSection,
  JsonEditor,
  PageHeader,
  PhonePreview,
  StatePill,
  useConsole,
  useNavigate,
  useParams,
  usePoll,
  useWrite,
  type Write,
} from '@launchwrighthq/console/react';
import { BlockSkeleton, Button, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { CampaignView } from '../../http/campaigns.mts';
import type { Message } from '../../services/words.mts';
import type { TemplateView } from '../http/broadcasts.mts';
import { STATE_PILLS } from './campaign-states.mts';
import { AudienceSection, audienceChips } from './composer-audience.tsx';
import { COMPOSER_CSS } from './composer-css.mts';
import { bodyOf, type ComposerOptions, type Draft, draftOf, EMPTY_DRAFT, sendTime } from './composer-draft.mts';
import { MessageSection } from './composer-message.tsx';

export { AudienceCount } from './composer-audience.tsx';
export { bodyOf, type ComposerOptions, type Draft } from './composer-draft.mts';

export const meta = consolePage({
  path: '/broadcasts/:id',
  permission: 'broadcasts.read',
  title: 'Broadcast',
});

/** The page: the composer of the campaign of the path, or of a new one at `/broadcasts/new`. */
export default function Broadcast(): ReactNode {
  const { id = 'new' } = useParams();
  return <Composer id={id} />;
}

/** The send time: now, or a time in UTC from the kit date control. */
function WhenSection({ sendAt, onChange }: { sendAt: string; onChange: (sendAt: string) => void }): ReactNode {
  const [timed, setTimed] = useState(sendAt !== '');
  return (
    <FormSection title="When" info="A campaign with a time waits in the Scheduled state until then. The time is UTC.">
      <ChipPicker
        label="When"
        options={[
          { value: 'now', label: 'Now' },
          { value: 'at', label: 'At a time' },
        ]}
        value={timed ? 'at' : 'now'}
        onChange={(next) => {
          setTimed(next === 'at');
          if (next === 'now') onChange('');
        }}
      />
      {timed ? <DateField label="Send at (UTC)" mode="datetime" value={sendAt} onChange={onChange} placeholder="Pick a day and a time" /> : null}
    </FormSection>
  );
}

/** The A/B test that splits the audience, and the words of each group as JSON. */
function AbtestSection({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }): ReactNode {
  const k = useKitClass('input');
  return (
    <FormSection title="A/B test" info="Each group of the test can get its own words. A group with no words gets the message above." columns={2}>
      <FormField label="Test name" hint="Empty: no test.">
        {(control) => <input {...control} className={k('field')} value={draft.abtest} placeholder="weekend.copy" onChange={(e) => onChange({ ...draft, abtest: e.target.value })} />}
      </FormField>
      <JsonEditor label="Words per group" value={draft.groupWords} onChange={(groupWords) => onChange({ ...draft, groupWords })} rows={6} hint='For example {"b": {"fallback": "en", "byLocale": {"en": {"text": "Hi"}}}}' />
    </FormSection>
  );
}

/** The phone preview of the language on screen, and what the campaign sends in words. */
function Aside({ draft, locale, criteria }: { draft: Draft; locale: string; criteria: ComposerOptions['criteria'] }): ReactNode {
  const m: Message = draft.words.byLocale[locale] ?? { text: '' };
  const label = m.action?.label ?? '';
  return (
    <div className="lw-broadcast-aside">
      <h2>Preview</h2>
      <PhonePreview title={m.title ?? ''} body={m.text} image={m.image === undefined || m.image === '' ? null : m.image} buttons={label === '' ? [] : [label]} />
      <h2>What this sends</h2>
      <dl className="lw-broadcast-summary">
        <dt>Channels</dt>
        <dd>{draft.channels.length === 0 ? 'None picked' : draft.channels.join(', ')}</dd>
        <dt>Languages</dt>
        <dd>{`${Object.keys(draft.words.byLocale).join(', ')}, fallback ${draft.words.fallback}`}</dd>
        <dt>Button</dt>
        <dd>{label === '' ? 'Opens nothing' : `${label}, opens ${m.action?.url ?? ''}`}</dd>
        <dt>When</dt>
        <dd>{draft.sendAt === '' ? 'Now' : `${draft.sendAt.replace('T', ' ')} UTC`}</dd>
        <dt>Audience</dt>
        <dd>{audienceChips(draft.criteria, criteria).join(', ') || 'The criteria are not JSON'}</dd>
      </dl>
    </div>
  );
}

interface FooterProps {
  draft: Draft;
  save: Write<[Draft], unknown>;
  saveTemplate: Write<[Draft], unknown>;
  send: Write<[Draft, string | null], unknown>;
  onSent: () => void;
}

/** Save as template, save the draft, schedule and send now. Each button needs its permission. */
function Footer({ draft, save, saveTemplate, send, onSent }: FooterProps): ReactNode {
  const { can } = useConsole();
  const run = (at: string | null): void =>
    void send.run(draft, at).then((sent) => {
      if (sent !== undefined) onSent();
    });
  return (
    <>
      {can('broadcasts.templates.write') ? (
        <Button type="button" variant="ghost" loading={saveTemplate.busy} onClick={() => void saveTemplate.run(draft)}>
          Save as template
        </Button>
      ) : null}
      <Button type="submit" variant="secondary" loading={save.busy}>
        Save draft
      </Button>
      {can('broadcasts.send') ? (
        <>
          <ActionButton icon="clock" type="button" variant="secondary" disabled={draft.sendAt === '' || send.busy} onClick={() => run(sendTime(draft.sendAt))}>
            Schedule
          </ActionButton>
          <ActionButton icon="send" type="button" variant="primary" loading={send.busy} onClick={() => run(null)}>
            Send now
          </ActionButton>
        </>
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
  const send = useWrite(async (d: Draft, at: string | null) => {
    const saved = await save.run(d);
    if (saved === undefined) throw new Error('The campaign was not saved.');
    return client.post<CampaignView>(`/broadcasts/${saved.id}/send`, at === null ? {} : { at });
  });
  const translate = useWrite(
    async (d: Draft) => {
      const from = d.words.fallback;
      const source = d.words.byLocale[from];
      const to = Object.keys(d.words.byLocale).filter((l) => l !== from);
      if (source === undefined || to.length === 0) throw new Error('Add a second locale first.');
      return client.post<{ drafts: Record<string, Message> }>('/broadcasts/translate', { from, to, message: source });
    },
    {
      done: 'The drafts are in. Read each one before you send.',
      onDone: (r) => setDraft((was) => ({ ...was, words: { ...was.words, byLocale: { ...was.words.byLocale, ...r.drafts } } })),
    },
  );
  const saveTemplate = useWrite(async (d: Draft) => client.post<TemplateView>('/broadcasts/templates', { name: d.name, channels: d.channels, words: d.words }), {
    onDone: () => refreshTemplates(),
    refusals: { 'broadcasts.template.exists': 'A template has this name already.' },
  });
  return { save, send, translate, saveTemplate };
}

/** The placeholder height of a campaign that reads: the message card of the composer. */
const COMPOSER_HEIGHT = 480;

/** The composer of campaign `id`, or of a new campaign when `id` is `new`. A campaign past `scheduled` shows read only. */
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
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [locale, setLocale] = useState(EMPTY_DRAFT.words.fallback);
  // The fields keep their own typed text, so they mount once the draft holds the campaign.
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    if (campaign.data === undefined) return;
    const next = draftOf(campaign.data);
    setDraft(next);
    setLocale(next.words.fallback);
    setLoaded(campaign.data.id);
  }, [campaign.data]);
  const editable = isNew || campaign.data?.state === 'draft' || campaign.data?.state === 'scheduled';
  const { save, send, translate, saveTemplate } = useComposerWrites(id, isNew, setDraft, () => templates.refresh());
  const opts = options.data;
  if (!isNew && (campaign.data === undefined || loaded !== campaign.data.id)) return campaign.error === null ? <BlockSkeleton height={COMPOSER_HEIGHT} /> : <p role="alert">The campaign did not load: {campaign.error.message}</p>;
  const state = campaign.data?.state;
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
      <style href="lw-broadcast-composer" precedence="default">
        {COMPOSER_CSS}
      </style>
      <PageHeader title={campaign.data?.name ?? 'New broadcast'} actions={state === undefined ? undefined : <StatePill tone={STATE_PILLS[state].tone}>{STATE_PILLS[state].label}</StatePill>} />
      <FormLayout
        aside={<Aside draft={draft} locale={locale} criteria={opts?.criteria ?? []} />}
        footer={editable && can('broadcasts.write') ? <Footer draft={draft} save={save} saveTemplate={saveTemplate} send={send} onSent={() => void navigate('/broadcasts')} /> : undefined}
      >
        <div className="lw-broadcast-sections" inert={!editable}>
          <MessageSection
            draft={draft}
            onChange={setDraft}
            locale={locale}
            onLocale={setLocale}
            templates={editable ? (templates.data?.rows ?? []) : []}
            channels={opts?.channels ?? []}
            translate={opts?.translate === true ? translate : undefined}
          />
          <WhenSection sendAt={draft.sendAt} onChange={(sendAt) => setDraft((was) => ({ ...was, sendAt }))} />
          <AudienceSection criteria={draft.criteria} onChange={(criteria) => setDraft((was) => ({ ...was, criteria }))} options={opts?.criteria ?? []} channels={opts?.channels ?? []} />
          {opts?.abtests === true ? <AbtestSection draft={draft} onChange={setDraft} /> : null}
        </div>
      </FormLayout>
    </form>
  );
}
