// The Bunny drivers beyond the contract: no KV store, the HS256 token, and the refusals.
import { describe, expect, it } from 'vitest';
import { bunnyToken } from '../../../src/drivers/signedUrl/bunny.mts';
import { bunnyDrivers } from '../../../src/services/bunny-drivers.mts';
import type { SignedUrlDriver } from '../../../src/drivers/signedUrl/contract.mts';
import type { StaticSiteDriver } from '../../../src/drivers/staticSite/contract.mts';
import { cloudflareDrivers } from '../../../src/services/cloudflare-drivers.mts';
import { FakeSignedUrlDriver, readReplayFile, replayFetch, STATIC_SITE_SAMPLE } from '../../../src/testing/index.mts';
import { BUNNY, CLOUDFLARE, recorded } from '../../support/providers.mts';

describe('bunny drivers', () => {
  it('register nothing for kv', () => {
    expect(bunnyDrivers.kv).toBeUndefined();
  });

  it('sign the HS256 token of the Bunny docs: HMAC-SHA256 over path, expiry and sorted parameters', async () => {
    const { createHmac } = await import('node:crypto');
    const expected = `HS256-${createHmac('sha256', 'key').update('/v/a.mp4' + '1700000000' + 'token_path=/v/').digest('base64url')}`;
    expect(await bunnyToken('key', '/v/a.mp4', 1_700_000_000, 'token_path=/v/')).toBe(expected);
  });

  const signer = (extra: Record<string, unknown> = {}) => {
    const sign = bunnyDrivers.signedUrl;
    if (sign === undefined) throw new Error('no signedUrl driver');
    return sign({ ...BUNNY, ...extra }, { fetch: (() => Promise.reject(new Error('no call'))) as typeof fetch }) as unknown as {
      sign(u: string, o: { expiresAt: number }): Promise<string>;
      verify(u: string, n: number): Promise<boolean>;
    };
  };

  it('refuse the older SHA-256 token form in verify by default', async () => {
    const { createHash } = await import('node:crypto');
    const token = createHash('sha256').update(`${BUNNY.securityKey}/v/a.mp4${4_102_444_800}`).digest('base64url');
    expect(await signer().verify(`https://cdn.example.test/v/a.mp4?token=${token}&expires=4102444800`, 4_102_444_000)).toBe(false);
  });

  it('accept the older SHA-256 token form in verify only with signedUrl.acceptLegacy', async () => {
    const { createHash } = await import('node:crypto');
    const d = signer({ signedUrl: { acceptLegacy: true } });
    const token = createHash('sha256').update(`${BUNNY.securityKey}/v/a.mp4${4_102_444_800}`).digest('base64url');
    expect(await d.verify(`https://cdn.example.test/v/a.mp4?token=${token}&expires=4102444800`, 4_102_444_000)).toBe(true);
    expect(await d.verify(`https://cdn.example.test/v/b.mp4?token=${token}&expires=4102444800`, 4_102_444_000)).toBe(false);
  });

  it('refuse an expiry more than maxTtlSeconds after now, default 7 days', async () => {
    const now = 1_700_000_000;
    const week = 7 * 24 * 60 * 60;
    const d = signer();
    const inWeek = await d.sign('https://cdn.example.test/v/a.mp4', { expiresAt: now + week });
    const pastWeek = await d.sign('https://cdn.example.test/v/a.mp4', { expiresAt: now + week + 1 });
    expect(new URL(inWeek).searchParams.get('token')?.startsWith('HS256-')).toBe(true);
    expect(await d.verify(inWeek, now)).toBe(true);
    expect(await d.verify(pastWeek, now)).toBe(false);
    const hour = signer({ signedUrl: { maxTtlSeconds: 3600 } });
    expect(await hour.verify(await hour.sign('https://cdn.example.test/v/a.mp4', { expiresAt: now + 3600 }), now)).toBe(true);
    expect(await hour.verify(await hour.sign('https://cdn.example.test/v/a.mp4', { expiresAt: now + 3601 }), now)).toBe(false);
  });

  it('never put the API key in an error', async () => {
    const replay = (async () => new Response(JSON.stringify({ ErrorKey: 'unauthorized', Message: 'Unauthorized' }), { status: 401 })) as typeof fetch;
    const purge = bunnyDrivers.purge?.(BUNNY, { fetch: replay }) as unknown as { purge(t: { all: true }): Promise<void> };
    const err = (await purge.purge({ all: true }).catch((e: unknown) => e)) as Error & { code: string; context: unknown };
    expect(err.code).toBe('edge.bunny.request');
    expect(err.message).toContain('401');
    expect(`${err.message} ${JSON.stringify(err.context)}`).not.toContain(BUNNY.apiKey);
  });

  it('sign a directory token in the path that covers each file of the folder and no other folder', async () => {
    const { createHmac } = await import('node:crypto');
    const s = signer() as unknown as { sign(u: string, o: { expiresAt: number; scope: 'directory' }): Promise<string>; verify(u: string, n: number): Promise<boolean> };
    const url = await s.sign('https://cdn.example.test/v/1/360/index.m3u8', { expiresAt: 4_102_444_800, scope: 'directory' });
    const token = `HS256-${createHmac('sha256', BUNNY.securityKey).update('/v/1/360/' + '4102444800' + 'token_path=/v/1/360/').digest('base64url')}`;
    expect(url).toBe(`https://cdn.example.test/bcdn_token=${token}&expires=4102444800&token_path=%2Fv%2F1%2F360%2F/v/1/360/index.m3u8`);
    const segment = new URL('seg_000.ts', url).toString();
    expect(await s.verify(segment, 4_102_444_000)).toBe(true);
    expect(await s.verify(url.replace('/v/1/360/index.m3u8', '/v/2/360/index.m3u8'), 4_102_444_000)).toBe(false);
    expect(await s.verify(segment, 4_102_444_801)).toBe(false);
  });

  it('refuse a directory token on the framework and fake signers with edge.signedUrl.scope', async () => {
    const framework = cloudflareDrivers.signedUrl?.(CLOUDFLARE as never, { fetch: (() => Promise.reject(new Error('no call'))) as typeof fetch }) as unknown as SignedUrlDriver;
    await expect(framework.sign('https://cdn.example.test/v/1/a.m3u8', { expiresAt: 4_102_444_800, scope: 'directory' })).rejects.toMatchObject({ code: 'edge.signedUrl.scope' });
    await expect(new FakeSignedUrlDriver().sign('https://cdn.example.test/v/1/a.m3u8', { expiresAt: 4_102_444_800, scope: 'directory' })).rejects.toMatchObject({ code: 'edge.signedUrl.scope' });
  });

  it('delete a static site edge rule that the new files no longer name and keep a rule of another owner', async () => {
    const file = readReplayFile(recorded('bunny', 'staticSite'));
    const replay = replayFetch(file.cases['deploy uploads the pages and gives the URL'] ?? [], 'staticSite deploy');
    const factory = bunnyDrivers.staticSite;
    if (factory === undefined) throw new Error('no staticSite driver');
    await (factory(BUNNY as never, { fetch: replay.fetch }) as StaticSiteDriver).deploy(STATIC_SITE_SAMPLE);
    const deletes = replay.calls.filter((c) => c.method === 'DELETE').map((c) => c.url);
    expect(deletes).toEqual(['https://api.bunny.net/pullzone/1234567/edgerules/c7a1d9e2-0000-4000-8000-000000000002']);
    replay.assertDone();
  });

  it('refuse a rewrite rule of _redirects with edge.staticSite.rewrite', async () => {
    const file = readReplayFile(recorded('bunny', 'staticSite'));
    const exchanges = (file.cases['deploy uploads the pages and gives the URL'] ?? []).slice(0, 4);
    const replay = replayFetch(exchanges, 'staticSite rewrite');
    const factory = bunnyDrivers.staticSite;
    if (factory === undefined) throw new Error('no staticSite driver');
    const site = { ...STATIC_SITE_SAMPLE, files: STATIC_SITE_SAMPLE.files.map((f) => (f.path === '/_redirects' ? { ...f, body: new TextEncoder().encode('/app /index.html 200\n') } : f)) };
    await expect((factory(BUNNY as never, { fetch: replay.fetch }) as StaticSiteDriver).deploy(site)).rejects.toMatchObject({ code: 'edge.staticSite.rewrite' });
  });

  it.each([
    ['/blog-:id /en/blog-:id 302', 'the segment "blog-:id" is not a whole :name placeholder or a final * splat'],
    ['/docs/* /en/docs/:slug 302', 'the target names :slug, which the source path does not hold'],
    ['/a/:lang/* /b/:lang 302', 'a path with a * splat cannot also hold a :name placeholder'],
  ])('refuse the redirect %s that Bunny cannot serve with edge.staticSite.placeholder', async (line, reason) => {
    const file = readReplayFile(recorded('bunny', 'staticSite'));
    const replay = replayFetch((file.cases['deploy uploads the pages and gives the URL'] ?? []).slice(0, 4), 'staticSite placeholder');
    const factory = bunnyDrivers.staticSite;
    if (factory === undefined) throw new Error('no staticSite driver');
    const site = { ...STATIC_SITE_SAMPLE, files: STATIC_SITE_SAMPLE.files.map((f) => (f.path === '/_redirects' ? { ...f, body: new TextEncoder().encode(`${line}\n`) } : f)) };
    await expect((factory(BUNNY as never, { fetch: replay.fetch }) as StaticSiteDriver).deploy(site)).rejects.toMatchObject({
      code: 'edge.staticSite.placeholder',
      message: `Bunny cannot serve the rule "${line}": ${reason}`,
    });
  });
});
