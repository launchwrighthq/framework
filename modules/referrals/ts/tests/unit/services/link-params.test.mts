import { describe, expect, it } from 'vitest';
import { applyLinkParams, arrivalParams, clickIdOfQuery, clickIdOfValue, isLinkParamName, isLinkParamValue, type LinkParam, placeholderNames } from '../../../src/client/index.mts';

const row = (name: string, extra: Partial<LinkParam> = {}): LinkParam => ({ name, enabled: true, required: false, ...extra });

describe('the rules of a parameter', () => {
  it.each([
    ['ScCid', true],
    ['sub1', true],
    ['a'.repeat(32), true],
    ['a'.repeat(33), false],
    ['_lead', false],
    ['two__parts', false],
    ['with-dash', false],
    ['', false],
  ])('judges the name "%s" as %s', (name, want) => {
    expect(isLinkParamName(name)).toBe(want);
  });

  it('takes a value of 200 characters with spaces and refuses an empty, a longer and a control one', () => {
    expect(['zażółć 1', 'x'.repeat(200), '', 'x'.repeat(201), 'a\u0000b'].map(isLinkParamValue)).toEqual([true, true, false, false, false]);
  });
});

describe('the click id', () => {
  it('takes a base64 id of 1024 characters and refuses a longer one', () => {
    const id = `${'aB+/'.repeat(255)}aBc=`;
    expect([id.length, clickIdOfValue(id), clickIdOfValue(`${id}x`)]).toEqual([1024, id, undefined]);
  });

  it.each([
    ['?click_id=abc', 'abc'],
    ['?c=abc', 'abc'],
    ['?click_id={click_id}&c=abc', 'abc'],
    ['?click_id=a+b/c=', 'a+b/c='],
    ['?utm_source=fb', undefined],
  ])('reads the click id of %s', (query, want) => {
    expect(clickIdOfQuery(new URLSearchParams(query))).toBe(want);
  });
});

describe('arrivalParams', () => {
  it('keeps a name with capitals and a long click id, and leaves out reserved keys, click keys and bad names', () => {
    const long = 'x'.repeat(700);
    const query = new URLSearchParams({ ref: 't', c: '1', click_id: '2', landing: 'l', variant: 'a', hold: 'h', _bad: '1', ScCid: long, utm_source: 'fb ads', empty: '' });
    expect(arrivalParams(query)).toEqual({ ScCid: long, utm_source: 'fb ads' });
  });

  it('leaves out a placeholder that no network filled in', () => {
    expect(arrivalParams([['utm_source', '{utm_source}'], ['sub1', 'a{b}']])).toEqual({ sub1: 'a{b}' });
  });

  it('gives undefined for no parameter and stops at 20', () => {
    expect(arrivalParams([])).toBeUndefined();
    expect(Object.keys(arrivalParams(Array.from({ length: 30 }, (_, i) => [`p${i}`, 'v'] as const)) ?? {})).toHaveLength(20);
  });
});

describe('applyLinkParams', () => {
  it('stores a renamed parameter under its name and drops a disabled and an unlisted one', () => {
    const table = [row('utm_source', { from: 'src' }), row('sub1', { enabled: false }), row('sub2')];
    expect(applyLinkParams(table, { params: { src: 'fb', sub1: '1', sub2: '2', other: 'x' } })).toEqual({ clickId: null, params: { utm_source: 'fb', sub2: '2' }, missing: null });
  });

  it('gives the click id from a mapped name', () => {
    expect(applyLinkParams([row('click_id', { from: 'fbclid' })], { params: { fbclid: 'IwAR_1' } })).toEqual({ clickId: 'IwAR_1', params: { fbclid: 'IwAR_1' }, missing: null });
  });

  it('keeps the click id of an ad vendor that the table does not list, unless its row is off', () => {
    const arrived = { params: { gclid: 'g+1/=', ttclid: 'not valid!', other: 'x' } };
    expect(applyLinkParams([row('sub1')], arrived).params).toEqual({ gclid: 'g+1/=' });
    expect(applyLinkParams([row('gclid', { enabled: false })], arrived).params).toBeNull();
  });

  it('counts a placeholder that no network filled in as missing', () => {
    expect(applyLinkParams([row('sub1', { required: true })], { params: { sub1: '{sub1}' } })).toEqual({ clickId: null, params: null, missing: ['sub1'] });
  });

  it('counts a required click id from the click id of the arrival', () => {
    const table = [row('click_id', { required: true }), row('sub1', { required: true })];
    expect(applyLinkParams(table, { clickId: 'k1' })).toEqual({ clickId: 'k1', params: null, missing: ['sub1'] });
    expect(applyLinkParams(table, {})).toEqual({ clickId: null, params: null, missing: ['click_id', 'sub1'] });
  });

  it('takes the first source with a valid value, and then the own name', () => {
    const table = [row('click_id', { from: 'gclid' }), row('click_id', { from: 'fbclid' })];
    expect(applyLinkParams(table, { clickId: 'own', params: { gclid: 'not valid!', fbclid: 'fb1' } }).clickId).toBe('fb1');
    expect(applyLinkParams(table, { clickId: 'own' }).clickId).toBe('own');
  });

  it('keeps the click id of a table without a click row and drops it when the row is off', () => {
    expect(applyLinkParams([], { clickId: 'k1' }).clickId).toBe('k1');
    expect(applyLinkParams([row('click_id', { enabled: false })], { clickId: 'k1' }).clickId).toBeNull();
  });
});

describe('placeholderNames', () => {
  it('gives the enabled rows that read their own name', () => {
    expect(placeholderNames([row('click_id', { from: 'gclid' }), row('utm_source'), row('sub1', { enabled: false })])).toEqual(['utm_source']);
  });
});
