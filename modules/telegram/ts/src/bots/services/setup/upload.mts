// The files of a setup: the upload in parts, and the media of a file as BotFather accepts it.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { promisify } from 'node:util';
import type { TelegramObject } from '../../../mtproto/index.mts';
import { type OwnerLink, SetupStop } from './owner-link.mts';

const PART_BYTES = 512 * 1024;
/** Over it, Telegram takes a file through `upload.SaveBigFilePart` only. */
const BIG_FILE_BYTES = 10 * 1024 * 1024;

const MIME: Readonly<Record<string, string>> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4' };

/** The sizes of a video that BotFather takes for the description picture. */
const GIF_SIZES = ['320x180', '640x360', '960x540'];

export interface VideoShape {
  /** In seconds. */
  duration: number;
  width: number;
  height: number;
  sound: boolean;
}
export type VideoProbe = (path: string) => Promise<VideoShape>;

/** Reads a video with `ffprobe`. */
export const probeVideo: VideoProbe = async (path) => {
  try {
    const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', path]);
    const { streams = [], format } = JSON.parse(stdout) as { streams?: Array<{ codec_type?: string; width?: number; height?: number }>; format?: { duration?: string } };
    const video = streams.find((s) => s.codec_type === 'video');
    return { duration: Number(format?.duration ?? 0), width: video?.width ?? 0, height: video?.height ?? 0, sound: streams.some((s) => s.codec_type === 'audio') };
  } catch (cause) {
    throw new SetupStop('telegram.setup.file', `ffprobe cannot read ${basename(path)}. Install ffmpeg, or check the file.`, { cause });
  }
};

export const randomId = (): bigint => randomBytes(8).readBigInt64LE();

async function uploadFile(owner: OwnerLink, path: string): Promise<TelegramObject> {
  const bytes = await readFile(path);
  const parts = Math.max(1, Math.ceil(bytes.length / PART_BYTES));
  const big = bytes.length > BIG_FILE_BYTES;
  const id = randomId();
  for (let part = 0; part < parts; part++) {
    const chunk = new Uint8Array(bytes.subarray(part * PART_BYTES, (part + 1) * PART_BYTES));
    const params = { fileId: id, filePart: part, bytes: chunk };
    await (big ? owner.ask('upload.SaveBigFilePart', { ...params, fileTotalParts: parts }) : owner.ask('upload.SaveFilePart', params));
  }
  const file = { id, parts, name: basename(path) };
  return big ? { className: 'InputFileBig', ...file } : { className: 'InputFile', ...file, md5Checksum: createHash('md5').update(bytes).digest('hex') };
}

/**
 * How BotFather takes a file: `file` keeps the bytes as a document, `gallery` is a photo or a
 * video, and `gif` is a photo or a video without sound that Telegram shows as a GIF.
 */
export type UploadAs = 'file' | 'gallery' | 'gif';

function checkGif(path: string, { width, height, sound }: VideoShape): void {
  if (sound) throw new SetupStop('telegram.setup.file', `${basename(path)} has sound, and BotFather takes a video without sound only.`);
  if (!GIF_SIZES.includes(`${width}x${height}`)) throw new SetupStop('telegram.setup.file', `${basename(path)} is ${width}x${height}. BotFather takes a video of ${GIF_SIZES.join(', ')}.`);
}

/** Uploads the file at `path` and gives its `InputMedia`. */
export async function uploadMedia(owner: OwnerLink, path: string, as: UploadAs, probe: VideoProbe): Promise<TelegramObject> {
  const extension = extname(path).toLowerCase();
  const mimeType = MIME[extension] ?? 'application/octet-stream';
  const name = { className: 'DocumentAttributeFilename', fileName: basename(path) };
  if (as === 'file') return { className: 'InputMediaUploadedDocument', file: await uploadFile(owner, path), forceFile: true, mimeType, attributes: [name] };
  if (extension !== '.mp4') return { className: 'InputMediaUploadedPhoto', file: await uploadFile(owner, path) };
  const shape = await probe(path);
  if (as === 'gif') checkGif(path, shape);
  // Telegram drops the GIF mark of an upload with the flag `nosoundVideo`, so the attribute alone says it.
  const video = { className: 'DocumentAttributeVideo', duration: shape.duration, w: shape.width, h: shape.height, supportsStreaming: true, ...(shape.sound ? {} : { nosound: true }) };
  const attributes = [...(as === 'gif' ? [{ className: 'DocumentAttributeAnimated' }] : []), video, name];
  return { className: 'InputMediaUploadedDocument', file: await uploadFile(owner, path), mimeType, attributes };
}
