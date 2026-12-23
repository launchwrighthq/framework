import { describe, expect, it } from 'vitest';
import { readStartPayload, type StartPayload, startPayloadTemplate, tokenPattern, writeStartPayload } from '../../../src/index.mts';

const TOKEN = 'r_a1B2c3D4e5';
const LANDING = '0b6f3c1e-9a2d-4c5e-8f70-1a2b3c4d5e6f';
const HOLD = '7c1e0b6f-2d9a-4e5c-9f70-6f5e4d3c2b1a';
const read = (payload: string): StartPayload | null => readStartPayload(payload, tokenPattern('r_'));

describe('writeStartPayload', () => {
  it('writes a payload in the characters of Telegram that reads back whole', () => {
    const all: StartPayload = { token: TOKEN, code: 3, clickId: '2vsc__5.1+/=~', landingId: LANDING, variant: 'b', holdId: HOLD, params: { utm_source: 'zażółć ads', ScCid: 'a__b_', sub1: '-7' } };
    const payload = writeStartPayload(all);
    expect(payload).toMatch(/^[A-Za-z0-9_-]{1,512}$/);
    expect(read(payload)).toEqual(all);
  });

  it('keeps the click id before the parameters when the room ends', () => {
    const payload = writeStartPayload({ token: TOKEN, clickId: 'k'.repeat(450), params: { sub1: 'x'.repeat(60), sub2: '7' } });
    expect(payload.length).toBeLessThanOrEqual(512);
    expect(read(payload)).toEqual({ token: TOKEN, clickId: 'k'.repeat(450), params: { sub2: '7' } });
  });

  it('gives the bare token when no group fits the start value of a bot', () => {
    expect(writeStartPayload({ token: TOKEN, clickId: 'k'.repeat(60) }, 64)).toBe(TOKEN);
  });

  it('leaves out a code above 999', () => {
    expect(writeStartPayload({ token: TOKEN, code: 1000 })).toBe(TOKEN);
  });
});

describe('startPayloadTemplate', () => {
  it('reads back once the network filled the values in, with separators in the click id', () => {
    const template = startPayloadTemplate({ token: TOKEN, code: 2 }, ['click_id', 'utm_source', 'sub1']);
    expect(template).toBe(`c2__${TOKEN}__p_utm_source-{utm_source}__p_sub1-{sub1}__c_{click_id}`);
    const filled = template.replace('{click_id}', 'k__p_x-1').replace('{utm_source}', 'fb_ads_').replace('{sub1}', '7');
    expect(read(filled)).toEqual({ token: TOKEN, code: 2, clickId: 'k__p_x-1', params: { utm_source: 'fb_ads_', sub1: '7' } });
  });
});

describe('readStartPayload', () => {
  it.each([
    ['a bare token', TOKEN, { token: TOKEN }],
    ['a code, a landing and a raw click', `c3__${TOKEN}__l_${LANDING.replaceAll('-', '')}a__c_k__42`, { token: TOKEN, code: 3, landingId: LANDING, variant: 'a', clickId: 'k__42' }],
    ['a token and an unknown group', `${TOKEN}__zz`, { token: TOKEN }],
    ['a token and a click id with a wrong escape', `${TOKEN}__ce_a_zz`, { token: TOKEN }],
    ['a token and a text that is no UTF-8', `${TOKEN}__pe_sub1-_FF`, { token: TOKEN }],
  ])('keeps the valid groups of %s', (_case, payload, want) => {
    expect(read(payload)).toEqual(want);
  });

  it.each(['', 'c3', `c1000__${TOKEN}`, `s_x__${TOKEN}`])('reads no token from "%s"', (payload) => {
    expect(read(payload)).toBeNull();
  });
});
