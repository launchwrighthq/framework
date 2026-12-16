// The form of the broadcast composer: what the partner edits, the draft body that the routes take,
// the checks before a save, and the labels of a broadcast in the logs. The routes check the same
// draft again and refuse what they cannot send.
import type { BroadcastView } from '../../http/broadcasts-schema.mts';
import type { DraftInput } from '../../services/broadcasts-rules.mts';

export type { BroadcastView, DraftInput };

export const BODY_MAX = 4_000;
export const TITLE_MAX = 120;
export const BUTTON_MAX = 24;
const MIN_AHEAD_MS = 5 * 60_000;
const MAX_AHEAD_MS = 90 * 86_400_000;

export interface Translation {
  title?: string | undefined;
  body: string;
  buttonLabel?: string | undefined;
}

export interface ComposeForm {
  /** The broadcast that the form edits, or null for a new draft. */
  id: string | null;
  channel: 'telegram' | 'webpush';
  locale: string;
  title: string;
  body: string;
  translations: Record<string, Translation>;
  /** `none`, `upload` (a file waits for its upload), `url` (an https picture), or the name of an art source of the product. */
  art: string;
  artUrl: string;
  artKey: string;
  buttonLabel: string;
  /** `none`, `url`, or the name of a destination of the product. */
  button: string;
  buttonUrl: string;
  offer: string;
  offerFields: string;
  criteria: string;
  links: string[];
  bot: string;
  when: 'now' | 'at';
  /** The send time as `YYYY-MM-DDTHH:mm` in UTC. */
  sendAt: string;
}

export const EMPTY_FORM: ComposeForm = {
  id: null,
  channel: 'telegram',
  locale: 'en',
  title: '',
  body: '',
  translations: {},
  art: 'none',
  artUrl: '',
  artKey: '',
  buttonLabel: '',
  button: 'none',
  buttonUrl: '',
  offer: '',
  offerFields: '{}',
  criteria: '{}',
  links: [],
  bot: '',
  when: 'now',
  sendAt: '',
};

function objectOf(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text.trim() === '' ? '{}' : text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

/** The UTC instant of a `YYYY-MM-DDTHH:mm` field, or null. */
export const sendAtIso = (local: string): string | null => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? new Date(`${local}:00Z`).toISOString() : null);

export type FormErrors = Partial<Record<'body' | 'title' | 'button' | 'art' | 'offer' | 'criteria' | 'sendAt' | 'bot', string>>;

/** The checks of the form before a save, by field. */
export function formErrors(f: ComposeForm, now: number): FormErrors {
  const out: FormErrors = {};
  if (f.body.trim() === '') out.body = 'Write the message.';
  if (f.body.length > BODY_MAX) out.body = `A message has ${BODY_MAX} characters at most.`;
  if (f.title.length > TITLE_MAX) out.title = `A title has ${TITLE_MAX} characters at most.`;
  if (f.button !== 'none' && (f.buttonLabel.trim() === '' || f.buttonLabel.length > BUTTON_MAX)) out.button = 'A button label has 1 to 24 characters.';
  if (f.button === 'url' && !/^(https?:\/\/\S+|\/(?!\/)\S*)$/.test(f.buttonUrl.trim())) out.button = 'The button needs an http or https address or a path such as /shop.';
  if (f.art === 'url' && !/^https:\/\/\S+$/.test(f.artUrl.trim())) out.art = 'The picture needs an https address.';
  if (f.art === 'upload') out.art = 'Upload the picture first.';
  if (f.offer !== '' && objectOf(f.offerFields) === null) out.offer = 'The fields of the offer are a JSON object.';
  if (objectOf(f.criteria) === null) out.criteria = 'The criteria are a JSON object.';
  if (f.bot !== '' && f.channel !== 'telegram') out.bot = 'A bot sends on Telegram only.';
  if (f.when === 'at') {
    const at = sendAtIso(f.sendAt);
    const ahead = at === null ? Number.NaN : new Date(at).getTime() - now;
    if (!(ahead >= MIN_AHEAD_MS && ahead <= MAX_AHEAD_MS)) out.sendAt = 'Pick a time five minutes to 90 days ahead.';
  }
  return out;
}

/** The audience fields of the form: what the live count reads. */
export function audienceOf(f: ComposeForm): { channel: ComposeForm['channel']; criteria: Record<string, unknown>; links?: string[]; bot?: string } | null {
  const criteria = objectOf(f.criteria);
  if (criteria === null) return null;
  return { channel: f.channel, criteria, ...(f.links.length > 0 ? { links: f.links } : {}), ...(f.bot !== '' && f.channel === 'telegram' ? { bot: f.bot } : {}) };
}

function artOf(f: ComposeForm): DraftInput['art'] {
  if (f.art === 'none') return undefined;
  if (f.art === 'url') return { kind: 'upload', url: f.artUrl.trim() };
  return { kind: 'source', source: f.art, ...(f.artKey.trim() !== '' ? { key: f.artKey.trim() } : {}) };
}

