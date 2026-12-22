// The DOM specs of the sign-in screens. The Solid and the React test files run the same specs,
// each with its own mount, so both libraries show the same behaviour.
import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatWhen } from '../../src/ui/index.mts';
import { CODES, fakeClient, NEW_CODES, OPTIONS, refusal, SESSIONS, SESSIONS_VIEW, USER_ZONE } from './fake-client.mts';
import { accountSpecs } from './account-specs.mts';

/** The screens of both libraries, by export name. */
export type ScreenName =
  | 'SignIn'
  | 'CodeEntry'
  | 'MagicLinkConfirm'
  | 'TotpSetup'
  | 'TotpChallenge'
  | 'RecoveryCodes'
  | 'Sessions'
  | 'ImpersonationBanner'
  | 'Devices'
  | 'ConnectedAccounts'
  | 'LinkConfirm'
  | 'AccountSwitcher'
  | 'SecurityActivity'
  | 'PasswordReset'
  | 'PasswordResetConfirm'
  | 'InviteAccept';

export interface Lib {
  name: string;
  mount(screen: ScreenName, props: Record<string, unknown>): void;
  cleanup(): void;
}

export function digitInputs(): HTMLInputElement[] {
  return Array.from({ length: 6 }, (_, i) => screen.getByLabelText(`Digit ${i + 1} of 6`) as HTMLInputElement);
}

export function paste(el: Element, text: string): void {
  fireEvent.paste(el, { clipboardData: { getData: () => text } });
}

