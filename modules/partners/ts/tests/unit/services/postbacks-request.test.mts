import { describe, expect, it } from 'vitest';
import type { PostbackParam } from '../../../src/schema.mts';
import { buildRequest, checkPostback, fillAddress, namesTheUser, placeholderField, PARAMS_MAX } from '../../../src/services/postbacks-request.mts';

const rows: PostbackParam[] = [
  { name: 'cid', source: 'field', field: 'click_id' },
  { name: 'ev', source: 'map', map: { 'user.paid': 'sale', 'goal.1': 'lead' } },
  { name: 'src', source: 'value', value: 'lw' },
  { name: 'sub', source: 'param', param: 'sub1' },
  { name: 'amt', source: 'field', field: 'amount' },
];

describe('placeholderField', () => {
  it('reads a tracker macro in any case and with or without underscores', () => {
    expect([placeholderField('CLICKID'), placeholderField('clickId'), placeholderField('click_id'), placeholderField('nope')]).toEqual(['click_id', 'click_id', 'click_id', undefined]);
  });
});

describe('checkPostback', () => {
  it('accepts an https address that names the click id in a placeholder', () => {
    expect(() => checkPostback({ url: 'https://track.example/pb?cid={CLICKID}', params: [] })).not.toThrow();
  });

  it.each([
    ['http://track.example/pb', 'partners.postback.url'],
    ['https://track.example/pb#x', 'partners.postback.url'],
    ['https://{click_id}.example/pb', 'partners.postback.url'],
    ['https://track.example/pb?x={nope}', 'partners.postback.placeholder'],
    ['https://track.example/pb', 'partners.postback.no_user'],
    ['https://track.example:8443/pb?cid={click_id}', 'partners.postback.port'],
  ])('refuses %s with %s', (url, code) => {
    expect(() => checkPostback({ url, params: [] })).toThrow(expect.objectContaining({ code }));
  });

  it('accepts the port of https in the address', () => {
    expect(() => checkPostback({ url: 'https://track.example:443/pb?cid={click_id}', params: [] })).not.toThrow();
  });

  it('refuses a duplicate name, a bad name, a long value and too many rows', () => {
    const base = 'https://track.example/pb';
    expect(() => checkPostback({ url: base, params: [rows[0]!, rows[0]!] })).toThrow(expect.objectContaining({ code: 'partners.postback.param_duplicate' }));
    expect(() => checkPostback({ url: base, params: [rows[0]!, { name: 'a b', source: 'value', value: 'x' }] })).toThrow(expect.objectContaining({ code: 'partners.postback.param_name' }));
    expect(() => checkPostback({ url: base, params: [rows[0]!, { name: 'v', source: 'value', value: 'x'.repeat(257) }] })).toThrow(expect.objectContaining({ code: 'partners.postback.param_value' }));
    const many = Array.from({ length: PARAMS_MAX + 1 }, (_, i) => ({ name: `p${i}`, source: 'field' as const, field: 'click_id' }));
    expect(() => checkPostback({ url: base, params: many })).toThrow(expect.objectContaining({ code: 'partners.postback.params' }));
  });
});

describe('buildRequest', () => {
  const values = { click_id: 'c 1', amount: 999, event: 'user.paid' };

  it('sends a GET table as its query in order and leaves an empty value out', () => {
    const r = buildRequest({ method: 'GET', url: 'https://track.example/pb?k=1', params: [...rows, { name: 'none', source: 'field', field: 'goal' }] }, 'user.paid', values, {});
    expect(r).toEqual({ method: 'GET', url: 'https://track.example/pb?k=1&cid=c%201&ev=sale&src=lw&sub=&amt=999', body: null });
  });

  it('sends a POST table as a JSON body in order', () => {
    const r = buildRequest({ method: 'POST', url: 'https://track.example/pb', params: rows }, 'goal.1', values, { sub1: 's-1' });
    expect(r.body).toBe('{"cid":"c 1","ev":"lead","src":"lw","sub":"s-1","amt":999}');
  });

  it('fills each placeholder URL-encoded and an absent field as empty', () => {
    expect(fillAddress('https://t.example/{click_id}?g={goal}&f={first}', { click_id: 'a/b', first: true })).toBe('https://t.example/a%2Fb?g=&f=1');
  });
});

describe('namesTheUser', () => {
  it('is true only when a named user field has a value', () => {
    const pb = { url: 'https://t.example/pb', params: [rows[0]!] };
    expect([namesTheUser(pb, { click_id: 'c' }), namesTheUser(pb, { click_id: '' }), namesTheUser(pb, { user_id: 'u' })]).toEqual([true, false, false]);
  });
});
