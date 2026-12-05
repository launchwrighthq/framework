import { describe, expect, it } from 'vitest';
import { labHref, patchQuery, slugOfPath } from '../../../../src/app/services/location.mts';

describe('slugOfPath', () => {
  it.each([
    ['/lab/', null],
    ['/lab/pricing-2/', 'pricing-2'],
    ['/lab/pricing-2', 'pricing-2'],
    ['/lab/api/experiments', null],
    ['/lab/files/lab/x/index.html', null],
    ['/other/pricing/', null],
  ])('reads the experiment of %s', (path, slug) => {
    expect(slugOfPath(path)).toBe(slug);
  });
});

describe('patchQuery', () => {
  it('sets new keys and removes the keys of a null or empty value', () => {
    const query = patchQuery('?mode=grid&device=phone&state=empty', { mode: 'focus', state: null, device: '', theme: 'dark' });
    expect(query.toString()).toBe('mode=focus&theme=dark');
  });
});

describe('labHref', () => {
  it('writes the path of an experiment with its query', () => {
    expect(labHref('pricing', new URLSearchParams('mode=focus'))).toBe('/lab/pricing/?mode=focus');
    expect(labHref(null)).toBe('/lab/');
  });
});
