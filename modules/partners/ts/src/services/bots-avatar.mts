// The profile photo of a partner bot: the bytes of its welcome art. A brand art and the automatic
// art come from their https address, an upload from the art store. Telegram takes a profile photo
// only as a new upload, so each profile step reads the bytes again. Telegram takes a static photo
// only as a JPEG, so a picture goes through the square JPEG of `renderer` when that is installed.
// Without it, a picture passes as it is, and `telegram` skips one that is not a JPEG.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { providerRequest } from '@launchwrighthq/kernel/fetch';
import type { BotArt } from '../schema.mts';
import type { BrandArtRegistry } from './bots-arts.mts';
import type { BotArtStore, PartnerBotPhoto } from './bots-manager.mts';
import { ART_VIDEO } from './bots-rules.mts';

export type ArtFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Turns a picture into a square JPEG: `squareJpeg` of `renderer`. */
export type JpegEncoder = (picture: Uint8Array) => Promise<Uint8Array>;

export interface BotAvatarDeps {
  arts: () => BrandArtRegistry;
  store: () => BotArtStore | undefined;
  fetch: ArtFetch;
  /** The JPEG encoder, or undefined when no encoder is installed. */
  jpeg?: () => Promise<JpegEncoder | undefined>;
}

const FETCH_TIMEOUT_MS = 10_000;

function tooLarge(what: string): LaunchwrightError {
  return new LaunchwrightError('partners.bot.art_size', `The ${what} is larger than ${ART_VIDEO.maxBytes / 1024 / 1024} MB.`, { context: { maxBytes: ART_VIDEO.maxBytes } });
}

/** Reads a body into one buffer of at most the video limit. */
async function bytesOf(chunks: AsyncIterable<Uint8Array>, what: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.byteLength;
    if (size > ART_VIDEO.maxBytes) throw tooLarge(what);
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

const typeOf = (contentType: string): PartnerBotPhoto['type'] => (contentType === 'video/mp4' ? 'animated' : 'static');

/** `image/jpg` of a `.jpg` key is `image/jpeg`. */
const mediaType = (contentType: string): string => (contentType === 'image/jpg' ? 'image/jpeg' : contentType);

export class BotAvatarSource {
  constructor(private readonly deps: BotAvatarDeps) {}

  /** The profile photo of a welcome art, or null when the art gives no picture. */
  async photoOf(art: BotArt | null): Promise<PartnerBotPhoto | null> {
    if (art?.kind === 'upload') return this.squared(await this.upload(art));
    const url = art === null ? this.deps.arts().automatic() : this.deps.arts().imageUrl(art.key);
    return url === undefined ? null : this.squared(await this.download(url));
  }

  /** A static picture as a square JPEG, when an encoder is installed. A video passes as it is. */
  private async squared(photo: PartnerBotPhoto): Promise<PartnerBotPhoto> {
    if (photo.type !== 'static') return photo;
    const encode = await this.deps.jpeg?.();
    return encode === undefined ? photo : { type: 'static', bytes: await encode(photo.bytes), contentType: 'image/jpeg' };
  }

  private async upload(art: Extract<BotArt, { kind: 'upload' }>): Promise<PartnerBotPhoto> {
    const body = await this.deps.store()?.get(art.key);
    if (body === undefined || body === null) {
      throw new LaunchwrightError('partners.bot.art_missing', 'The uploaded welcome art is not in storage. Upload it again in a bot edit.', { context: { key: art.key } });
    }
    const contentType = art.media === 'video' ? 'video/mp4' : mediaType(`image/${art.key.slice(art.key.lastIndexOf('.') + 1)}`);
    return { type: typeOf(contentType), bytes: await bytesOf(body, 'uploaded art'), contentType };
  }

  private async download(url: string): Promise<PartnerBotPhoto> {
    const res = await providerRequest(this.deps.fetch, {
      req: { url },
      area: 'partners.bot.art',
      supplier: 'Brand art',
      what: 'the welcome art',
      accept: 'image/*, video/mp4',
      expect: 'stream',
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const contentType = mediaType((res.headers.get('content-type') ?? 'image/jpeg').split(';')[0]?.trim() || 'image/jpeg');
    const stream = res.body as ReadableStream<Uint8Array> | null;
    const bytes = stream === null ? new Uint8Array() : await bytesOf(stream, 'brand art');
    return { type: typeOf(contentType), bytes, contentType };
  }
}