export function screenSpecs(lib: Lib): void {
  afterEach(() => lib.cleanup());
  accountSpecs(lib);

  describe(`${lib.name} SignIn`, () => {
    it('signs in with an email code: options, send, paste the code, verify', async () => {
      const client = fakeClient();
      const onSignedIn = vi.fn();
      lib.mount('SignIn', { client, onSignedIn });
      expect(screen.getByRole('status').textContent).toBe('Loading');
      const email = (await screen.findByLabelText('Email address')) as HTMLInputElement;
      expect(screen.getByText('Continue with Google').getAttribute('href')).toBe('/auth/oidc/google/start');
      expect(screen.getByRole('button', { name: 'Sign in with a password' })).toBeTruthy();
      fireEvent.input(email, { target: { value: 'ada@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
      await screen.findByText('We sent a 6-digit code to ada@example.com.');
      expect(client.requestCode).toHaveBeenCalledWith('ada@example.com');
      const inputs = digitInputs();
      await waitFor(() => expect(document.activeElement).toBe(inputs[0]));
      expect(screen.getByRole('button', { name: /Send again in 30 seconds/ })).toHaveProperty('disabled', true);
      paste(inputs[2] as HTMLInputElement, '123 456');
      await waitFor(() => expect(client.verifyCode).toHaveBeenCalledWith('ada@example.com', '123456'));
      expect(digitInputs().map((i) => i.value).join('')).toBe('123456');
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'session', userId: 'u1' }));
    });

    it('sends a magic link when it is the default, and shows a field error for a bad email', async () => {
      const client = fakeClient({
        requestMagicLink: vi.fn().mockRejectedValueOnce(refusal(400, 'auth.input.invalid')).mockResolvedValue(undefined),
      });
      lib.mount('SignIn', { client, options: { ...OPTIONS, default: 'magic-link', methods: ['magic-link'] }, resendSeconds: 5 });
      const email = screen.getByLabelText('Email address');
      fireEvent.input(email, { target: { value: 'nope' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
      const error = await screen.findByText('Enter a valid email address.');
      expect(error.closest('[role="alert"]')).not.toBeNull();
      expect(email.getAttribute('aria-invalid')).toBe('true');
      expect(screen.queryByText('Continue with Google')).toBeNull();
      fireEvent.input(email, { target: { value: 'ada@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
      await screen.findByText('We sent a sign-in link to ada@example.com. Open it on this device to sign in.');
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Sign in'));
      expect(screen.getByRole('button', { name: 'Send again in 5 seconds' })).toHaveProperty('disabled', true);
    });

    it('signs in with a password when the project turned it on', async () => {
      const client = fakeClient({ signInWithPassword: vi.fn().mockRejectedValueOnce(refusal(401, 'auth.credentials.invalid')).mockResolvedValue({ kind: 'second-factor' }) });
      const onSignedIn = vi.fn();
      lib.mount('SignIn', { client, options: OPTIONS, onSignedIn });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in with a password' }));
      fireEvent.input(screen.getByLabelText('Email address'), { target: { value: 'ada@example.com' } });
      fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a long password' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await screen.findByText('The email address or the password is not correct.');
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'second-factor' }));
      expect(client.signInWithPassword).toHaveBeenLastCalledWith('ada@example.com', 'a long password');
    });

    it('shows the rate limit with the seconds of Retry-After', async () => {
      const client = fakeClient({ requestCode: vi.fn().mockRejectedValue(refusal(429, 'auth.rate.limited', 42)) });
      lib.mount('SignIn', { client, options: OPTIONS });
      fireEvent.input(screen.getByLabelText('Email address'), { target: { value: 'ada@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
      expect((await screen.findByText('Too many attempts. Try again in 42 seconds.')).getAttribute('aria-live')).toBe('assertive');
    });

    it('shows a retry when the options do not load', async () => {
      const client = fakeClient({ options: vi.fn().mockRejectedValueOnce(refusal(0, 'client.network')).mockResolvedValue(OPTIONS) });
      lib.mount('SignIn', { client });
      await screen.findByText('There is no connection. Check your network and try again.');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await screen.findByLabelText('Email address');
    });
  });

  describe(`${lib.name} CodeEntry`, () => {
    it('moves the focus per digit, clears a wrong code, and closes an expired code until a new one comes', async () => {
      const client = fakeClient({
        verifyCode: vi
          .fn()
          .mockRejectedValueOnce(refusal(401, 'auth.credentials.invalid'))
          .mockRejectedValueOnce(refusal(410, 'auth.code.expired'))
          .mockResolvedValue({ kind: 'second-factor' }),
      });
      const onSignedIn = vi.fn();
      lib.mount('CodeEntry', { client, email: 'ada@example.com', onSignedIn, startedAt: 0 });
      for (const [i, d] of ['1', '2', '3', '4', '5', '6'].entries()) {
        fireEvent.input(digitInputs()[i] as HTMLInputElement, { target: { value: d } });
        if (i < 5) expect(document.activeElement).toBe(digitInputs()[i + 1]);
      }
      await screen.findByText('The code is not valid. Try again.');
      expect(digitInputs().every((i) => i.value === '')).toBe(true);
      await waitFor(() => expect(document.activeElement).toBe(digitInputs()[0]));
      expect(digitInputs()[0]?.getAttribute('aria-invalid')).toBe('true');

      fireEvent.input(digitInputs()[0] as HTMLInputElement, { target: { value: '9' } });
      fireEvent.keyDown(digitInputs()[1] as HTMLInputElement, { key: 'Backspace' });
      expect(document.activeElement).toBe(digitInputs()[0]);
      await waitFor(() => expect(digitInputs()[0]?.value).toBe(''));

      paste(digitInputs()[0] as HTMLInputElement, '654321');
      await screen.findByText('The code has expired. Ask for a new code.');
      expect(digitInputs()[0]?.closest('fieldset')?.disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
      await screen.findByText('We sent a new code.');
      expect(client.requestCode).toHaveBeenCalledWith('ada@example.com');
      await waitFor(() => expect(digitInputs()[0]?.closest('fieldset')?.disabled).toBe(false));
      paste(digitInputs()[0] as HTMLInputElement, '111111');
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'second-factor' }));
    });

    it('locks after too many wrong codes', async () => {
      const client = fakeClient({ verifyCode: vi.fn().mockRejectedValue(refusal(429, 'auth.code.locked')) });
      lib.mount('CodeEntry', { client, email: 'ada@example.com', onSignedIn: vi.fn() });
      paste(digitInputs()[0] as HTMLInputElement, '123456');
      await screen.findByText('Too many wrong codes. Ask for a new code.');
      expect(screen.getByRole('button', { name: 'Send a new code' })).toBeTruthy();
    });
  });

  describe(`${lib.name} MagicLinkConfirm`, () => {
    it('POSTs the token with the CSRF value on the button and goes on', async () => {
      const client = fakeClient();
      const onSignedIn = vi.fn();
      lib.mount('MagicLinkConfirm', { client, token: 'tok-1', onSignedIn });
      expect(client.linkCsrf).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'session', userId: 'u1', next: '/home' }));
      expect(client.confirmMagicLink).toHaveBeenCalledWith('tok-1', 'csrf-1');
      expect(screen.getByRole('status').textContent).toBe('You are signed in.');
    });

    it.each([
      ['auth.link.used', 410, 'This sign-in link was used already. Ask for a new link.'],
      ['auth.link.expired', 410, 'This sign-in link has expired. Ask for a new link.'],
      ['auth.link.invalid', 401, 'This sign-in link is not valid. Ask for a new link.'],
    ])('closes on %s and offers a new link', async (code, status, text) => {
      const client = fakeClient({ confirmMagicLink: vi.fn().mockRejectedValue(refusal(status, code)) });
      lib.mount('MagicLinkConfirm', { client, token: 'tok-1', signInUrl: '/sign-in' });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      expect((await screen.findByText(text)).getAttribute('role')).toBe('alert');
      expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
      expect(screen.getByText('Ask for a new link').getAttribute('href')).toBe('/sign-in');
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Sign in'));
    });

    it('keeps the button after a rate limit', async () => {
      const client = fakeClient({ confirmMagicLink: vi.fn().mockRejectedValueOnce(refusal(429, 'auth.rate.limited', 3)) });
      lib.mount('MagicLinkConfirm', { client, token: 'tok-1', onSignedIn: vi.fn() });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      await screen.findByText('Too many attempts. Try again in 3 seconds.');
      expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', false);
    });
  });

  describe(`${lib.name} TOTP`, () => {
    it('sets up TOTP: QR code and secret, confirm with a code, recovery codes once; then passes the challenge', async () => {
      const client = fakeClient({ confirmTotp: vi.fn().mockRejectedValueOnce(refusal(401, 'auth.totp.invalid')).mockResolvedValue(CODES) });
      const onDone = vi.fn();
      lib.mount('TotpSetup', { client, onDone });
      const qr = await screen.findByRole('img', { name: 'QR code for your authenticator app' });
      expect(qr.querySelector('path')?.getAttribute('d')).toMatch(/^M4 4h1v1h-1z/);
      expect(screen.getByLabelText('Setup key').textContent).toBe('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
      expect(Array.from(screen.getByLabelText('Setup key').children).map((s) => s.textContent)).toEqual(['JBSW', 'Y3DP', 'EHPK', '3PXP', 'JBSW', 'Y3DP', 'EHPK', '3PXP']);
      paste(digitInputs()[0] as HTMLInputElement, '000000');
      await screen.findByText('The code is not valid. Try again.');
      await waitFor(() => expect(document.activeElement).toBe(digitInputs()[0]));
      paste(digitInputs()[0] as HTMLInputElement, '123456');
      const list = await screen.findByRole('list', { name: 'Your recovery codes' });
      expect(Array.from(list.querySelectorAll('li')).map((li) => li.textContent)).toEqual(CODES);
      expect(client.confirmTotp).toHaveBeenLastCalledWith('123456');
      expect(screen.queryByRole('img')).toBeNull();
      const done = screen.getByRole('button', { name: 'Done' });
      expect(done).toHaveProperty('disabled', true);
      fireEvent.click(screen.getByLabelText('I saved the codes'));
      await waitFor(() => expect(done).toHaveProperty('disabled', false));
      fireEvent.click(done);
      await screen.findByText('Two-factor authentication is on.');
      expect(onDone).toHaveBeenCalledOnce();
      expect(screen.queryByText(CODES[0] as string)).toBeNull();
      lib.cleanup();

      const challenge = fakeClient({ challengeTotp: vi.fn().mockRejectedValueOnce(refusal(401, 'auth.totp.invalid')).mockResolvedValue({ kind: 'session', userId: 'u1' }) });
      const onSignedIn = vi.fn();
      lib.mount('TotpChallenge', { client: challenge, onSignedIn, trustDays: 30 });
      expect(document.activeElement).toBe(digitInputs()[0]);
      paste(digitInputs()[0] as HTMLInputElement, '999999');
      await screen.findByText('The code is not valid. Try again.');
      fireEvent.click(screen.getByLabelText('Trust this browser for 30 days'));
      paste(digitInputs()[0] as HTMLInputElement, '123456');
      await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ kind: 'session', userId: 'u1' }));
      expect(challenge.challengeTotp).toHaveBeenLastCalledWith({ code: '123456', trust: true });
    });

    it('takes a recovery code instead, and sends the user back when the step expired', async () => {
      const client = fakeClient({ challengeTotp: vi.fn().mockRejectedValue(refusal(401, 'auth.challenge.invalid')) });
      lib.mount('TotpChallenge', { client, signInUrl: '/sign-in' });
      fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
      const field = await screen.findByLabelText('Recovery code');
      await waitFor(() => expect(document.activeElement).toBe(field));
      fireEvent.input(field, { target: { value: 'abcde-fghjk' } });
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
      await screen.findByText('The sign-in step has expired. Sign in again.');
      expect(client.challengeTotp).toHaveBeenCalledWith({ recoveryCode: 'abcde-fghjk', trust: false });
      expect(screen.getByText('Sign in again').getAttribute('href')).toBe('/sign-in');
    });

    it('shows the enrollment or the on state that the page loaded, and enrolls no second time', async () => {
      const client = fakeClient();
      const enrollment = await client.enrollTotp();
      client.enrollTotp.mockClear();
      lib.mount('TotpSetup', { client, enrollment });
      await screen.findByRole('img', { name: 'QR code for your authenticator app' });
      expect(screen.getByLabelText('Setup key').textContent).toBe(enrollment.secret);
      lib.cleanup();
      lib.mount('TotpSetup', { client, enabled: true });
      await screen.findByText('Two-factor authentication is on already.');
      expect(client.enrollTotp).not.toHaveBeenCalled();
    });

    it('says when TOTP is on already, and offers a retry after a failed enrollment', async () => {
      lib.mount('TotpSetup', { client: fakeClient({ enrollTotp: vi.fn().mockRejectedValue(refusal(409, 'auth.totp.enrolled')) }) });
      await screen.findByText('Two-factor authentication is on already.');
      lib.cleanup();
      const base = fakeClient();
      const client = fakeClient({ enrollTotp: vi.fn().mockRejectedValueOnce(refusal(500, 'http.error')).mockImplementation(base.enrollTotp) });
      lib.mount('TotpSetup', { client });
      await screen.findByText('Something went wrong on our side. Try again.');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await screen.findByRole('img', { name: 'QR code for your authenticator app' });
    });
  });

  describe(`${lib.name} RecoveryCodes`, () => {
    it('shows the codes once, then makes new codes after a confirmation with a TOTP code', async () => {
      const client = fakeClient({ regenerateRecoveryCodes: vi.fn().mockRejectedValueOnce(refusal(401, 'auth.totp.invalid')).mockResolvedValue(NEW_CODES) });
      const onDone = vi.fn();
      lib.mount('RecoveryCodes', { client, codes: CODES, onDone });
      expect(screen.getAllByRole('listitem')).toHaveLength(10);
      fireEvent.click(screen.getByLabelText('I saved the codes'));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', false));
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryAllByRole('listitem')).toHaveLength(0));
      expect(onDone).toHaveBeenCalledOnce();

      const open = screen.getByRole('button', { name: 'Make new codes' });
      fireEvent.click(open);
      const dialog = await screen.findByRole('dialog', { name: 'Make new recovery codes?' });
      const field = screen.getByLabelText('Authenticator code');
      await waitFor(() => expect(document.activeElement).toBe(field));
      fireEvent.keyDown(dialog, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(client.regenerateRecoveryCodes).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Make new codes' }));
      await screen.findByRole('dialog');
      fireEvent.input(screen.getByLabelText('Authenticator code'), { target: { value: '111 111' } });
      const confirm = () => screen.getAllByRole('button', { name: 'Make new codes' }).find((b) => b.closest('[role="dialog"]')) as HTMLElement;
      fireEvent.click(confirm());
      await screen.findByText('The code is not valid. Try again.');
      fireEvent.click(confirm());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(client.regenerateRecoveryCodes).toHaveBeenLastCalledWith('111111');
      const items = await screen.findAllByRole('listitem');
      expect(items.map((li) => li.textContent)).toEqual(NEW_CODES);
    });
  });

  describe(`${lib.name} Sessions`, () => {
    it('lists the sessions with place and device, revokes one, then all others after a confirmation', async () => {
      const client = fakeClient({ revokeOtherSessions: vi.fn(async () => 1) });
      lib.mount('Sessions', { client });
      expect(screen.getByRole('status').textContent).toBe('Loading');
      const list = await screen.findByRole('list', { name: 'Sessions' });
      const items = Array.from(list.querySelectorAll('li'));
      expect(items).toHaveLength(3);
      expect(items[0]?.textContent).toContain('Firefox on Linux');
      expect(items[0]?.textContent).toContain('This device');
      expect(items[0]?.textContent).toContain('203.0.113.5, DE');
      expect(items[0]?.querySelector('button')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Sign out Safari on iOS' }));
      await screen.findByText('The session is signed out.');
      expect(client.revokeSession).toHaveBeenCalledWith('s-phone');
      expect(screen.queryByText('Safari on iOS')).toBeNull();
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Sessions'));

      fireEvent.click(screen.getByRole('button', { name: 'Sign out all other sessions' }));
      const dialog = await screen.findByRole('dialog', { name: 'Sign out all other sessions?' });
      expect(client.revokeOtherSessions).not.toHaveBeenCalled();
      fireEvent.click(dialog.querySelector('button') as HTMLElement);
      await screen.findByText('1 session is signed out.');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByText('Chrome on Windows')).toBeNull();
      expect(screen.getByText('No other device is signed in.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Sign out all other sessions' })).toBeNull();
    });

    it('shows the sessions that the page loaded and loads them no second time', async () => {
      const client = fakeClient();
      lib.mount('Sessions', { client, sessions: SESSIONS_VIEW });
      const list = await screen.findByRole('list', { name: 'Sessions' });
      expect(list.querySelectorAll('li')).toHaveLength(SESSIONS_VIEW.sessions.length);
      expect(client.sessions).not.toHaveBeenCalled();
    });

    it('shows the last use in the user zone and the time zone of each session', async () => {
      lib.mount('Sessions', { client: fakeClient() });
      const list = await screen.findByRole('list', { name: 'Sessions' });
      const items = Array.from(list.querySelectorAll('li'));
      expect(items[1]?.textContent).toContain(`Last active ${formatWhen(SESSIONS[1]?.lastSeenAt ?? '', USER_ZONE)}`);
      expect(items[1]?.textContent).toContain('Time zone: Europe/Vienna');
    });

    it('shows a revoke error and a retry for a failed load', async () => {
      const client = fakeClient({
        sessions: vi.fn().mockRejectedValueOnce(refusal(0, 'client.network')).mockResolvedValue(SESSIONS_VIEW),
        revokeSession: vi.fn().mockRejectedValue(refusal(404, 'auth.session.unknown')),
      });
      lib.mount('Sessions', { client });
      await screen.findByText('There is no connection. Check your network and try again.');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Sign out Chrome on Windows' }));
      expect((await screen.findByText('Something went wrong. Try again.')).getAttribute('role')).toBe('alert');
      expect(screen.getByText('Chrome on Windows')).toBeTruthy();
    });
  });

  describe(`${lib.name} ImpersonationBanner`, () => {
    it('shows the banner during an impersonation and stops it', async () => {
      const client = fakeClient();
      const onStopped = vi.fn();
      lib.mount('ImpersonationBanner', { client, onStopped });
      const banner = await screen.findByRole('region', { name: 'Impersonation' });
      expect(banner.textContent).toContain('You are acting as another user.');
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
      await waitFor(() => expect(onStopped).toHaveBeenCalledWith(true));
      expect(client.stopImpersonation).toHaveBeenCalledOnce();
      expect(screen.getByText('The impersonation has ended.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    });

    it('renders nothing for a normal session or without a session, and shows a stop error', async () => {
      lib.mount('ImpersonationBanner', { client: fakeClient(), session: { sessionId: 's', userId: 'u', kind: 'user', banner: false, impersonatorId: null, expiresAt: '' } });
      expect(screen.queryByRole('region')).toBeNull();
      lib.cleanup();

      const signedOut = fakeClient({ currentSession: vi.fn().mockRejectedValue(refusal(401, 'auth.unauthenticated')) });
      lib.mount('ImpersonationBanner', { client: signedOut });
      await waitFor(() => expect(signedOut.currentSession).toHaveBeenCalled());
      expect(screen.queryByRole('region')).toBeNull();
      lib.cleanup();

      const failing = fakeClient({ stopImpersonation: vi.fn().mockRejectedValue(refusal(409, 'auth.impersonate.none')) });
      lib.mount('ImpersonationBanner', { client: failing, onStopped: vi.fn() });
      fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
      await screen.findByText('Something went wrong. Try again.');
      expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    });
  });
}
