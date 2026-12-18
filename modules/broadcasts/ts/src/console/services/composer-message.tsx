// The message card of the composer: the name, the channels, a template to start from, the
// languages with a translation draft, and the title, text, picture and button of one language.
import { ActionButton, ChipMultiPicker, ChipPicker, FormField, FormSection, Icon, type Write } from '@launchwrighthq/console/react';
import { Button, Select, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { Message } from '../../services/words.mts';
import type { TemplateView } from '../http/broadcasts.mts';
import { type Draft, LIMITS } from './composer-draft.mts';

export interface MessageSectionProps {
  draft: Draft;
  onChange: (d: Draft) => void;
  /** The language on screen. */
  locale: string;
  onLocale: (locale: string) => void;
  templates: readonly TemplateView[];
  channels: readonly string[];
  /** The translation draft, when the app has the llm module. */
  translate: Write<[Draft], unknown> | undefined;
}

/** The button under the message as one row: the label and the link, or "Opens nothing" with Add. */
function ButtonRow({ message, onChange }: { message: Message; onChange: (m: Message) => void }): ReactNode {
  const k = useKitClass('input');
  const action = message.action;
  if (action === undefined) {
    return (
      <div className="lw-broadcast-button-empty">
        <span>Opens nothing</span>
        <ActionButton icon="plus" variant="secondary" size="sm" onClick={() => onChange({ ...message, action: { label: '', url: '' } })}>
          Add button
        </ActionButton>
      </div>
    );
  }
  const rest: Message = { ...message };
  delete rest.action;
  return (
    <div className="lw-broadcast-button-row">
      <FormField label="Button label" count={{ length: action.label.length, max: LIMITS.label }}>
        {(control) => <input {...control} className={k('field')} value={action.label} placeholder="Open the app" onChange={(e) => onChange({ ...message, action: { ...action, label: e.target.value } })} />}
      </FormField>
      <FormField label="Button link" info="An https address, or a path of the app such as /library.">
        {(control) => <input {...control} className={k('field')} value={action.url} placeholder="/library" onChange={(e) => onChange({ ...message, action: { ...action, url: e.target.value } })} />}
      </FormField>
      <Button variant="ghost" size="sm" aria-label="Remove the button" onClick={() => onChange(rest)}>
        <Icon name="trash-2" size={16} />
      </Button>
    </div>
  );
}

/** The title, the text, the picture and the button of one language. */
function MessageFields({ message, onChange }: { message: Message; onChange: (m: Message) => void }): ReactNode {
  const input = useKitClass('input');
  const area = useKitClass('textarea');
  const title = message.title ?? '';
  return (
    <>
      <FormField label="Title" wide count={{ length: title.length, max: LIMITS.title }}>
        {(control) => <input {...control} className={input('field')} value={title} placeholder="New this week" onChange={(e) => onChange({ ...message, title: e.target.value })} />}
      </FormField>
      <FormField label="Text" wide info="Plain text. Each channel draws it in its own style." count={{ length: message.text.length, max: LIMITS.text }}>
        {(control) => <textarea {...control} className={area('field')} rows={4} value={message.text} placeholder="Five picks for your weekend." onChange={(e) => onChange({ ...message, text: e.target.value })} />}
      </FormField>
      <FormField label="Picture link" wide info="An https address of a picture. A channel that shows pictures puts it over the text.">
        {(control) => <input {...control} className={input('field')} type="url" value={message.image ?? ''} placeholder="https://" onChange={(e) => onChange({ ...message, image: e.target.value })} />}
      </FormField>
      <div className="lw-console-field" data-wide="true">
        <span className="lw-console-field-head">Button</span>
        <ButtonRow message={message} onChange={onChange} />
      </div>
    </>
  );
}

/** The language chips, a new language and the translation draft. */
function LanguageRow({ draft, locale, onLocale, onAdd, translate }: Pick<MessageSectionProps, 'draft' | 'locale' | 'onLocale' | 'translate'> & { onAdd: (locale: string) => void }): ReactNode {
  const k = useKitClass('input');
  const [typed, setTyped] = useState('');
  const locales = Object.keys(draft.words.byLocale);
  return (
    <div className="lw-console-field" data-wide="true">
      <span className="lw-console-field-head">Languages</span>
      <div className="lw-broadcast-row">
        <ChipPicker label="Language" options={locales.map((l) => ({ value: l, label: l === draft.words.fallback ? `${l} (fallback)` : l }))} value={locale} onChange={onLocale} />
        <FormField label="Add a locale">
          {(control) => <input {...control} className={k('field')} value={typed} placeholder="de" onChange={(e) => setTyped(e.target.value.trim())} />}
        </FormField>
        <ActionButton
          icon="plus"
          variant="secondary"
          disabled={typed === '' || draft.words.byLocale[typed] !== undefined}
          onClick={() => {
            onAdd(typed);
            setTyped('');
          }}
        >
          Add locale
        </ActionButton>
        {translate !== undefined && locales.length > 1 ? (
          <ActionButton icon="sparkles" variant="secondary" loading={translate.busy} onClick={() => void translate.run(draft)}>
            {`Translate from ${draft.words.fallback}`}
          </ActionButton>
        ) : null}
      </div>
    </div>
  );
}

/** "The message" card. */
export function MessageSection({ draft, onChange, locale, onLocale, templates, channels, translate }: MessageSectionProps): ReactNode {
  const k = useKitClass('input');
  const setMessage = (at: string, m: Message): void => onChange({ ...draft, words: { ...draft.words, byLocale: { ...draft.words.byLocale, [at]: m } } });
  const message = draft.words.byLocale[locale] ?? { text: '' };
  return (
    <FormSection title="The message" info="One message per language. A reader gets the language of the profile, else the fallback." columns={2}>
      <FormField label="Name" wide info="Only operators see the name." count={{ length: draft.name.length, max: LIMITS.name }}>
        {(control) => <input {...control} className={k('field')} value={draft.name} placeholder="Weekend picks" onChange={(e) => onChange({ ...draft, name: e.target.value })} />}
      </FormField>
      <div className="lw-console-field" data-wide="true">
        <span className="lw-console-field-head">Channels</span>
        <ChipMultiPicker label="Channels" options={channels.map((c) => ({ value: c, label: c }))} value={draft.channels} onChange={(next) => onChange({ ...draft, channels: next })} />
      </div>
      {templates.length > 0 ? (
        <Select
          label="Start from"
          placeholder="Pick a template"
          value=""
          options={templates.map((tpl) => ({ value: tpl.id, label: tpl.name }))}
          onChange={(e) => {
            const tpl = templates.find((r) => r.id === e.target.value);
            if (tpl !== undefined) onChange({ ...draft, channels: tpl.channels, words: tpl.words });
          }}
        />
      ) : null}
      <Select
        label="Fallback language"
        value={draft.words.fallback}
        options={Object.keys(draft.words.byLocale).map((l) => ({ value: l, label: l }))}
        onChange={(e) => onChange({ ...draft, words: { ...draft.words, fallback: e.target.value } })}
      />
      <LanguageRow
        draft={draft}
        locale={locale}
        onLocale={onLocale}
        translate={translate}
        onAdd={(added) => {
          setMessage(added, { text: '' });
          onLocale(added);
        }}
      />
      <MessageFields key={locale} message={message} onChange={(m) => setMessage(locale, m)} />
    </FormSection>
  );
}
