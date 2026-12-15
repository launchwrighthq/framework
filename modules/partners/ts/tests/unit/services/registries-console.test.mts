import { describe, expect, it } from 'vitest';
import { KeyedRegistry } from '../../../src/services/registries-console.mts';

const entries = () => new KeyedRegistry<{ id: string; label: string }>('widget', (e) => e.id);

describe('KeyedRegistry', () => {
  it('lists the entries in the order of registration', () => {
    const r = entries().register({ id: 'a', label: 'A' }, { id: 'b', label: 'B' }).register({ id: 'c', label: 'C' });
    expect(r.list().map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('refuses a second entry of one key with the duplicate code', () => {
    const r = entries().register({ id: 'a', label: 'Framework' });
    expect(() => r.register({ id: 'a', label: 'Product' })).toThrow(expect.objectContaining({ code: 'partners.widget.duplicate', context: { key: 'a' } }));
    expect(r.list()).toEqual([{ id: 'a', label: 'Framework' }]);
  });
});
