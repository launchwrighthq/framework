// The console kind registry: names, prefixes and hosts that two kinds or the operator console may not share.
import { describe, expect, it } from 'vitest';
import { ConsoleKinds, sameHost } from '../../../src/index.mts';

const KIND_HOST = 'partners.example.com';

describe('ConsoleKinds', () => {
  const def = { kind: 'member', prefix: '/member-console', operatorPrefix: '/console/orgs', leaves: () => [], session: async () => null, org: async () => null };

  it('refuses a kind host equal to the operator host, port and case aside', () => {
    expect(() => new ConsoleKinds('Console.Example.com').register({ ...def, host: 'console.example.com:443' })).toThrow(expect.objectContaining({ code: 'console.kind.host' }));
  });

  it('refuses two kinds on one host and a second kind of one name', () => {
    const kinds = new ConsoleKinds(undefined);
    kinds.register({ ...def, host: KIND_HOST });
    expect(() => kinds.register({ ...def, kind: 'other', prefix: '/other-console', host: KIND_HOST })).toThrow(expect.objectContaining({ code: 'console.kind.host' }));
    expect(() => kinds.register(def)).toThrow(expect.objectContaining({ code: 'console.kind.duplicate' }));
  });
});

describe('sameHost', () => {
  it('compares the port only when the configured host names one', () => {
    expect(sameHost('a.example.com:8443', 'a.example.com')).toBe(true);
    expect(sameHost('a.example.com:8443', 'a.example.com:443')).toBe(false);
  });
});
