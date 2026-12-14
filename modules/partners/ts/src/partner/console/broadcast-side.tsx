/** @jsxImportSource react */
// The side of the broadcast composer: the live count of the audience, the preview of the message
// with the examples of the markup tokens, and "What this sends", which the operator reads too.
import { useConsole, usePoll } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';
import type { ComposerOptions } from './broadcast-fields.tsx';
import { audienceOf, channelLabel, type ComposeForm, draftOf, type FormErrors, sendAtIso } from './broadcast-form.mts';
import { ChatPreview } from './chat-preview.tsx';
import { count, dayTime } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';

interface PreviewMessage {
  title?: string;
  text: string;
  image?: string;
  button?: { label: string; url: string };
}

/** The answer of `POST /broadcasts/preview`. */
export interface BroadcastPreview {
  channel: string;
  fallback: string;
  messages: Record<string, PreviewMessage>;
  count: number;
}

/** The value, once it stays the same for `ms`. */
export function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value);
  const text = JSON.stringify(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(JSON.parse(text) as T), ms);
    return () => clearTimeout(t);
  }, [text, ms]);
  return settled;
}

/** The live count of the audience of the form, or null while it counts or the criteria are not JSON. */
export function useLiveCount(form: ComposeForm): number | null {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const audience = useSettled(audienceOf(form));
  const key = JSON.stringify(audience);
  const read = usePoll((signal) => client.request<{ count: number }>('POST', scope.path('/broadcasts/audience'), { body: audience ?? {}, signal }), null, { key: `${scope.path('')}:${key}`, skip: audience === null });
  return audience === null ? null : (read.data?.count ?? null);
}

/** The preview of the form in its locale, once the form has no error. */
export function usePreview(form: ComposeForm, errors: FormErrors): BroadcastPreview | undefined {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const draft = useSettled(Object.keys(errors).length === 0 ? draftOf(form) : null);
  const read = usePoll((signal) => client.request<BroadcastPreview>('POST', scope.path('/broadcasts/preview'), { body: draft ?? {}, signal }), null, { key: `${scope.path('')}:${JSON.stringify(draft)}`, skip: draft === null });
  return draft === null ? undefined : read.data;
}

const botOf = (options: ComposerOptions, id: string) => options.bots.find((b) => b.id === id);

/** The phone preview of the message, through the picked bot on Telegram. */
export function PreviewCard({ form, options, preview }: { form: ComposeForm; options: ComposerOptions; preview: BroadcastPreview | undefined }): ReactNode {
  const message = preview?.messages[form.locale] ?? (preview === undefined ? undefined : preview.messages[preview.fallback]);
  const bot = botOf(options, form.bot);
  const text = message?.text ?? (form.body.trim() === '' ? null : form.body);
  const button = message?.button?.label ?? (form.button === 'none' ? null : form.buttonLabel || null);
  return (
    <Card title="Preview">
      {form.channel === 'telegram' ? (
        <ChatPreview label="Message preview" name={bot?.name ?? 'The app bot'} start={null} card={{ image: message?.image ?? null, artTitle: message?.title ?? form.title, text, button }} />
      ) : (
        <section className="lw-partners-push" aria-label="Message preview">
          <strong>{message?.title ?? form.title}</strong>
          <p>{text ?? 'Write the message.'}</p>
          {button !== null ? <span className="lw-partners-chat-button">{button}</span> : null}
        </section>
      )}
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The facts that the operator reviews: channel, bot, time, audience, reach and offer. */
export function WhatThisSends({ form, options, reach }: { form: ComposeForm; options: ComposerOptions; reach: number | null }): ReactNode {
  const bot = botOf(options, form.bot);
  const at = form.when === 'at' ? sendAtIso(form.sendAt) : null;
  const links = form.links.length === 0 ? 'All your links' : `${form.links.length} ${form.links.length === 1 ? 'link' : 'links'}`;
  const offer = options.offers.find((o) => o.name === form.offer)?.label ?? 'None';
  return (
    <Card title="What this sends">
      <dl className="lw-partners-facts">
        <Fact label="Kind" value={channelLabel(form.channel)} />
        {form.channel === 'telegram' ? <Fact label="Bot" value={bot === undefined ? 'The app bot' : bot.username === null ? bot.name : `@${bot.username}`} /> : null}
        <Fact label="When" value={at === null ? 'On approval' : `${dayTime(at)} UTC`} />
        <Fact label="Audience" value={links} />
        <Fact label="Reach" value={reach === null ? '-' : `${count(reach)} users`} />
        <Fact label="Offer" value={offer} />
      </dl>
    </Card>
  );
}
