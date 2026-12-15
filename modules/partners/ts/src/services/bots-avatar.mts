// The profile photo of a partner bot: the bytes of its welcome art. A brand art and the automatic
// art come from their https address, an upload from the art store. Telegram takes a profile photo
// only as a new upload, so each profile step reads the bytes again.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { providerRequest } from '@launchwrighthq/kernel/fetch';
import type { BotArt } from '../schema.mts';
import type { BrandArtRegistry } from './bots-arts.mts';
import type { BotArtStore, PartnerBotPhoto } from './bots-manager.mts';
import { ART_VIDEO } from './bots-rules.mts';

export type ArtFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface BotAvatarDeps {
  arts: () => BrandArtRegistry;
  store: () => BotArtStore | undefined;
  fetch: ArtFetch;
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

export class BotAvatarSource {
  constructor(private readonly deps: BotAvatarDeps) {}

  /** The profile photo of a welcome art, or null when the art gives no picture. */
  async photoOf(art: BotArt | null): Promise<PartnerBotPhoto | null> {
    if (art?.kind === 'upload') return this.upload(art);
    const url = art === null ? this.deps.arts().automatic() : this.deps.arts().imageUrl(art.key);
    return url === undefined ? null : this.download(url);
  }

  private async upload(art: Extract<BotArt, { kind: 'upload' }>): Promise<PartnerBotPhoto> {
    const body = await this.deps.store()?.get(art.key);
    if (body === undefined || body === null) {
      throw new LaunchwrightError('partners.bot.art_missing', 'The uploaded welcome art is not in storage. Upload it again in a bot edit.', { context: { key: art.key } });
    }
    const contentType = art.media === 'video' ? 'video/mp4' : `image/${art.key.slice(art.key.lastIndexOf('.') + 1)}`;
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
    const contentType = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0]?.trim() || 'image/jpeg';
    const stream = res.body as ReadableStream<Uint8Array> | null;
    const bytes = stream === null ? new Uint8Array() : await bytesOf(stream, 'brand art');
    return { type: typeOf(contentType), bytes, contentType };
  }
}
