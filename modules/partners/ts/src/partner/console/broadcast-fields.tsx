/** @jsxImportSource react */
// The form sections of the broadcast composer: the message (channel, template, title, body with the
// markup tokens of the product, art, button, offer, language), the time of the send in the kit date
// control, and the audience inside the partner's users (a bot, some links, more criteria) with its
// live count.
import { checkJson, ChipPicker, DateField, FormField, FormSection, JsonEditor, useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Input, MultiSelect, Select, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { BODY_MAX, BROADCAST_REFUSALS, BUTTON_MAX, channelLabel, type ComposeForm, type FormErrors, TITLE_MAX, type Translation } from './broadcast-form.mts';
import { count } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';

/** The error of the form for a JSON text that parses: the editor shows a parse error itself. */
function ObjectError({ text, error }: { text: string; error: string | undefined }): ReactNode {
  if (error === undefined || !checkJson(text).ok) return null;
  return (
    <p className="lw-console-field-error" role="alert" data-wide="true">
      {error}
    </p>
  );
}

/** The answer of `GET /broadcasts/options`. */
export interface ComposerOptions {
  channels: string[];
  criteria: Array<{ key: string; label: string }>;
  tokens: Array<{ key: string; label: string; example: string }>;
  destinations: Array<{ name: string; label: string }>;
  art: Array<{ name: string; label: string; keyed: boolean }>;
  offers: Array<{ name: string; label: string }>;
  bots: Array<{ id: string; name: string; username: string | null }>;
  links: Array<{ id: string; code: number; name: string }>;
  quota: { perDay: number; used: number };
  translate: boolean;
  /** True when the app keeps uploads. */
  upload: boolean;
}

/** The limits of the upload route, which refuses the same files. */
export const BROADCAST_ART_LIMITS = { bytes: 5 * 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'] } as const;

/** The refusal of a picked picture before any upload, or null when it may go on. */
export function artFileRefusal(file: Pick<File, 'type' | 'size'>): string | null {
  if (!(BROADCAST_ART_LIMITS.types as readonly string[]).includes(file.type)) return 'Pick a JPEG, PNG or WebP picture.';
  if (file.size > BROADCAST_ART_LIMITS.bytes) return 'The picture is larger than 5 MB.';
  return null;
}

/** Uploads a picture to the address of `POST /broadcasts/art`, then the draft takes its public address. */
function ArtUpload({ set, invalid }: Pick<FieldsProps, 'set'> & { invalid: string | undefined }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [error, setError] = useState<string | null>(null);
  const upload = useWrite(
    async (file: File) => {
      const slot = await client.post<{ uploadUrl: string; url: string }>(scope.path('/broadcasts/art'), { contentType: file.type, bytes: file.size });
      const put = await fetch(slot.uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': file.type } });
      if (!put.ok) throw new Error(`The upload failed with HTTP ${put.status}. Try again.`);
      return slot.url;
    },
    { done: 'The picture is uploaded.', refusals: BROADCAST_REFUSALS, onDone: (url) => set({ art: 'url', artUrl: url }) },
  );
  const pick = (file: File | undefined): void => {
    if (file === undefined) return;
    const refusal = artFileRefusal(file);
    setError(refusal);
    if (refusal === null) void upload.run(file);
  };
  return (
    <>
      <Input label="Picture" type="file" accept={BROADCAST_ART_LIMITS.types.join(',')} disabled={upload.busy} onChange={(e) => pick(e.currentTarget.files?.[0])} />
      <p className="lw-partners-muted">JPEG, PNG or WebP, 5 MB at most.</p>
      {error !== null ? <p role="alert">{error}</p> : null}
      {invalid !== undefined ? <p role="alert">{invalid}</p> : null}
    </>
  );
}

export interface FieldsProps {
  form: ComposeForm;
  set: (patch: Partial<ComposeForm>) => void;
  options: ComposerOptions;
  errors: FormErrors;
}

function Translate({ form, set }: Pick<FieldsProps, 'form' | 'set'>): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [to, setTo] = useState('');
  const locales = to.split(',').map((l) => l.trim()).filter((l) => l !== '' && l !== form.locale);
  const words = { ...(form.title.trim() !== '' ? { title: form.title.trim() } : {}), body: form.body.trim(), ...(form.buttonLabel.trim() !== '' ? { buttonLabel: form.buttonLabel.trim() } : {}) };
  const run = useWrite(() => client.post<{ translations: Record<string, Translation> }>(scope.path('/broadcasts/translate'), { from: form.locale, to: locales, words }), {
    done: 'The translations are drafted. Read them before you send.',
    refusals: BROADCAST_REFUSALS,
    onDone: (out) => set({ translations: { ...form.translations, ...out.translations } }),
  });
  return (
    <div className="lw-partners-inline">
      <Input label="Translate to" hint="Locales such as de, es." value={to} onChange={(e) => setTo(e.currentTarget.value)} />
      <Button variant="secondary" size="sm" disabled={run.busy || locales.length === 0 || form.body.trim() === ''} onClick={() => void run.run()}>
        Translate
      </Button>
    </div>
  );
}

function Versions({ form, set }: Pick<FieldsProps, 'form' | 'set'>): ReactNode {
  const locales = Object.keys(form.translations);
  if (locales.length === 0) return null;
  const drop = (locale: string): void => {
    const next = { ...form.translations };
    delete next[locale];
    set({ translations: next });
  };
  return (
    <ul className="lw-partners-chips" aria-label="Versions">
      {locales.map((l) => (
        <li key={l}>
          <Button variant="ghost" size="sm" aria-label={`Remove the ${l} version`} onClick={() => drop(l)}>
            {`${l} ×`}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function ArtButtonOffer({ form, set, options, errors }: FieldsProps): ReactNode {
  const source = options.art.find((a) => a.name === form.art);
  const upload = options.upload ? [{ value: 'upload', label: 'Upload a picture' }] : [];
  const arts = [{ value: 'none', label: 'No art' }, ...upload, { value: 'url', label: 'A picture address' }, ...options.art.map((a) => ({ value: a.name, label: a.label }))];
  const buttons = [{ value: 'none', label: 'No button' }, ...options.destinations.map((d) => ({ value: d.name, label: d.label })), { value: 'url', label: 'An address' }];
  return (
    <>
      <Select label="Art" options={arts} value={form.art} onChange={(e) => set({ art: e.target.value })} />
      <Select label="Button" options={buttons} value={form.button} onChange={(e) => set({ button: e.target.value })} />
      {form.art === 'upload' ? (
        <div className="lw-console-field" data-wide="true">
          <ArtUpload set={set} invalid={errors.art} />
        </div>
      ) : null}
      {form.art === 'url' ? <Input label="Picture address" placeholder="https://" value={form.artUrl} error={errors.art} onChange={(e) => set({ artUrl: e.currentTarget.value })} /> : null}
      {source?.keyed === true ? <Input label={`Key of ${source.label}`} value={form.artKey} onChange={(e) => set({ artKey: e.currentTarget.value })} /> : null}
      {form.button !== 'none' ? <CountedInput label="Button label" max={BUTTON_MAX} value={form.buttonLabel} error={errors.button} onChange={(buttonLabel) => set({ buttonLabel })} /> : null}
      {form.button === 'url' ? <Input label="Button address" placeholder="https://" value={form.buttonUrl} onChange={(e) => set({ buttonUrl: e.currentTarget.value })} /> : null}
      {options.offers.length > 0 ? (
        <Select label="Offer" options={[{ value: '', label: 'No offer' }, ...options.offers.map((o) => ({ value: o.name, label: o.label }))]} value={form.offer} onChange={(e) => set({ offer: e.target.value })} />
      ) : null}
      {form.offer !== '' ? <JsonEditor label="Offer fields" info="The fields that the offer of the product takes." rows={3} value={form.offerFields} onChange={(offerFields) => set({ offerFields })} /> : null}
      {form.offer !== '' ? <ObjectError text={form.offerFields} error={errors.offer} /> : null}
    </>
  );
}

/** A one-line text field with a character counter. */
function CountedInput({ label, info, max, value, error, onChange }: { label: string; info?: string; max: number; value: string; error: string | undefined; onChange: (value: string) => void }): ReactNode {
  const k = useKitClass('input');
  return (
    <FormField label={label} error={error} count={{ length: value.length, max }} {...(info === undefined ? {} : { info })}>
      {(control) => <input {...control} className={k('field')} maxLength={max} value={value} onChange={(e) => onChange(e.currentTarget.value)} />}
    </FormField>
  );
}

/** The message section: channel, title, body, markup tokens, art, button, offer and language. */
export function MessageCard(props: FieldsProps & { templates: ReactNode }): ReactNode {
  const { form, set, options, errors } = props;
  const area = useKitClass('textarea');
  const insert = (key: string): void => set({ body: `${form.body}${form.body === '' || form.body.endsWith(' ') ? '' : ' '}{${key}}` });
  return (
    <FormSection title="The message" info="Write it once. A reader of another locale gets a version, else these words." columns={2}>
      <div className="lw-console-field">
        <span className="lw-console-field-head">Kind</span>
        <ChipPicker label="Kind" options={options.channels.map((c) => ({ value: c, label: channelLabel(c) }))} value={form.channel} onChange={(c) => set({ channel: c as ComposeForm['channel'] })} />
      </div>
      <div className="lw-console-field">{props.templates}</div>
      <div className="lw-console-field" data-wide="true">
        <CountedInput label="Title" info="The first line of the message, in bold." max={TITLE_MAX} value={form.title} error={errors.title} onChange={(title) => set({ title })} />
      </div>
      <FormField label="Body" info="Plain text and the markup tokens below." error={errors.body} count={{ length: form.body.length, max: BODY_MAX }} wide>
        {(control) => <textarea {...control} className={area('field')} rows={5} value={form.body} onChange={(e) => set({ body: e.currentTarget.value })} />}
      </FormField>
      {options.tokens.length > 0 ? (
        <div className="lw-console-field" data-wide="true">
          <span className="lw-console-field-head">Markup</span>
          <div className="lw-partners-chips" role="group" aria-label="Markup">
            {options.tokens.map((t) => (
              <Button key={t.key} variant="ghost" size="sm" title={`${t.label}, for example ${t.example}`} onClick={() => insert(t.key)}>
                {`{${t.key}}`}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      <ArtButtonOffer {...props} />
      <Input label="Language" hint="The locale of these words." value={form.locale} onChange={(e) => set({ locale: e.currentTarget.value.trim() })} />
      <div className="lw-console-field">
        <Versions form={form} set={set} />
        {options.translate ? <Translate form={form} set={set} /> : null}
      </div>
    </FormSection>
  );
}

/** The time section: now on approval, or a time five minutes to 90 days ahead. */
export function WhenCard({ form, set, errors }: Omit<FieldsProps, 'options'>): ReactNode {
  return (
    <FormSection title="When" info="An operator approves each broadcast before it goes out." columns={2}>
      <div className="lw-console-field">
        <span className="lw-console-field-head">Send</span>
        <ChipPicker
          label="Send"
          value={form.when}
          onChange={(w) => set({ when: w as ComposeForm['when'] })}
          options={[
            { value: 'now', label: 'Now' },
            { value: 'at', label: 'At a time' },
          ]}
        />
      </div>
      {form.when === 'at' ? (
        <div className="lw-console-field">
          <DateField label="Send at (UTC)" mode="datetime" value={form.sendAt} onChange={(sendAt) => set({ sendAt })} />
          {errors.sendAt !== undefined ? (
            <p className="lw-console-field-error" role="alert">
              {errors.sendAt}
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="lw-partners-muted" data-wide="true">
        Five minutes to 90 days ahead.
      </p>
    </FormSection>
  );
}

/** The audience section: inside the partner's users, a bot, some links and more criteria, with the live count. */
export function WhoCard({ form, set, options, errors, reach }: FieldsProps & { reach: number | null }): ReactNode {
  const bots = [{ value: '', label: 'The app bot' }, ...options.bots.map((b) => ({ value: b.id, label: b.username === null ? b.name : `${b.name}, @${b.username}` }))];
  const criteria = options.criteria.map((c) => c.key).join(', ');
  return (
    <FormSection
      title="Who gets it"
      info="Only your users: people who came through your links."
      columns={2}
      actions={
        <span className="lw-partners-reach" aria-live="polite">
          {reach === null ? 'Counting' : `${count(reach)} users`}
        </span>
      }
    >
      {form.channel === 'telegram' && options.bots.length > 0 ? <Select label="Bot" options={bots} value={form.bot} onChange={(e) => set({ bot: e.target.value })} /> : null}
      <MultiSelect label="Links" options={options.links.map((l) => ({ value: l.id, label: `c${l.code} ${l.name}` }))} value={form.links} onChange={(links) => set({ links })} />
      {errors.bot !== undefined ? (
        <p className="lw-console-field-error" role="alert" data-wide="true">
          {errors.bot}
        </p>
      ) : null}
      <JsonEditor label="More criteria" hint={criteria === '' ? 'A JSON object.' : `A JSON object with any of: ${criteria}.`} rows={3} value={form.criteria} onChange={(next) => set({ criteria: next })} />
      <ObjectError text={form.criteria} error={errors.criteria} />
    </FormSection>
  );
}
