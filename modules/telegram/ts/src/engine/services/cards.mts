// Image cards from the `renderer` module, sent as photos. The first send uploads the bytes; the
// `file_id` that Telegram gives back is saved per bot, so a later send of the same image sends only
// the `file_id`. The renderer is matched by shape, so this module does not need it.
import type { BotApi, Params } from './api.mts';
import type { Sender, SendOptions } from './sender.mts';
import { inputFile, type TgMessage } from './types.mts';

/** The renderer's `telegramCard` answer: a known `file_id`, or the image bytes. */
export type CardImage = { hash: string; fileId: string } | { hash: string; fileId?: undefined; key: string; contentType: string; bytes: Uint8Array };

/** The part of the renderer's `RENDERER` service that a card send needs. */
export interface CardRenderer {
  telegramCard(template: string, props: unknown, opts: { scope: string; locale?: string }): Promise<CardImage>;
  saveFileId(hash: string, scope: string, fileId: string): Promise<void>;
}

/** The scope of a bot's `file_id`s: a `file_id` is valid for one bot only. */
export function cardScope(botId: number): string {
  return `bot:${botId}`;
}

/** Sends a card as a photo through the sender. Saves the new `file_id` after an upload. */
export async function sendCard(
  sender: Sender,
  api: BotApi,
  renderer: CardRenderer,
  chatId: number | string,
  card: { template: string; props: unknown; locale?: string },
  extra: Params = {},
  opts: SendOptions = {},
): Promise<TgMessage> {
  const scope = cardScope(api.botId);
  const image = await renderer.telegramCard(card.template, card.props, { scope, ...(card.locale ? { locale: card.locale } : {}) });
  const ext = image.fileId === undefined ? (image.contentType.split('/')[1] ?? 'png') : '';
  const photo = image.fileId ?? inputFile(image.bytes as Uint8Array, `${image.hash}.${ext}`, image.contentType);
  const message = await sender.send<TgMessage>(api, 'sendPhoto', { chat_id: chatId, photo, ...extra }, opts);
  if (image.fileId === undefined) {
    const sizes = (message as { photo?: Array<{ file_id: string; width?: number }> }).photo ?? [];
    const largest = sizes.reduce<{ file_id: string; width?: number } | undefined>((best, p) => (!best || (p.width ?? 0) > (best.width ?? 0) ? p : best), undefined);
    if (largest) await renderer.saveFileId(image.hash, scope, largest.file_id);
  }
  return message;
}