function buttonOf(f: ComposeForm): DraftInput['button'] {
  if (f.button === 'none') return undefined;
  const label = f.buttonLabel.trim();
  return f.button === 'url' ? { label, url: f.buttonUrl.trim() } : { label, destination: f.button };
}

/** The draft body of the create, update and preview routes. Call it on a form without errors. */
export function draftOf(f: ComposeForm): DraftInput {
  const audience = audienceOf(f) ?? { channel: f.channel, criteria: {} };
  const art = artOf(f);
  const button = buttonOf(f);
  const sendAt = f.when === 'at' ? sendAtIso(f.sendAt) : null;
  return {
    ...audience,
    locale: f.locale,
    ...(f.title.trim() !== '' ? { title: f.title.trim() } : {}),
    body: f.body.trim(),
    ...(Object.keys(f.translations).length > 0 ? { translations: f.translations } : {}),
    ...(art !== undefined ? { art } : {}),
    ...(button !== undefined ? { button } : {}),
    ...(f.offer !== '' ? { offer: { kind: f.offer, fields: objectOf(f.offerFields) ?? {} } } : {}),
    ...(sendAt !== null ? { sendAt } : {}),
  };
}

/** The form of a stored draft, to edit it again. */
export function formOf(draft: DraftInput, id: string | null): ComposeForm {
  const art = draft.art;
  const button = draft.button;
  return {
    ...EMPTY_FORM,
    id,
    channel: draft.channel,
    locale: draft.locale ?? 'en',
    title: draft.title ?? '',
    body: draft.body,
    translations: draft.translations ?? {},
    art: art === undefined ? 'none' : art.kind === 'upload' ? 'url' : art.source,
    artUrl: art?.kind === 'upload' ? art.url : '',
    artKey: art?.kind === 'source' ? (art.key ?? '') : '',
    buttonLabel: button?.label ?? '',
    button: button === undefined ? 'none' : (button.destination ?? 'url'),
    buttonUrl: button?.url ?? '',
    offer: draft.offer?.kind ?? '',
    offerFields: JSON.stringify(draft.offer?.fields ?? {}),
    criteria: JSON.stringify(draft.criteria ?? {}),
    links: draft.links ?? [],
    bot: draft.bot ?? '',
    when: draft.sendAt === undefined ? 'now' : 'at',
    sendAt: draft.sendAt === undefined ? '' : draft.sendAt.slice(0, 16),
  };
}

/** The progress line of a broadcast in the logs. */
export function progressOf(b: BroadcastView): string {
  if (b.state === 'draft') return 'Draft';
  if (b.state === 'requested') return 'Awaiting approval';
  if (b.state === 'rejected') return b.reason === null ? 'Rejected' : `Rejected: ${b.reason}`;
  if (b.stats === null) return b.send.sendAt === null ? 'Approved' : 'Scheduled';
  return `${b.stats.sent.toLocaleString('en-US')} of ${b.stats.recipients.toLocaleString('en-US')}`;
}

/** The state of a broadcast in the logs: the request state, then the state of its send. */
export function stateOf(b: BroadcastView): { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'error' } {
  if (b.state === 'draft') return { label: 'Draft', tone: 'neutral' };
  if (b.state === 'requested') return { label: 'Requested', tone: 'warning' };
  if (b.state === 'rejected') return { label: 'Rejected', tone: 'error' };
  if (b.send.finishedAt !== null) return { label: 'Sent', tone: 'success' };
  if (b.send.startedAt !== null) return { label: 'Sending', tone: 'info' };
  return { label: 'Scheduled', tone: 'info' };
}

/** The name of a channel of the composer as the partner reads it. */
export const channelLabel = (channel: string): string => (channel === 'webpush' ? 'Web push' : channel === 'telegram' ? 'Telegram' : channel);

export const BROADCAST_REFUSALS: Record<string, string> = {
  'partners.broadcast.cap': "The day's request cap is reached. Try again after midnight UTC.",
  'partners.broadcast.no_storage': 'The app keeps no uploads. Give a picture address instead.',
  'partners.broadcast.art_type': 'Pick a JPEG, PNG or WebP picture.',
  'partners.broadcast.art_size': 'The picture is larger than 5 MB.',
  'partners.broadcast.empty': 'Nobody is in this audience now. Change the criteria.',
  'partners.broadcast.state': 'This broadcast changed. Open it again.',
  'partners.broadcast.channel': 'This channel is off in the app.',
  'partners.broadcast.criterion': 'A partner cannot set this criterion.',
  'partners.broadcast.link': 'A link of the audience is not one of your links.',
  'partners.broadcast.bot': 'The bot is not live. Pick another bot.',
  'partners.broadcast.art': 'The art has no picture. Pick another one.',
  'partners.broadcast.button': 'The button needs a destination or an address.',
  'partners.broadcast.offer': 'The offer or its fields are wrong.',
  'partners.broadcast.offer_house': 'A house partner gives no offers.',
  'partners.broadcast.template_exists': 'A template has this name already.',
  'partners.broadcast.templates_max': 'You have the most templates. Delete one first.',
  'partners.twin.read_only': 'An operator reads the broadcasts of a partner and cannot write them.',
};
