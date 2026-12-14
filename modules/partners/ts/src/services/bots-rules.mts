// The rules of a partner bot: the fields of a request, the welcome art, the states that hold a
// Telegram bot, and the cap. Each check throws a 400 or 409 that names the field.
import { z } from '@launchwrighthq/kernel';
import type { BotArt, BotState, PartnerBotRow } from '../schema.mts';
import { partnerError } from './errors.mts';

export const BOT_NAME_MIN = 3;
export const BOT_NAME_MAX = 64;
export const BOT_WELCOME_MAX = 1_000;
export const BOT_BUTTON_MAX = 24;
export const BOT_NOTE_MAX = 500;
/** The most live bots of a partner without a cap of its own. */
export const BOTS_MAX = 3;

/** A Telegram bot username: 5 to 32 characters, a letter first, `bot` last, in any case. */
export const BOT_USERNAME = /^[A-Za-z][A-Za-z0-9_]{1,28}[Bb][Oo][Tt]$/;

/** An uploaded picture: 1280 by 720 after the crop, 5 MB at most. A video: MP4, 20 MB and 60 s at most. */
export const ART_PHOTO = { width: 1280, height: 720, maxBytes: 5 * 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'] } as const;
export const ART_VIDEO = { maxBytes: 20 * 1024 * 1024, maxSeconds: 60, types: ['video/mp4'] } as const;

/** The states of a bot with a lease: it waits for a Telegram bot, serves, or is suspended. */
export const HOLDING: readonly BotState[] = ['approved', 'active', 'suspended'];
/** The states that count against the cap: every bot that is not history. */
export const LIVE: readonly BotState[] = ['requested', ...HOLDING];

export const botArtSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('brand'), key: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('upload'), key: z.string().min(1).max(300), media: z.enum(['photo', 'video']), bytes: z.number().int().min(1) }),
]);

/** The face of a bot: what an edit of a live bot proposes as a whole. Null text is the product's default. */
export const botFaceSchema = z.object({
  name: z.string(),
  welcomeText: z.string().nullable().default(null),
  welcomeButton: z.string().nullable().default(null),
  art: botArtSchema.nullable().default(null),
});
export type BotFace = z.infer<typeof botFaceSchema>;

const refuse = (field: string, message: string): never => {
  throw partnerError(400, `partners.bot.${field}`, message, { field });
};

/** The username without an @ and spaces, or 400 `partners.bot.username`. */
export function checkUsername(raw: string): string {
  const name = raw.trim().replace(/^@/, '');
  if (!BOT_USERNAME.test(name)) refuse('username', 'A bot username has 5 to 32 letters, digits or _, starts with a letter and ends with "bot".');
  return name;
}

function checkArt(art: BotArt | null, prefix: string): BotArt | null {
  if (art === null || art.kind === 'brand') return art;
  if (!art.key.startsWith(prefix)) refuse('art', 'The upload belongs to another partner.');
  const max = art.media === 'photo' ? ART_PHOTO.maxBytes : ART_VIDEO.maxBytes;
  if (art.bytes > max) refuse('art', `The ${art.media === 'photo' ? 'picture' : 'video'} is larger than ${max / 1024 / 1024} MB.`);
  return art;
}

/** The checked face. A custom welcome needs its text; a button needs a custom welcome. */
export function checkFace(face: BotFace, uploadPrefix: string): BotFace {
  const name = face.name.trim();
  if (name.length < BOT_NAME_MIN || name.length > BOT_NAME_MAX) refuse('name', `A bot name has ${BOT_NAME_MIN} to ${BOT_NAME_MAX} characters.`);
  const text = face.welcomeText?.trim() || null;
  const button = face.welcomeButton?.trim() || null;
  if (text !== null && text.length > BOT_WELCOME_MAX) refuse('welcome', `A welcome has ${BOT_WELCOME_MAX} characters at most.`);
  if (button !== null && button.length > BOT_BUTTON_MAX) refuse('button', `A button has ${BOT_BUTTON_MAX} characters at most.`);
  if (button !== null && text === null) refuse('button', 'A button needs a custom welcome.');
  return { name, welcomeText: text, welcomeButton: button, art: checkArt(face.art, uploadPrefix) };
}

export function checkNote(raw: string | null | undefined): string | null {
  const note = raw?.trim() || null;
  if (note !== null && note.length > BOT_NOTE_MAX) refuse('note', `A note has ${BOT_NOTE_MAX} characters at most.`);
  return note;
}

/** The face of a stored bot. */
export const faceOf = (b: Pick<PartnerBotRow, 'name' | 'welcomeText' | 'welcomeButton' | 'art'>): BotFace => ({ name: b.name, welcomeText: b.welcomeText, welcomeButton: b.welcomeButton, art: b.art });

/** The storage key prefix of the uploads of one partner. */
export const artPrefix = (partnerId: string): string => `partners/${partnerId}/bot-art/`;

/** What an edit of a bot in `state` does: change the row, file a `bot_update` request, or refuse. */
export function editModeOf(b: Pick<PartnerBotRow, 'state'>): 'direct' | 'request' | 'locked' | null {
  if (b.state === 'deleted') return null;
  if (b.state === 'active' || b.state === 'suspended') return 'request';
  return b.state === 'approved' ? 'locked' : 'direct';
}
