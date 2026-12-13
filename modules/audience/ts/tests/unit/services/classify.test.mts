import { describe, expect, it } from 'vitest';
import { classifySource, type ClassifyOptions, type SourceInput, type SourceRule } from '../../../src/index.mts';
import { makeSourceInput } from '../../../src/testing/index.mts';

const partner: SourceRule = { name: 'partner', source: 'partner', match: (i) => i.referral?.kind === 'partner' };
const startGroup: SourceRule = { name: 'start-source', source: 'paid', match: (i) => /^src_([a-z0-9]+)/.exec(i.startParam ?? '')?.[1] ?? null };
const opts: ClassifyOptions = { rules: [partner, startGroup], ownHosts: ['podcasts.example'], telegram: true };

const cases: Array<[string, Partial<SourceInput>, { source: string; channel: string; rule: string }]> = [
  ['a product rule', { referral: { kind: 'partner' } }, { source: 'partner', channel: 'partner', rule: 'partner' }],
  ['an inviting user', { referral: { inviterId: 'u-7' } }, { source: 'invite', channel: 'invite', rule: 'invite' }],
  ['a paid UTM medium', { utmSource: 'fb', utmMedium: 'cpc' }, { source: 'paid', channel: 'facebook', rule: 'utm-paid' }],
  ['an email UTM medium', { utmSource: 'weekly', utmMedium: 'newsletter' }, { source: 'email', channel: 'weekly', rule: 'utm-email' }],
  ['a UTM source on the social list', { utmSource: 'ig' }, { source: 'social', channel: 'instagram', rule: 'utm-social' }],
  ['a paid click id', { clickIdName: 'msclkid' }, { source: 'paid', channel: 'bing', rule: 'click-id' }],
  ['fbclid', { clickIdName: 'fbclid' }, { source: 'social', channel: 'facebook', rule: 'fbclid' }],
  ['a search engine referrer', { referrer: 'https://www.google.co.uk/search?q=x' }, { source: 'search', channel: 'google', rule: 'search-referrer' }],
  ['a social referrer', { referrer: 'https://t.co/abc' }, { source: 'social', channel: 'x', rule: 'social-referrer' }],
  ['an in-app browser', { userAgent: 'Mozilla/5.0 (iPhone) Instagram 300.0' }, { source: 'social', channel: 'instagram', rule: 'in-app' }],
  ['another referrer', { referrer: 'https://blog.news.example.co.uk/post' }, { source: 'websites', channel: 'example.co.uk', rule: 'referrer' }],
  ['a Telegram start parameter', { startParam: 'promo42' }, { source: 'telegram-link', channel: 'telegram', rule: 'telegram-start' }],
];

describe('classifySource', () => {
  it.each(cases)('classifies %s by its rule', (_name, input, want) => {
    expect(classifySource(makeSourceInput(input), opts)).toEqual(want);
  });

  it('gives direct when no rule matches', () => {
    expect(classifySource(makeSourceInput(), opts)).toEqual({ source: 'direct', channel: 'direct', rule: 'direct' });
  });

  it('lets the earlier rule win when two rules match', () => {
    const both = makeSourceInput({ referral: { inviterId: 'u-7' }, utmSource: 'google', utmMedium: 'cpc', referrer: 'https://www.bing.com/' });
    expect(classifySource(both, opts)).toEqual({ source: 'invite', channel: 'invite', rule: 'invite' });
    expect(classifySource({ ...both, referral: { kind: 'partner', inviterId: 'u-7' } }, opts).rule).toBe('partner');
  });

  it('takes the channel string that a product rule gives', () => {
    expect(classifySource(makeSourceInput({ startParam: 'src_tgads_spring' }), opts)).toEqual({ source: 'paid', channel: 'tgads', rule: 'start-source' });
  });

  it('skips a referrer under an own host and reaches the next rule', () => {
    const own = makeSourceInput({ referrer: 'https://app.podcasts.example/home', startParam: 'promo42' });
    expect(classifySource(own, opts).rule).toBe('telegram-start');
    expect(classifySource(own, { ...opts, telegram: false }).rule).toBe('direct');
  });

  it('counts the extra hosts of a configured search engine', () => {
    const extra: ClassifyOptions = { searchEngines: [{ channel: 'kagi', hosts: ['kagi.com'], aliases: ['kagi'] }] };
    expect(classifySource(makeSourceInput({ referrer: 'https://kagi.com/search' }), extra)).toEqual({ source: 'search', channel: 'kagi', rule: 'search-referrer' });
  });
});
