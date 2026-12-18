/** @jsxImportSource react */
// The Broadcasts page of the partner console: the composer on the partner's own users (message,
// time, audience with a live count), the phone preview, "What this sends", the requests of today
// against the daily cap, Save draft and Send for approval, the logs with their figures, and the
// templates. An operator reads the logs through the twin routes and writes nothing.
import { ActionButton, consolePage, FormLayout, StatePill, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Tooltip, useNow } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { type ComposerOptions, MessageCard, WhenCard, WhoCard } from './broadcast-fields.tsx';
import { BROADCAST_REFUSALS, type BroadcastView, type ComposeForm, draftOf, EMPTY_FORM, formErrors, formOf } from './broadcast-form.mts';
import { BroadcastLogs, SaveTemplateDialog, TemplatePick, type TemplateView } from './broadcast-logs.tsx';
import { PreviewCard, useLiveCount, usePreview, WhatThisSends } from './broadcast-side.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/broadcasts',
  permission: 'broadcasts.read',
  kinds: ['partner'],
  title: 'Broadcasts',
  feature: 'broadcasts',
  nav: partnerNav('broadcasts'),
});

interface BroadcastList {
  rows: BroadcastView[];
  total: number;
  enabled: boolean;
  quota: { perDay: number; used: number };
}

const CAP_REACHED = "The day's request cap is reached. Try again after midnight UTC.";

function QuotaBadge({ quota }: { quota: BroadcastList['quota'] }): ReactNode {
  const full = quota.used >= quota.perDay;
  return <StatePill tone={full ? 'error' : 'neutral'}>{`Requests today: ${quota.used} of ${quota.perDay}`}</StatePill>;
}

/** Save draft keeps the draft; Send for approval saves it and files the request. */
function useComposerWrites(form: ComposeForm, setForm: (f: ComposeForm) => void, onSent: () => void) {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const save = async (): Promise<BroadcastView> => {
    const draft = draftOf(form);
    const out = form.id === null ? await client.post<BroadcastView>(scope.path('/broadcasts'), draft) : await client.request<BroadcastView>('PATCH', scope.path(`/broadcasts/${form.id}`), { body: { id: form.id, ...draft } });
    setForm({ ...form, id: out.id });
    return out;
  };
  const saveDraft = useWrite(save, { done: 'The draft is saved.', refusals: BROADCAST_REFUSALS, onDone: onSent });
  const send = useWrite(
    async () => {
      const saved = await save();
      return client.post<BroadcastView>(scope.path(`/broadcasts/${saved.id}/request`));
    },
    {
      done: 'The request is sent. An operator approves it before it goes out.',
      refusals: BROADCAST_REFUSALS,
      onDone: () => {
        setForm(EMPTY_FORM);
        onSent();
      },
    },
  );
  return { saveDraft, send };
}

interface ComposerProps {
  level: 1 | 2;
  options: ComposerOptions;
  quota: BroadcastList['quota'];
  templates: TemplateView[];
  form: ComposeForm;
  setForm: (f: ComposeForm) => void;
  onChanged: () => void;
  onTemplates: () => void;
}

