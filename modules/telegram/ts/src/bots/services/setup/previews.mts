// The media previews of the Main Mini App. BotFather has no chat command for them, so the owner
// account sends the preview requests of Telegram itself.
import type { TelegramObject } from '../../../mtproto/index.mts';
import type { OwnerLink } from './owner-link.mts';
import { uploadMedia, type VideoProbe } from './upload.mts';

/** The previews that Telegram shows to a user whose language has none of its own. */
const EVERY_LANGUAGE = '';

type Stored = TelegramObject & { id: bigint; accessHash: bigint; fileReference: Uint8Array };

/** The input form of a preview, which a delete takes. */
function inputOf({ media }: { media: TelegramObject }): TelegramObject[] {
  const photo = media['photo'] as Stored | undefined;
  const document = media['document'] as Stored | undefined;
  const stored = photo ?? document;
  if (stored?.accessHash === undefined) return [];
  const { id, accessHash, fileReference } = stored;
  const [input, kind] = photo ? ['InputMediaPhoto', 'InputPhoto'] : ['InputMediaDocument', 'InputDocument'];
  return [{ className: input, id: { className: kind, id, accessHash, fileReference } }];
}

/** Adds `paths` in order, then deletes the previews of before. A failed upload deletes nothing. */
export async function replacePreviews(owner: OwnerLink, username: string, paths: readonly string[], probe: VideoProbe): Promise<void> {
  const { id, accessHash } = await owner.resolve(username);
  const bot = { className: 'InputUser', userId: id, accessHash };
  const before = await owner.ask<Array<{ media: TelegramObject }>>('bots.GetPreviewMedias', { bot });
  for (const path of paths) {
    await owner.gap();
    await owner.ask('bots.AddPreviewMedia', { bot, langCode: EVERY_LANGUAGE, media: await uploadMedia(owner, path, 'gallery', probe) });
  }
  const old = before.flatMap(inputOf);
  if (old.length > 0) await owner.ask('bots.DeletePreviewMedia', { bot, langCode: EVERY_LANGUAGE, media: old });
}
