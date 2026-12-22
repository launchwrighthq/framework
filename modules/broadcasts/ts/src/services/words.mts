// The words of a campaign. A campaign holds one message per locale and names
// the fallback locale. A reader gets the message of their locale, else the fallback.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { isSafeLink } from '@launchwrighthq/notify';

/** A BCP 47 tag such as `en` or `pt-BR`. */
const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

export const messageSchema = z.object({
  title: z.string().max(200).optional(),
  text: z.string().min(1).max(4096),
  html: z.string().max(4096).optional(),
  action: z
    .object({ label: z.string().min(1).max(64), url: z.string().min(1).max(2048).refine(isSafeLink, { message: 'must be an http or https URL or a path such as /a' }) })
    .optional(),
  /** The address of a picture: a photo on `telegram`, and `data.image` of the row for a channel that shows one. */
  image: z.url({ protocol: /^https?$/ }).max(2048).optional(),
});
/** One message in one locale. */
export type Message = z.infer<typeof messageSchema>;

export const wordsSchema = z
  .object({
    fallback: z.string().regex(LOCALE),
    byLocale: z.record(z.string().regex(LOCALE), messageSchema),
  })
  .refine((w) => w.byLocale[w.fallback] !== undefined, { message: 'the fallback locale needs a message', path: ['fallback'] });
/** The words of a campaign: a message per locale and the fallback locale. */
export type Words = z.infer<typeof wordsSchema>;

/** The message for a reader of `locale`: the exact locale, then its language, then the fallback. */
export function pickMessage(words: Words, locale: string): { locale: string; message: Message } {
  const exact = words.byLocale[locale];
  if (exact !== undefined) return { locale, message: exact };
  const language = locale.split('-')[0] ?? locale;
  const base = words.byLocale[language];
  if (base !== undefined) return { locale: language, message: base };
  const fallback = words.byLocale[words.fallback];
  if (fallback === undefined) {
    throw new LaunchwrightError('broadcasts.words.fallback', `The words have no message for the fallback locale "${words.fallback}".`, { context: { locale: words.fallback } });
  }
  return { locale: words.fallback, message: fallback };
}

/** The words of `group`: its own words when the campaign has them, else the campaign words. */
export function wordsOfGroup(words: Words, groupWords: Record<string, Words> | null, group: string | null): Words {
  if (group === null || groupWords === null) return words;
  return groupWords[group] ?? words;
}