function Composer({ level, options, quota, templates, form, setForm, onChanged, onTemplates }: ComposerProps): ReactNode {
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<ComposeForm>): void => setForm({ ...form, ...patch });
  const now = useNow();
  const errors = formErrors(form, now);
  const shown = tried ? errors : {};
  const reach = useLiveCount(form);
  const preview = usePreview(form, errors);
  const { saveDraft, send } = useComposerWrites(form, setForm, onChanged);
  const full = quota.used >= quota.perDay;
  const valid = Object.keys(errors).length === 0;
  const run = (write: { run: () => Promise<unknown> }): void => {
    setTried(true);
    if (valid) void write.run();
  };
  const sendButton = (
    <ActionButton icon="send" onClick={() => run(send)} disabled={full || send.busy}>
      Send for approval
    </ActionButton>
  );
  const actions = (
    <>
      <QuotaBadge quota={quota} />
      <Button variant="ghost" onClick={() => setForm(EMPTY_FORM)}>
        Discard
      </Button>
      <Button variant="secondary" onClick={() => run(saveDraft)} disabled={saveDraft.busy}>
        Save draft
      </Button>
      <Button variant="ghost" onClick={() => (valid ? setSaving(true) : setTried(true))}>
        Save as template
      </Button>
      {full ? <Tooltip content={CAP_REACHED}>{(trigger) => <span {...trigger}>{sendButton}</span>}</Tooltip> : sendButton}
    </>
  );
  const templatePick = <TemplatePick templates={templates} onPick={(t) => setForm(t === null ? EMPTY_FORM : formOf(t.draft, null))} onRemoved={onTemplates} />;
  return (
    <>
      <PanelHead level={level} title="Broadcasts" actions={actions} />
      {full ? <Alert tone="warning">{CAP_REACHED}</Alert> : null}
      {form.id !== null ? <Alert tone="info">You edit a saved draft.</Alert> : null}
      <FormLayout
        aside={
          <div className="lw-partners-aside">
            <PreviewCard form={form} options={options} preview={preview} />
            <WhatThisSends form={form} options={options} reach={reach} />
          </div>
        }
      >
        <MessageCard form={form} set={set} options={options} errors={shown} templates={templatePick} />
        <WhenCard form={form} set={set} errors={shown} />
        <WhoCard form={form} set={set} options={options} errors={shown} reach={reach} />
      </FormLayout>
      {saving ? (
        <SaveTemplateDialog
          draft={draftOf(form)}
          onClose={() => setSaving(false)}
          onDone={() => {
            setSaving(false);
            onTemplates();
          }}
        />
      ) : null}
    </>
  );
}

/** The Broadcasts panel, for the partner console and the Broadcasts tab of the operator. */
export function BroadcastsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const writer = !scope.operator && scope.canWrite('broadcasts.write');
  const [form, setForm] = useState<ComposeForm>(EMPTY_FORM);
  const list = usePoll((signal) => client.get<BroadcastList>(scope.path('/broadcasts'), undefined, signal), 60_000, { key: scope.path('') });
  const options = usePoll((signal) => client.get<ComposerOptions>(scope.path('/broadcasts/options'), undefined, signal), null, { key: scope.path(''), skip: !writer });
  const templates = usePoll((signal) => client.get<{ rows: TemplateView[] }>(scope.path('/broadcasts/templates'), undefined, signal), null, { key: scope.path(''), skip: !writer });
  const data = list.data;
  const edit = (b: BroadcastView): void => setForm(formOf(b.draft, b.id));
  return (
    <>
      {writer && options.data !== undefined && data !== undefined ? (
        <Composer level={level} options={options.data} quota={data.quota} templates={templates.data?.rows ?? []} form={form} setForm={setForm} onChanged={list.refresh} onTemplates={templates.refresh} />
      ) : (
        <PanelHead level={level} title="Broadcasts" status={data !== undefined ? <QuotaBadge quota={data.quota} /> : null} />
      )}
      {scope.operator ? <Alert tone="info">An operator reads the broadcasts of a partner here and approves them in Requests.</Alert> : null}
      {data !== undefined && !data.enabled ? <Alert tone="warning">Broadcasts are off for this partner.</Alert> : null}
      {options.error !== null ? <Alert tone="error">{options.error.message}</Alert> : null}
      <h3 className="lw-partners-subhead">Logs</h3>
      <p className="lw-partners-muted">Your broadcasts only. An operator approves each one before it goes out.</p>
      <BroadcastLogs rows={data?.rows} error={list.error} onRetry={list.refresh} onEdit={writer ? edit : null} onChanged={list.refresh} />
    </>
  );
}

export default function PartnerBroadcasts(): ReactNode {
  return <BroadcastsPanel />;
}
