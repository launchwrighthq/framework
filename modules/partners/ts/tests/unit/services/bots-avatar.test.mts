// The profile photo of a partner bot from its welcome art, with an injected fetch and art store.
import { solidPng, squareJpeg } from '@launchwrighthq/renderer';
import { describe, expect, it } from 'vitest';
import { BrandArtRegistry } from '../../../src/services/bots-arts.mts';
import { type ArtFetch, BotAvatarSource, type JpegEncoder } from '../../../src/services/bots-avatar.mts';
import type { BotArtStore } from '../../../src/services/bots-manager.mts';

const NIGHT = { key: 'night-studio', title: 'Night studio', imageUrl: 'https://arts.example.com/night.png' };
const AUTO_URL = 'https://arts.example.com/auto.jpg';
const PICTURE = new Uint8Array([137, 80, 78, 71]);

/** An art store that holds `objects`, by key. */
function store(objects: Record<string, Uint8Array>): BotArtStore {
  return {
    presign: async (key) => `https://storage.example.com/${key}`,
    head: async (key) => (objects[key] === undefined ? null : { size: objects[key].byteLength }),
    get: async (key) => {
      const bytes = objects[key];
      return bytes === undefined ? null : (async function* () {
        yield bytes;
      })();
    },
  };
}

function source(opts: { automatic?: string; objects?: Record<string, Uint8Array>; fetched?: string[]; status?: number; picture?: Uint8Array<ArrayBuffer>; jpeg?: JpegEncoder } = {}): BotAvatarSource {
  const arts = new BrandArtRegistry().register(NIGHT);
  if (opts.automatic !== undefined) arts.setAutomatic(opts.automatic);
  const fetch: ArtFetch = async (url) => {
    opts.fetched?.push(url);
    return new Response(opts.picture ?? PICTURE, { status: opts.status ?? 200, headers: { 'content-type': url.endsWith('.png') ? 'image/png' : 'image/jpeg' } });
  };
  const jpeg = opts.jpeg;
  return new BotAvatarSource({ arts: () => arts, store: () => store(opts.objects ?? {}), fetch, ...(jpeg === undefined ? {} : { jpeg: async () => jpeg }) });
}

describe('BotAvatarSource', () => {
  it('downloads a brand art as a static photo', async () => {
    const fetched: string[] = [];
    expect(await source({ fetched }).photoOf({ kind: 'brand', key: NIGHT.key })).toEqual({ type: 'static', bytes: Buffer.from(PICTURE), contentType: 'image/png' });
    expect(fetched).toEqual([NIGHT.imageUrl]);
  });

  it('reads an uploaded picture and an uploaded video from the art store', async () => {
    const objects = { 'partners/p1/bot-art/a.webp': PICTURE, 'partners/p1/bot-art/b.mp4': new Uint8Array([0, 0, 0, 24]) };
    const avatar = source({ objects });
    expect(await avatar.photoOf({ kind: 'upload', key: 'partners/p1/bot-art/a.webp', media: 'photo', bytes: 4 })).toEqual({ type: 'static', bytes: Buffer.from(PICTURE), contentType: 'image/webp' });
    expect(await avatar.photoOf({ kind: 'upload', key: 'partners/p1/bot-art/b.mp4', media: 'video', bytes: 4 })).toMatchObject({ type: 'animated', contentType: 'video/mp4' });
  });

  it('takes the automatic card picture for the automatic art, and none without one', async () => {
    expect(await source({ automatic: AUTO_URL }).photoOf(null)).toEqual({ type: 'static', bytes: Buffer.from(PICTURE), contentType: 'image/jpeg' });
    expect(await source().photoOf(null)).toBeNull();
    expect(await source().photoOf({ kind: 'brand', key: 'gone' })).toBeNull();
  });

  it('turns a PNG brand art into a square JPEG with the encoder of renderer', async () => {
    const photo = await source({ picture: new Uint8Array(solidPng(80, 40, [200, 30, 30, 255])), jpeg: squareJpeg }).photoOf({ kind: 'brand', key: NIGHT.key });
    expect(photo).toMatchObject({ type: 'static', contentType: 'image/jpeg' });
    expect([...(photo?.bytes.slice(0, 3) ?? [])]).toEqual([0xff, 0xd8, 0xff]);
  });

  it('passes an uploaded video past the encoder and names a .jpg upload image/jpeg', async () => {
    const objects = { 'partners/p1/bot-art/b.mp4': new Uint8Array([0, 0, 0, 24]), 'partners/p1/bot-art/c.jpg': PICTURE };
    const encoded: number[] = [];
    const jpeg: JpegEncoder = async (picture) => {
      encoded.push(picture.byteLength);
      return picture;
    };
    const avatar = source({ objects, jpeg });
    expect(await avatar.photoOf({ kind: 'upload', key: 'partners/p1/bot-art/b.mp4', media: 'video', bytes: 4 })).toMatchObject({ type: 'animated', contentType: 'video/mp4' });
    expect(encoded).toEqual([]);
    expect(await source({ objects }).photoOf({ kind: 'upload', key: 'partners/p1/bot-art/c.jpg', media: 'photo', bytes: 4 })).toMatchObject({ contentType: 'image/jpeg' });
  });

  it('refuses an upload that storage lost and a brand art that does not answer', async () => {
    await expect(source().photoOf({ kind: 'upload', key: 'partners/p1/bot-art/lost.png', media: 'photo', bytes: 4 })).rejects.toMatchObject({ code: 'partners.bot.art_missing' });
    await expect(source({ status: 404 }).photoOf({ kind: 'brand', key: NIGHT.key })).rejects.toMatchObject({ code: 'partners.bot.art.not-found' });
  });
});
