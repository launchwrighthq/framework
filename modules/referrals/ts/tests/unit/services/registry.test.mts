import { describe, expect, it } from 'vitest';
import { NamedRegistry } from '../../../src/index.mts';

describe('NamedRegistry', () => {
  it('refuses a second entry of one name', () => {
    const registry = new NamedRegistry<{ name: string }>('signal').register({ name: 'burst' });
    expect(() => registry.register({ name: 'burst' })).toThrow(expect.objectContaining({ code: 'referrals.signal.duplicate', context: { name: 'burst' } }));
  });

  it('gives each entry by name and in the order of registration', () => {
    const registry = new NamedRegistry<{ name: string; n: number }>('qualifier').register({ name: 'b', n: 1 }).register({ name: 'a', n: 2 });
    expect([registry.get('a').n, registry.list().map((e) => e.name), registry.find('z')]).toEqual([2, ['b', 'a'], undefined]);
  });

  it('throws referrals.<what>.unknown for an unknown name', () => {
    expect(() => new NamedRegistry('capture').get('fax')).toThrow(expect.objectContaining({ code: 'referrals.capture.unknown' }));
  });

  it('names the module of the registry in its error codes', () => {
    const registry = new NamedRegistry<{ name: string }>('funnel', 'partners').register({ name: 'link' });
    expect(() => registry.register({ name: 'link' })).toThrow(expect.objectContaining({ code: 'partners.funnel.duplicate' }));
  });
});
