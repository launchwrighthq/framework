import { describe, expect, it } from 'vitest';
import { decodeHeaderText, parseUserAgent, placeOf, validTimezone } from '../../../src/index.mts';

const EDGE = { country: 'cf-ipcountry', city: 'cf-ipcity', region: 'cf-region', timezone: 'cf-timezone' };

function request(headers: Record<string, string>): Request {
  return new Request('https://app.example.com/', { headers });
}

describe('placeOf', () => {
  it('reads country, city, region and time zone behind a trusted proxy', () => {
    const req = request({ 'cf-ipcountry': 'pt', 'cf-ipcity': 'Lisbon', 'cf-region': 'Lisboa', 'cf-timezone': 'Europe/Lisbon' });
    expect(placeOf(req, '203.0.113.7', { edge: EDGE, trusted: true })).toEqual({ ip: '203.0.113.7', country: 'PT', city: 'Lisbon', region: 'Lisboa', timezone: 'Europe/Lisbon' });
  });

  it('ignores every edge header without a trusted proxy', () => {
    const req = request({ 'cf-ipcountry': 'PT', 'cf-ipcity': 'Lisbon', 'cf-timezone': 'Europe/Lisbon' });
    expect(placeOf(req, '203.0.113.7', { edge: EDGE, trusted: false })).toEqual({ ip: '203.0.113.7' });
  });

  it('marks T1 as Tor and drops XX and an unknown zone', () => {
    expect(placeOf(request({ 'cf-ipcountry': 'T1' }), undefined, { edge: EDGE, trusted: true })).toEqual({ tor: true });
    expect(placeOf(request({ 'cf-ipcountry': 'XX', 'cf-timezone': 'Mars/Base' }), undefined, { edge: EDGE, trusted: true })).toEqual({});
  });
});

describe('decodeHeaderText', () => {
  it('decodes a percent-encoded and a latin1 UTF-8 city', () => {
    expect(decodeHeaderText('M%C3%BCnchen')).toBe('München');
    expect(decodeHeaderText(String.fromCharCode(0x4d, 0xc3, 0xbc, 0x6e, 0x63, 0x68, 0x65, 0x6e))).toBe('München');
  });

  it('drops an overlong value and a control character', () => {
    expect(decodeHeaderText('a'.repeat(101))).toBeUndefined();
    expect(decodeHeaderText('Ber%0Alin')).toBeUndefined();
  });
});

describe('parseUserAgent', () => {
  it.each([
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1', { browser: 'Safari', os: 'iPadOS', form: 'tablet' }],
    ['Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 SamsungBrowser/24.0 Chrome/117.0 Mobile Safari/537.36', { browser: 'Samsung Internet', os: 'Android', form: 'phone' }],
    ['Mozilla/5.0 (Linux; Android 12; HarmonyOS; ALN-AL00) Chrome/114.0 Mobile Safari/537.36', { browser: 'Chrome', os: 'HarmonyOS', form: 'phone' }],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 YaBrowser/24.12 Safari/537.36', { browser: 'Yandex', os: 'Windows', form: 'desktop' }],
  ])('reads the browser, system and form of %s', (ua, facts) => {
    expect(parseUserAgent(ua)).toEqual(facts);
  });
});

describe('validTimezone', () => {
  it('accepts an IANA zone and refuses another name', () => {
    expect(validTimezone('America/Sao_Paulo')).toBe(true);
    expect(validTimezone('Nowhere/City')).toBe(false);
    expect(validTimezone(null)).toBe(false);
  });
});
