// The media file_id cache: a bot-scoped, content-hashed store of the
// file_id that Telegram returns for an upload. The first send of an asset uploads the bytes and
// saves the file_id under `fileid:<botId>:<hash>`; a later send of the same asset to the same bot
// sends only the file_id. A file_id is valid for one bot, and a changed asset gets a new hash, so
// the key never crosses a bot or an asset. When Telegram rejects the saved file_id, the entry is
// dropped and the bytes go up again.
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { StateStore } from '../drivers/state/contract.mts';
import type { BotApi, Params } from '../engine/services/api.mts';
import { TelegramApiError } from '../engine/services/errors.mts';
import type { Sender, SendOptions } from '../engine/services/sender.mts';
import { inputFile, type TgMessage } from '../engine/services/types.mts';

/** A media asset: the raw bytes, the MIME type, and an optional upload filename. */
export interface MediaAsset {
  bytes: Uint8Array;
  contentType: string;
  /** The multipart filename. Default `<hash>.<ext of contentType>`. */
  filename?: string;
}

/** The Bot API send method and the response field that carries the file_id of one media kind. */
export interface MediaKind {
  method: string;
  field: string;
}

export type MediaKindName = 'photo' | 'document' | 'video' | 'animation' | 'audio' | 'voice';

/** The media kinds that cache a file_id. `photo` returns an array of sizes; the rest one object. */
export const MEDIA_KINDS: Record<MediaKindName, MediaKind> = {
  photo: { method: 'sendPhoto', field: 'photo' },
  document: { method: 'sendDocument', field: 'document' },
  video: { method: 'sendVideo', field: 'video' },
  animation: { method: 'sendAnimation', field: 'animation' },
  audio: { method: 'sendAudio', field: 'audio' },
  voice: { method: 'sendVoice', field: 'voice' },
};

/** The sha256 of the asset bytes, in hex. A changed asset gives a new hash, so a new cache key. */
export function assetHash(bytes: Uint8Array): string {
  return sha256(bytes);
}

/** The state-store key of a cached file_id: bot-scoped and content-hashed. */
export function fileIdKey(botId: number, hash: string): string {
  return `fileid:${botId}:${hash}`;
}

// Telegram rejects a bad file reference with a 400 whose text names the file. A re-upload fixes it.
const BAD_FILE = /file|FILE_REFERENCE|failed to get HTTP URL/i;

/** True when a send by file_id failed because Telegram did not accept the file_id. */
export function isRejectedFileId(error: unknown): boolean {
  return error instanceof TelegramApiError && error.reason === 'bad_request' && BAD_FILE.test(error.description);
}

/** The file_id in a sent message: the largest photo size, or the file_id of the kind's object. */
function fileIdOf(message: unknown, field: string): string | undefined {
  const value = (message as Record<string, unknown> | null | undefined)?.[field];
  if (field === 'photo') {
    const sizes = Array.isArray(value) ? (value as Array<{ file_id?: string; width?: number }>) : [];
    const largest = sizes.reduce<{ file_id?: string; width?: number } | undefined>((best, size) => (!best || (size.width ?? 0) > (best.width ?? 0) ? size : best), undefined);
    return typeof largest?.file_id === 'string' ? largest.file_id : undefined;
  }
  const id = (value as { file_id?: unknown } | null | undefined)?.file_id;
  return typeof id === 'string' ? id : undefined;
}

function uploadName(asset: MediaAsset, hash: string): string {
  if (asset.filename !== undefined) return asset.filename;
  const ext = asset.contentType.split('/')[1] ?? 'bin';
  return `${hash}.${ext}`;
}

/** The send parameters for one media field, with the chat id and the extra Bot API fields. */
function sendParams(chatId: number | string, field: string, value: unknown, extra: Params): Params & { chat_id: number | string } {
  const params: Params & { chat_id: number | string } = { chat_id: chatId, ...extra };
  params[field] = value;
  return params;
}

/**
 * Sends a media asset through the sender, with a bot-scoped file_id cache. A saved file_id is sent
 * first; on a rejected file_id the entry is dropped and the bytes are uploaded, then the new file_id
 * is saved under `fileid:<botId>:<hash>` with no TTL. `extra` carries Bot API fields such as
 * `caption` or `reply_markup`.
 */
export async function sendMedia(
  sender: Sender,
  api: BotApi,
  state: StateStore,
  chatId: number | string,
  kind: MediaKindName,
  asset: MediaAsset,
  extra: Params = {},
  opts: SendOptions = {},
): Promise<TgMessage> {
  const { method, field } = MEDIA_KINDS[kind];
  const hash = assetHash(asset.bytes);
  const key = fileIdKey(api.botId, hash);
  const cached = await state.get<string>(key);
  if (typeof cached === 'string') {
    try {
      return await sender.send<TgMessage>(api, method, sendParams(chatId, field, cached, extra), opts);
    } catch (error) {
      if (!isRejectedFileId(error)) throw error;
      await state.delete(key);
    }
  }
  const upload = inputFile(asset.bytes, uploadName(asset, hash), asset.contentType);
  const message = await sender.send<TgMessage>(api, method, sendParams(chatId, field, upload, extra), opts);
  const fileId = fileIdOf(message, field);
  if (fileId !== undefined) await state.set(key, fileId);
  return message;
}
