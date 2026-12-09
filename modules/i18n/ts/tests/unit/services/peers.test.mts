// The local interface of the optional peer `http` of i18n. The typecheck assigns the real http
// module to it, so an http change that breaks the locale binding fails the gate.
import type { LocaleResolver } from '@launchwrighthq/http';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { HttpPeer, PeerLocaleResolver } from '../../../src/services/peers.mts';

describe('the optional peer interface of i18n', () => {
  it('matches the real http module with HttpPeer', async () => {
    const http: HttpPeer = await import('@launchwrighthq/http');
    expectTypeOf<PeerLocaleResolver>().toExtend<LocaleResolver>();
    expect(http.LOCALE_RESOLVER.name).toBe('http.localeResolver');
  });
});
