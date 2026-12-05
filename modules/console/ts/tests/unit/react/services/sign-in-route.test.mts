// The rules of the console sign-in route: the page to come back to, the CSRF cookie and the label
// of each refusal of `auth`.
import { describe, expect, it } from 'vitest';
import { ConsoleApiError } from '../../../../src/react/services/client.mts';
import { cookieValue } from '../../../../src/react/services/sign-in-client.mts';
import { nextPath, signInFailure, signInHref, signInText } from '../../../../src/react/services/sign-in-route.mts';

describe('nextPath', () => {
  it('opens a path of the console', () => {
    expect(nextPath('?next=%2Froles%3Ftab%3D2', '/sign-in')).toBe('/roles?tab=2');
  });

  it('opens the start page for a value that leaves the console or loops', () => {
    for (const next of ['', 'https://evil.test/', '//evil.test', '/\\evil.test', 'roles', '/sign-in', '/sign-in?next=/x']) {
      expect(nextPath(`?next=${encodeURIComponent(next)}`, '/sign-in'), next).toBe('/');
    }
    expect(nextPath('', '/sign-in')).toBe('/');
  });
});

describe('signInHref', () => {
  it('carries the page to come back to, except the start page', () => {
    expect(signInHref('/sign-in', '/roles?tab=2')).toBe('/sign-in?next=%2Froles%3Ftab%3D2');
    expect(signInHref('/sign-in', '/')).toBe('/sign-in');
  });
});

describe('cookieValue', () => {
  it('finds one cookie by its exact name', () => {
    expect(cookieValue('a=1; __Host-lw_csrf=tok; b=2', '__Host-lw_csrf')).toBe('tok');
    expect(cookieValue('x__Host-lw_csrf=no', '__Host-lw_csrf')).toBeUndefined();
    expect(cookieValue('', '__Host-lw_csrf')).toBeUndefined();
  });
});

describe('signInFailure', () => {
  it('maps the auth codes and restarts on an expired second-factor step', () => {
    expect(signInFailure(new ConsoleApiError(401, 'auth.credentials.invalid', 'no'))).toEqual({ key: 'console.signIn.error.credentials', restart: false });
    expect(signInFailure(new ConsoleApiError(401, 'auth.challenge.invalid', 'no'))).toEqual({ key: 'console.signIn.error.expired', restart: true });
    expect(signInFailure(new ConsoleApiError(429, 'http.rate_limited', 'no')).key).toBe('console.signIn.error.rate');
    expect(signInFailure(new ConsoleApiError(404, 'auth.method.off', 'no')).key).toBe('console.signIn.methodOff');
  });

  it('shows the message of any other failure', () => {
    expect(signInFailure(new TypeError('fetch failed'))).toEqual({ key: 'console.signIn.error.failed', vars: { message: 'fetch failed' }, restart: false });
  });
});

describe('signInText', () => {
  it('takes the project label first and the sign-in label as the fallback', () => {
    const t = signInText((key) => (key === 'console.signIn.submit' ? 'Anmelden' : key));
    expect(t('console.signIn.submit')).toBe('Anmelden');
    expect(t('console.signIn.error.failed', { message: 'x' })).toBe('The sign-in failed: x');
  });
});
