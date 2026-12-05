import { BootError, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { EDGE, EDGE_FETCH, edgeProvider } from '../../src/index.mts';
import { readReplayFile, replayFetch } from '../../src/testing/index.mts';
import { recorded } from '../support/providers.mts';

const quiet = jsonLogger({ write: () => undefined });

async function boot(config: Record<string, unknown>, env = 'production'): Promise<ReturnType<typeof createApp>> {
  const app = createApp({ providers: [edgeProvider], config: { edge: config }, env, logger: quiet });
  await app.boot();
  return app;
}

describe('edgeProvider', () => {
  it('boots with no capability and binds EDGE', async () => {
    const app = await boot({});
    expect(app.get(EDGE).providersFor('kv')).toEqual(['cloudflare', 'fastly', 'fake']);
  });

  it('fails boot with BootError that names a missing required key, the module and the env file', async () => {
    const err = await boot({ capabilities: { purge: 'cloudflare' }, providers: { cloudflare: { zoneId: 'z' } } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context).toMatchObject({ module: 'edge', key: 'edge.providers.cloudflare.apiToken', envFile: '.env.production' });
    expect((err as Error).message).toContain('key "edge.providers.cloudflare.apiToken"');
  });

  it('names the driver key that the capability needs (zoneId for purge)', async () => {
    const err = await boot({ capabilities: { purge: 'cloudflare' }, providers: { cloudflare: { apiToken: 't' } } }).catch((e: unknown) => e);
    expect((err as BootError).context.key).toBe('edge.providers.cloudflare.zoneId');
  });

  it('names a key of the capability table when the capability table holds it', async () => {
    const err = await boot({ capabilities: { signedUrl: { provider: 'cloudflare', signingKey: 'short' } }, providers: { cloudflare: { apiToken: 't' } } }).catch(
      (e: unknown) => e,
    );
    expect((err as BootError).context.key).toBe('edge.capabilities.signedUrl.signingKey');
  });

  it('fails boot for a capability that the provider does not support and names the providers that do', async () => {
    const err = await boot({ capabilities: { kv: 'bunny' }, providers: { bunny: { apiKey: 'k' } } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context.key).toBe('edge.capabilities.kv');
    expect((err as Error).message).toContain('Providers that support kv: cloudflare, fastly');
  });

  it('fails boot for a bad config section key', async () => {
    const err = await boot({ capabilities: { cache: 'cloudflare' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BootError);
    expect((err as Error).message).toContain('edge.capabilities');
  });

  it('gives the configured driver with the fetch of EDGE_FETCH', async () => {
    const file = readReplayFile(recorded('cloudflare', 'purge'));
    const replay = replayFetch(file.cases['purges tags'] ?? []);
    const app = createApp({
      providers: [edgeProvider],
      config: { edge: { capabilities: { purge: 'cloudflare' }, providers: { cloudflare: { apiToken: 'test-cloudflare-token', zoneId: '023e105f4ecef8ad9ca31a8372d0c353' } } } },
      logger: quiet,
    });
    app.instance(EDGE_FETCH, replay.fetch);
    await app.boot();
    await app.get(EDGE).capability('purge').purge({ tags: ['article-42', 'home'] });
    expect(() => replay.assertDone()).not.toThrow();
  });
});
