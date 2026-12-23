// The draft of the composer: what the form edits, how a campaign fills it, and the body of the
// campaign write that it gives.
import { messageOf } from '@launchwrighthq/kernel/errors';
import type { CampaignView } from '../../http/campaigns.mts';
import type { Message, Words } from '../../services/words.mts';

/** The JSON of a text field, or the error text. */
export function parseJson(text: string): { value: unknown } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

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
  /** The audience criteria as JSON text. */
  criteria: string;
  words: Words;
  abtest: string;
  /** The words per A/B group as JSON text, or empty. */
  groupWords: string;
  /** The send time `YYYY-MM-DDTHH:mm` in UTC, or empty for no set time. */
  sendAt: string;
}

export const EMPTY_DRAFT: Draft = { name: '', channels: [], criteria: '{}', words: { fallback: 'en', byLocale: { en: { text: '' } } }, abtest: '', groupWords: '', sendAt: '' };

/** The longest name, title, text and button label that the campaign write takes. */
export const LIMITS = { name: 200, title: 200, text: 4096, label: 64 } as const;

export const draftOf = (c: CampaignView): Draft => ({
  name: c.name,
  channels: c.channels,
  criteria: JSON.stringify(c.audience.criteria, null, 2),
  words: c.words,
  abtest: c.abtest ?? '',
  groupWords: c.groupWords === null ? '' : JSON.stringify(c.groupWords, null, 2),
  // A change of a scheduled campaign drops its time, so only a draft fills the field.
  sendAt: c.state === 'draft' && c.sendAt !== null ? c.sendAt.slice(0, 16) : '',
});

/** The ISO time of a `YYYY-MM-DDTHH:mm` value of the date field, read as UTC. */
export const sendTime = (sendAt: string): string => new Date(`${sendAt}:00.000Z`).toISOString();

/** A message without its empty title, picture and button. */
function cleanMessage(m: Message): Message {
  const { action, title, image, ...rest } = m;
  return {
    ...rest,
    ...(title === undefined || title === '' ? {} : { title }),
    ...(image === undefined || image === '' ? {} : { image }),
    ...(action === undefined || (action.label === '' && action.url === '') ? {} : { action }),
  };
}

/** The body that `POST` and `PATCH /broadcasts` take, or the error of a JSON field. */
export function bodyOf(d: Draft): { body: Record<string, unknown> } | { error: string } {
  const criteria = parseJson(d.criteria);
  if ('error' in criteria) return { error: `Criteria: ${criteria.error}` };
  const groupWords = d.groupWords.trim() === '' ? { value: null } : parseJson(d.groupWords);
  if ('error' in groupWords) return { error: `Group words: ${groupWords.error}` };
  const byLocale: Words['byLocale'] = {};
  for (const [locale, m] of Object.entries(d.words.byLocale)) byLocale[locale] = cleanMessage(m);
  return {
    body: {
      name: d.name,
      channels: d.channels,
      audience: { criteria: criteria.value },
      words: { ...d.words, byLocale },
      abtest: d.abtest.trim() === '' ? null : d.abtest.trim(),
      groupWords: groupWords.value,
      sendAt: d.sendAt === '' ? null : sendTime(d.sendAt),
    },
  };
}
