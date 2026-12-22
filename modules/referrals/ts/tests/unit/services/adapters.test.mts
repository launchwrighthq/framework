import { describe, expect, it } from 'vitest';
import { botAdapter, landingAdapter, parseStartPayload, telegramAdapter, webAdapter, writeStartPayload } from '../../../src/index.mts';

const PREFIX = 'r_';
const TOKEN = 'r_a1B2c3D4e5';
const LANDING = '0b6f3c1e-9a2d-4c5e-8f70-1a2b3c4d5e6f';
const HOLD = '7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';

describe('webAdapter', () => {
  const web = webAdapter(PREFIX);

  it('reads the token and the click of a ref query', () => {
    expect(web.parse({ kind: 'web', url: `https://app.example.com/?ref=${TOKEN}&c=ck.42` })).toEqual({ token: TOKEN, clickId: 'ck.42' });
  });

  it.each([
    ['the click_id key', 'click_id=abc', 'abc'],
    ['the c key', 'c=abc', 'abc'],
    ['a base64 value', 'click_id=a%2Bb%2Fc%3D', 'a+b/c='],
    ['a value of 700 characters', `click_id=${'k'.repeat(700)}`, 'k'.repeat(700)],
  ])('reads the click id from %s', (_case, query, clickId) => {
    expect(web.parse({ kind: 'web', url: `/?ref=${TOKEN}&${query}` })).toEqual({ token: TOKEN, clickId });
  });

  it('reads the hold of a landing offer and keeps it out of the params', () => {
    expect(web.parse({ kind: 'web', url: `/?ref=${TOKEN}&hold=${HOLD}` })).toEqual({ token: TOKEN, holdId: HOLD });
  });

  it('keeps a param whose name has an upper case letter', () => {
    expect(web.parse({ kind: 'web', url: `/?ref=${TOKEN}&subId=7` })).toEqual({ token: TOKEN, params: { subId: '7' } });
  });

  it('reads the partner link code of a ref value with a code group', () => {
    expect(web.parse({ kind: 'web', url: `/?ref=c3__${TOKEN}` })).toEqual({ token: TOKEN, code: 3 });
  });

  it('keeps the other query keys as params', () => {
    expect(web.parse({ kind: 'web', url: `/landing?ref=${TOKEN}&utm_source=fb&sub1=7` })).toEqual({ token: TOKEN, params: { utm_source: 'fb', sub1: '7' } });
  });

  it('reads the landing and the variant of a landing door, and keeps them out of the params', () => {
    const url = `/?ref=${TOKEN}&c=ck1&landing=${LANDING}&variant=b&utm_source=fb`;
    expect(web.parse({ kind: 'web', url })).toEqual({ token: TOKEN, clickId: 'ck1', landingId: LANDING, variant: 'b', params: { utm_source: 'fb' } });
  });

  it('reads no landing when the landing id or the variant has another shape', () => {
    expect(web.parse({ kind: 'web', url: `/?ref=${TOKEN}&landing=nope&variant=b` })).toEqual({ token: TOKEN });
    expect(web.parse({ kind: 'web', url: `/?ref=${TOKEN}&landing=${LANDING}&variant=bb` })).toEqual({ token: TOKEN });
  });

  it.each([
    ['no ref', '/?utm_source=fb'],
    ['a token of another prefix', '/?ref=x_a1B2c3D4e5'],
    ['a token one character short', '/?ref=r_a1B2c3D4e'],
    ['a code of zero', `/?ref=c0__${TOKEN}`],
    ['a URL that does not parse', 'http://['],
  ])('reads no referral from %s', (_case, url) => {
    expect(web.parse({ kind: 'web', url })).toBeNull();
  });
});

describe('telegramAdapter', () => {
  const tg = telegramAdapter(PREFIX);

  it.each([
    ['a bare token', TOKEN, { token: TOKEN }],
    ['a code and a token', `c12__${TOKEN}`, { token: TOKEN, code: 12 }],
    ['a token and a click', `${TOKEN}__c_abc`, { token: TOKEN, clickId: 'abc' }],
    ['a code, a token and a click with a separator inside', `c3__${TOKEN}__c_k__42`, { token: TOKEN, code: 3, clickId: 'k__42' }],
    ['a landing group and a click', `c3__${TOKEN}__l_${LANDING.replaceAll('-', '')}a__c_k1`, { token: TOKEN, code: 3, landingId: LANDING, variant: 'a', clickId: 'k1' }],
    ['a landing group of another shape, left out', `${TOKEN}__l_zz`, { token: TOKEN }],
  ])('reads %s from the start payload', (_case, startParam, want) => {
    expect(tg.parse({ kind: 'telegram', startParam })).toEqual(want);
  });

  it('reads every part that the payload writer wrote', () => {
    const arrival = { token: TOKEN, code: 3, clickId: 'a+b/c=', landingId: LANDING, variant: 'b', holdId: HOLD, params: { utm_source: 'fb ads' } };
    expect(tg.parse({ kind: 'telegram', startParam: writeStartPayload(arrival) })).toEqual(arrival);
  });

  it.each([
    ['an empty payload', ''],
    ['a code without a token', 'c3'],
    ['a code of four digits', `c1000__${TOKEN}`],
    ['an unknown group before the token', `s_x__${TOKEN}`],
  ])('reads no referral from %s', (_case, startParam) => {
    expect(tg.parse({ kind: 'telegram', startParam })).toBeNull();
  });
});

describe('botAdapter', () => {
  const bot = botAdapter(PREFIX);

  it('reads the payload of a start command', () => {
    expect(bot.parse({ kind: 'bot', text: `/start c3__${TOKEN}__c_z9` })).toEqual({ token: TOKEN, code: 3, clickId: 'z9' });
  });

  it('reads the payload of a start command that names the bot', () => {
    expect(bot.parse({ kind: 'bot', text: `/start@BrandBot ${TOKEN}` })).toEqual({ token: TOKEN });
  });

  it('reads no referral from a start command without a payload', () => {
    expect(bot.parse({ kind: 'bot', text: '/start' })).toBeNull();
  });
});

describe('landingAdapter', () => {
  const landing = landingAdapter(PREFIX);

  it('reads the token, the landing, the variant, the language and the click', () => {
    expect(landing.parse({ kind: 'landing', token: TOKEN, landingId: 'spring', variant: 'b', language: 'pt-BR', clickId: 'q1' })).toEqual({
      token: TOKEN,
      landingId: 'spring',
      variant: 'b',
      language: 'pt-BR',
      clickId: 'q1',
    });
  });

  it('reads no referral from a visit without a landing id', () => {
    expect(landing.parse({ kind: 'landing', token: TOKEN })).toBeNull();
  });
});

describe('parseStartPayload', () => {
  it('reads the token of a prefix that the project set', () => {
    expect(parseStartPayload('inv_ZZZZZZZZZZ', 'inv_')).toEqual({ token: 'inv_ZZZZZZZZZZ' });
  });
});
