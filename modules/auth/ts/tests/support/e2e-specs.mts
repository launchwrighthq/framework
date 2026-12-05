// The end-to-end specs of the screens: the real auth routes through `buildHonoApp` on PGlite, the
// real `createAuthClient` over a cookie jar, and the mail `fake` driver that captures the codes.
// A user signs in with an email code, sets up TOTP and passes the TOTP challenge.
import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeAt, stepAt } from '../../src/index.mts';
import { type AuthClient, createAuthClient, type SignInResult } from '../../src/ui/index.mts';
import { Jar, lastLinkToken, type TestApp, testApp } from './app.mts';
import { digitInputs, type Lib, paste } from './screen-specs.mts';

const ORIGIN = 'https://app.example.com';

/** A browser: one cookie jar, and the auth client of the screens over it. */
function browser(t: TestApp): { jar: Jar; client: AuthClient } {
  const jar = new Jar();
  const client = createAuthClient({
    baseUrl: ORIGIN,
    fetch: async (url, init) => {
      const headers = { ...jar.headers(), ...(init.headers as Record<string, string>) };
      return jar.take(await t.request(url.slice(ORIGIN.length), { ...init, headers }));
    },
  });
  return { jar, client };
}

function lastCode(t: TestApp): string {
  const text = t.mail().last().message.text ?? '';
  const m = /\b(\d{6})\b/.exec(text);
  if (m?.[1] === undefined) throw new Error(`no code in: ${text}`);
  return m[1];
}

/** Signs in through the SignIn screen with an email code. Gives the result of `onSignedIn`. */
async function codeSignIn(lib: Lib, t: TestApp, client: AuthClient, email: string): Promise<SignInResult> {
  const onSignedIn = vi.fn();
  lib.mount('SignIn', { client, onSignedIn });
  fireEvent.input(await screen.findByLabelText('Email address'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
  await screen.findByText(`We sent a 6-digit code to ${email}.`);
  paste(digitInputs()[0] as HTMLInputElement, lastCode(t));
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledOnce());
  lib.cleanup();
  return onSignedIn.mock.calls[0]?.[0] as SignInResult;
}

export function endToEndSpecs(lib: Lib): void {
  describe(`${lib.name} screens against the auth routes`, () => {
    let t: TestApp;
    let clock: FakeClock;

    beforeEach(async () => {
      clock = fakeClock('2026-11-11T10:00:01Z');
      t = await testApp({ clock, auth: { methods: { default: 'email-otp', drivers: { 'email-otp': {}, 'magic-link': {} } } } });
    });

    afterEach(async () => {
      lib.cleanup();
      await t.close();
    });

    it('signs in with an email code, sets up TOTP, and passes the TOTP challenge', async () => {
      const first = browser(t);
      expect(await codeSignIn(lib, t, first.client, 'ada@example.com')).toEqual({ kind: 'session', userId: expect.any(String) });
      expect((await first.jar.get(t, '/auth/session')).status).toBe(200);

      const onDone = vi.fn();
      lib.mount('TotpSetup', { client: first.client, onDone });
      const key = await screen.findByLabelText('Setup key');
      const secret = key.textContent ?? '';
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(screen.getByRole('img', { name: 'QR code for your authenticator app' }).querySelector('path')?.getAttribute('d')).not.toBe('');
      paste(digitInputs()[0] as HTMLInputElement, codeAt(secret, stepAt(clock.now())));
      const list = await screen.findByRole('list', { name: 'Your recovery codes' });
      expect(list.querySelectorAll('li')).toHaveLength(10);
      fireEvent.click(screen.getByLabelText('I saved the codes'));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', false));
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await screen.findByText('Two-factor authentication is on.');
      expect(onDone).toHaveBeenCalledOnce();
      lib.cleanup();

      // A new browser: the email code now leads to the second factor, not to a session.
      const second = browser(t);
      expect(await codeSignIn(lib, t, second.client, 'ada@example.com')).toEqual({ kind: 'second-factor' });
      expect((await second.jar.get(t, '/auth/session')).status).toBe(401);

      clock.set('2026-11-11T10:00:31Z');
      const onSignedIn = vi.fn();
      lib.mount('TotpChallenge', { client: second.client, onSignedIn });
      fireEvent.click(screen.getByLabelText('Trust this browser for 30 days'));
      paste(digitInputs()[0] as HTMLInputElement, codeAt(secret, stepAt(clock.now())));
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'session', userId: expect.any(String) }));
      expect((await second.jar.get(t, '/auth/session')).status).toBe(200);
      expect(second.jar.cookies.has('__Host-lw_trusted')).toBe(true);
    });

    it('confirms a magic link with a POST from the confirm screen, and refuses the used link', async () => {
      const { jar, client } = browser(t);
      lib.mount('SignIn', { client, mode: 'link' });
      fireEvent.input(await screen.findByLabelText('Email address'), { target: { value: 'bob@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
      await screen.findByText('We sent a sign-in link to bob@example.com. Open it on this device to sign in.');
      lib.cleanup();

      const token = lastLinkToken(t);
      const onSignedIn = vi.fn();
      lib.mount('MagicLinkConfirm', { client, token, onSignedIn });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'session', userId: expect.any(String), next: '/' }));
      expect((await jar.get(t, '/auth/session')).status).toBe(200);
      lib.cleanup();

      lib.mount('MagicLinkConfirm', { client, token, onSignedIn: vi.fn() });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await screen.findByText('This sign-in link was used already. Ask for a new link.');
    });
  });
}
