import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defaultLocaleResolver, httpProvider, LOCALE_RESOLVER, MemoryRateStore, RATE_STORE } from '../../src/index.mts';
import { fixedSizingProvider } from '../../src/testing/index.mts';
import { quiet } from '../support/boot.mts';

/** The error of createApp (it validates config sections) or of boot(), or undefined. */
async function createAppError(config: Record<string, unknown>): Promise<unknown> {
  try {
    await createApp({ providers: [httpProvider, fixedSizingProvider], config, env: 'production', logger: quiet }).boot();
    return undefined;
  } catch (err) {
    return err;
  }
}

describe('httpProvider', () => {
  it('binds the default locale resolver and a memory rate store', async () => {
    const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger: quiet });
    await app.boot();
    expect(app.get(LOCALE_RESOLVER)).toBe(defaultLocaleResolver);
    expect(app.get(RATE_STORE)).toBeInstanceOf(MemoryRateStore);
    expect(app.config.section('http')).toMatchObject({ bodyLimit: '1mb', timeoutMs: 30000, csrf: true, trustedProxies: [] });
  });

  it('fails boot with BootError that names http.trustedProxies.1 for a bad proxy range', async () => {
    const err = await createAppError({ http: { trustedProxies: ['10.0.0.0/8', 'proxy.internal'] } });
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).message).toContain('http.trustedProxies.1');
    expect((err as BootError).message).toContain('.env.production');
    expect((err as BootError).context).toMatchObject({ module: 'http', key: 'http.trustedProxies.1' });
  });

  it('fails boot for a bad size and for a cors section without origins', async () => {
    expect(((await createAppError({ http: { bodyLimit: 'huge' } })) as BootError).context).toMatchObject({ key: 'http.bodyLimit' });
    expect(((await createAppError({ http: { cors: {} } })) as BootError).context).toMatchObject({ key: 'http.cors.origins' });
  });
});
