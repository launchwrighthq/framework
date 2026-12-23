import { describe, expect, it } from 'vitest';
import { botFaces, clickIdRoom, copiedAddress, directFaces, landingFaces, payloadLength } from '../../../src/services/links-addresses.mts';

describe('directFaces', () => {
  it('gives the web, Mini App and bot addresses of a token in face order', () => {
    expect(directFaces('r_0123456789', { origin: 'https://podcasts.example', path: '/', bot: 'podcasts_bot' })).toEqual([
      { kind: 'web', url: 'https://podcasts.example/?ref=r_0123456789' },
      { kind: 'miniapp', url: 'https://t.me/podcasts_bot?startapp=r_0123456789' },
      { kind: 'bot', url: 'https://t.me/podcasts_bot?start=r_0123456789' },
    ]);
  });

  it('puts the web face and the proxied faces on the hostname of a link domain', () => {
    expect(directFaces('r_0123456789', { origin: 'https://podcasts.example', path: '/', bot: 'podcasts_bot' }, 'go.partner.test').map((f) => [f.kind, f.url])).toEqual([
      ['web', 'https://go.partner.test/go/r_0123456789'],
      ['miniapp', 'https://t.me/podcasts_bot?startapp=r_0123456789'],
      ['miniappProxied', 'https://go.partner.test/go/r_0123456789/app'],
      ['bot', 'https://t.me/podcasts_bot?start=r_0123456789'],
      ['botProxied', 'https://go.partner.test/go/r_0123456789/chat'],
    ]);
  });

  it('leaves out each face whose address config lacks', () => {
    expect(directFaces('r_0123456789', { path: '/' })).toEqual([]);
  });
});

describe('landingFaces', () => {
  it('gives the page of the landing on the link domain, else on the app', () => {
    expect(landingFaces('ab12cd34', { origin: 'https://podcasts.example/' })).toEqual([{ kind: 'landing', url: 'https://podcasts.example/l/ab12cd34' }]);
    expect(landingFaces('ab12cd34', { origin: 'https://podcasts.example' }, 'go.partner.test')).toEqual([{ kind: 'landing', url: 'https://go.partner.test/l/ab12cd34' }]);
  });

  it('gives no address without a landing or without a web origin', () => {
    expect(landingFaces(undefined, { origin: 'https://podcasts.example' })).toEqual([]);
    expect(landingFaces('ab12cd34', {})).toEqual([]);
  });
});

describe('botFaces', () => {
  it('opens the bot of the partner, with the bare address on the default link', () => {
    expect(botFaces('night_bot', 'r_0123456789', { isDefault: true })).toEqual([
      { kind: 'miniapp', url: 'https://t.me/night_bot?startapp=r_0123456789' },
      { kind: 'bot', url: 'https://t.me/night_bot?start=r_0123456789' },
      { kind: 'botBare', url: 'https://t.me/night_bot' },
    ]);
    expect(botFaces('night_bot', 'r_0123456789', { isDefault: false }).map((f) => f.kind)).toEqual(['miniapp', 'bot']);
    expect(botFaces(null, 'r_0123456789', { isDefault: true })).toEqual([]);
  });
});

describe('clickIdRoom', () => {
  it('counts the characters of a start value that are free for the click id', () => {
    const params = [{ name: 'click_id', enabled: true, required: false }];
    const address = copiedAddress({ kind: 'bot', url: 'https://t.me/podcasts_bot?start=r_0123456789' }, params);
    expect(clickIdRoom(address)).toBe(64 - 'r_0123456789__c_'.length);
  });

  it('is null for an address that carries no click id', () => {
    expect(clickIdRoom('https://t.me/podcasts_bot?start=r_0123456789')).toBeNull();
  });
});

describe('copiedAddress', () => {
  const param = (name: string, extra: { from?: string; enabled?: boolean } = {}) => ({ name, enabled: true, required: false, ...extra });
  const params = [param('click_id'), param('utm_source'), param('sub1', { enabled: false }), param('sub2', { from: 'zone' })];

  it('puts each enabled parameter that keeps its name in the query of a web address', () => {
    expect(copiedAddress({ kind: 'web', url: 'https://podcasts.example/?ref=r_0123456789' }, params)).toBe('https://podcasts.example/?ref=r_0123456789&click_id={click_id}&utm_source={utm_source}');
    expect(copiedAddress({ kind: 'landing', url: 'https://podcasts.example/l/ab12cd34' }, params)).toBe('https://podcasts.example/l/ab12cd34?click_id={click_id}&utm_source={utm_source}');
    expect(copiedAddress({ kind: 'miniappProxied', url: 'https://go.partner.test/go/r_0123456789/app' }, params)).toBe('https://go.partner.test/go/r_0123456789/app?click_id={click_id}&utm_source={utm_source}');
  });

  it('puts them in the start payload of the Mini App, and the click id alone in the one of a bot', () => {
    expect(copiedAddress({ kind: 'miniapp', url: 'https://t.me/podcasts_bot?startapp=r_0123456789' }, params)).toBe('https://t.me/podcasts_bot?startapp=r_0123456789__p_utm_source-{utm_source}__c_{click_id}');
    expect(copiedAddress({ kind: 'bot', url: 'https://t.me/podcasts_bot?start=r_0123456789' }, params)).toBe('https://t.me/podcasts_bot?start=r_0123456789__c_{click_id}');
    expect(copiedAddress({ kind: 'botProxied', url: 'https://go.partner.test/go/r_0123456789/chat' }, params)).toBe('https://go.partner.test/go/r_0123456789/chat?click_id={click_id}');
  });

  it('leaves an address as it is without a parameter to show, and the bare bot address always', () => {
    expect(copiedAddress({ kind: 'miniapp', url: 'https://t.me/podcasts_bot?startapp=r_0123456789' }, [])).toBe('https://t.me/podcasts_bot?startapp=r_0123456789');
    expect(copiedAddress({ kind: 'botBare', url: 'https://t.me/night_bot' }, params)).toBe('https://t.me/night_bot');
  });
});

describe('payloadLength', () => {
  it('counts the start value of a Telegram address and nothing of another address', () => {
    expect(payloadLength('https://t.me/podcasts_bot?startapp=r_0123456789')).toBe(12);
    expect(payloadLength('https://podcasts.example/?ref=r_0123456789')).toBeNull();
  });
});
