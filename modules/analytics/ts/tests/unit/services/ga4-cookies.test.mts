import { describe, expect, it } from 'vitest';
import { consentOf, gaClientId, parseStreamCookie, requestCookie, streamCookieName } from '../../../src/index.mts';

function withCookie(cookie: string): Request {
  return new Request('https://app.example.com/', { headers: { cookie } });
}

describe('requestCookie', () => {
  it('reads one cookie of the header and decodes it', () => {
    expect(requestCookie(withCookie('a=1; lw_cid=12%2E34; b=2'), 'lw_cid')).toBe('12.34');
    expect(requestCookie(withCookie('a=1'), 'lw_cid')).toBeUndefined();
    expect(requestCookie(undefined, 'lw_cid')).toBeUndefined();
  });
});

describe('gaClientId', () => {
  it('takes the last two numbers of a _ga value', () => {
    expect(gaClientId('GA1.1.111.222')).toBe('111.222');
    expect(gaClientId('GA1.2.1938475610.1765100000')).toBe('1938475610.1765100000');
  });

  it('gives undefined for a value of another form', () => {
    expect(gaClientId('GA1.1.abc.222')).toBeUndefined();
    expect(gaClientId(undefined)).toBeUndefined();
  });
});

describe('parseStreamCookie', () => {
  it('reads the session id and number of the GS1 form', () => {
    expect(parseStreamCookie('GS1.1.1765101000.4.1.1765101100.0.0.0')).toEqual({ id: 1765101000, number: 4 });
  });

  it('reads the session id and number of the GS2 form', () => {
    expect(parseStreamCookie('GS2.1.s1765101000$o4$g1$t1765101100$j60$l0$h0')).toEqual({ id: 1765101000, number: 4 });
  });

  it('gives undefined for a value without a session', () => {
    expect(parseStreamCookie('GS2.1.g1$t1765101100')).toBeUndefined();
    expect(parseStreamCookie('GS3.1.1765101000.4')).toBeUndefined();
  });
});

describe('streamCookieName', () => {
  it('drops the G- prefix of the measurement id', () => {
    expect(streamCookieName('G-ABC123XYZ9')).toBe('_ga_ABC123XYZ9');
  });
});

describe('consentOf', () => {
  it('reads the analytics and ads letters of lw_consent', () => {
    expect(consentOf(withCookie('lw_consent=a:g,d:d'))).toEqual({ analytics: 'granted', ads: 'denied' });
    expect(consentOf(withCookie('lw_consent=a%3Au%2Cd%3Ag'))).toEqual({ analytics: 'unset', ads: 'granted' });
  });

  it('gives undefined without the cookie or for another form', () => {
    expect(consentOf(withCookie('x=1'))).toBeUndefined();
    expect(consentOf(withCookie('lw_consent=yes'))).toBeUndefined();
  });
});
