// The DOM specs of the account screens. The Solid and the React test
// files run them through `screenSpecs`, each with its own mount.
import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { describe, expect, it, vi } from 'vitest';
import { formatWhen } from '../../src/ui/index.mts';
import { ACTIVITY, DEVICES, fakeClient, refusal, SESSIONS, USER_ZONE } from './fake-client.mts';
import type { Lib } from './screen-specs.mts';

export function accountSpecs(lib: Lib): void {
  describe(`${lib.name} Devices`, () => {
    it('draws two kit blocks at the row height while the devices load', async () => {
      lib.mount('Devices', { client: fakeClient({ devices: vi.fn(() => new Promise<never>(() => undefined)) }) });
      await waitFor(() => expect(document.querySelectorAll('.lw-block-skeleton[aria-busy="true"]')).toHaveLength(2));
      const blocks = Array.from(document.querySelectorAll<HTMLElement>('.lw-block-skeleton__block'));
      expect(blocks.map((b) => b.style.height)).toEqual(['3.5rem', '3.5rem']);
      expect(screen.getByRole('status').textContent).toBe('Loading');
    });

    it('groups the sessions under each device with times in the user zone', async () => {
      lib.mount('Devices', { client: fakeClient() });
      const list = await screen.findByRole('list', { name: 'Devices' });
      const items = Array.from(list.querySelectorAll(':scope > li'));
      expect(items.map((li) => li.querySelector('.lw-auth__session-name')?.textContent)).toEqual(['Firefox on Linux', 'Work phone']);
      expect(items[0]?.textContent).toContain('This device');
      expect(items[0]?.textContent).toContain('203.0.113.5, Berlin, DE');
      expect(items[0]?.textContent).toContain('(Europe/Berlin)');
      expect(items[0]?.textContent).toContain('1 session');
      expect(screen.getByText('Times show in Europe/Berlin.')).toBeTruthy();
    });

    it('lists the sessions of a device with the time zone of the device and of each session', async () => {
      lib.mount('Devices', { client: fakeClient() });
      const phone = await screen.findByRole('list', { name: 'Sessions of Work phone' });
      expect(phone.textContent).toContain('198.51.100.7');
      expect(phone.textContent).toContain('Time zone: Europe/Vienna');
      expect(phone.textContent).toContain(formatWhen(SESSIONS[1]?.lastSeenAt ?? '', DEVICES.timezone));
      const items = Array.from(screen.getByRole('list', { name: 'Devices' }).querySelectorAll(':scope > li'));
      expect(items[1]?.textContent).toContain('Time zone: America/New_York');
    });

    it('ends one session of another device and keeps the device', async () => {
      const client = fakeClient();
      lib.mount('Devices', { client });
      fireEvent.click(await screen.findByRole('button', { name: /^Sign out the session of Work phone/ }));
      await screen.findByText('The session is signed out.');
      expect(client.revokeSession).toHaveBeenCalledWith('s-phone');
      expect(screen.queryByRole('list', { name: 'Sessions of Work phone' })).toBeNull();
      expect(screen.getByText('Work phone')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Sign out the session of Firefox on Linux/ })).toBeNull();
    });

    it('forgets another device after a confirmation', async () => {
      const client = fakeClient();
      lib.mount('Devices', { client });
      fireEvent.click(await screen.findByRole('button', { name: 'Forget Work phone' }));
      const dialog = await screen.findByRole('dialog', { name: 'Forget this device?' });
      fireEvent.click(dialog.querySelector('button') as HTMLElement);
      await screen.findByText('The device is forgotten.');
      expect(client.forgetDevice).toHaveBeenCalledWith('d-phone');
      expect(screen.queryByText('Work phone')).toBeNull();
    });

    it('renames a device to the typed label', async () => {
      const client = fakeClient();
      lib.mount('Devices', { client });
      await screen.findByRole('list', { name: 'Devices' });
      fireEvent.click(screen.getAllByRole('button', { name: 'Rename' })[0] as HTMLElement);
      const field = await screen.findByLabelText('Name of Firefox on Linux');
      fireEvent.input(field, { target: { value: 'Home laptop' } });
      fireEvent.change(field, { target: { value: 'Home laptop' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Home laptop');
      expect(client.renameDevice).toHaveBeenCalledWith('d-laptop', 'Home laptop');
    });

    it('signs out everywhere after a confirmation', async () => {
      const client = fakeClient();
      const onSignedOut = vi.fn();
      lib.mount('Devices', { client, onSignedOut });
      fireEvent.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
      const dialog = await screen.findByRole('dialog', { name: 'Sign out on every device?' });
      fireEvent.click(dialog.querySelector('button') as HTMLElement);
      await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
      expect(client.endAllSessions).toHaveBeenCalledOnce();
    });
  });

  describe(`${lib.name} ConnectedAccounts`, () => {
    it('removes a method after the step-up code', async () => {
      const client = fakeClient({ unlink: vi.fn().mockRejectedValueOnce(refusal(403, 'auth.step-up.required')).mockResolvedValue(undefined) });
      lib.mount('ConnectedAccounts', { client });
      fireEvent.click(await screen.findByRole('button', { name: 'Remove google' }));
      const field = await screen.findByLabelText('Authenticator code');
      fireEvent.input(field, { target: { value: '123456' } });
      fireEvent.change(field, { target: { value: '123456' } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByText('The sign-in method is removed.');
      expect(client.unlink).toHaveBeenLastCalledWith('google', '123456');
      expect(screen.getByText('This is your only way to sign in. Add another one first.')).toBeTruthy();
    });

    it('starts a link of a provider that the account does not hold', async () => {
      const client = fakeClient();
      const onStarted = vi.fn();
      lib.mount('ConnectedAccounts', { client, connect: ['google', 'telegram'], onStarted });
      expect(await screen.findByRole('list', { name: 'Connected accounts' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Connect google' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Connect telegram' }));
      await waitFor(() => expect(onStarted).toHaveBeenCalledWith('telegram', { redirect: '/auth/oidc/google/start?link=1' }));
    });
  });

  describe(`${lib.name} LinkConfirm`, () => {
    it('shows the masked target and confirms', async () => {
      const client = fakeClient();
      const onDone = vi.fn();
      lib.mount('LinkConfirm', { client, token: 'tok', onDone });
      await screen.findByText('This app joins the account Ada.');
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(onDone).toHaveBeenCalledWith({ action: 'switched', userId: 'u1' }));
      expect(client.confirmLink).toHaveBeenCalledWith('tok');
    });

    it('shows the invalid text for an unknown token', async () => {
      lib.mount('LinkConfirm', { client: fakeClient({ peekLink: vi.fn().mockRejectedValue(refusal(404, 'auth.link-token.invalid')) }), token: 'bad' });
      expect((await screen.findByText('This link is not valid. Start again.')).getAttribute('role')).toBe('alert');
      expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    });
  });

  describe(`${lib.name} AccountSwitcher`, () => {
    it('switches to another signed-in account', async () => {
      const client = fakeClient();
      const onSwitched = vi.fn();
      lib.mount('AccountSwitcher', { client, onSwitched });
      fireEvent.click(await screen.findByRole('button', { name: 'Switch to Ada at work' }));
      await waitFor(() => expect(onSwitched).toHaveBeenCalledWith('u2'));
      expect(screen.getByText('Signed in')).toBeTruthy();
    });
  });

  describe(`${lib.name} SecurityActivity`, () => {
    it('lists the events with the kind, the time in the zone and the place', async () => {
      lib.mount('SecurityActivity', { client: fakeClient(), timezone: 'Europe/Berlin' });
      const list = await screen.findByRole('list', { name: 'Security activity' });
      const items = Array.from(list.querySelectorAll('li'));
      expect(items).toHaveLength(ACTIVITY.length);
      expect(items[0]?.textContent).toContain('New device');
      expect(items[0]?.textContent).toContain('198.51.100.7, Hamburg, DE');
      expect(items[0]?.textContent).toContain('(Europe/Berlin)');
      expect(items[1]?.textContent).toContain('Signed in');
    });

    it('shows the times in the zone of the activity answer when no timezone prop is set', async () => {
      lib.mount('SecurityActivity', { client: fakeClient() });
      const list = await screen.findByRole('list', { name: 'Security activity' });
      expect(list.querySelector('li')?.textContent).toContain(formatWhen(ACTIVITY[0]?.at ?? '', USER_ZONE));
    });
  });

  describe(`${lib.name} PasswordReset`, () => {
    it('asks for a link and shows the neutral sent text', async () => {
      const client = fakeClient();
      lib.mount('PasswordReset', { client });
      const field = screen.getByLabelText('Email address');
      fireEvent.input(field, { target: { value: 'ada@example.com' } });
      fireEvent.change(field, { target: { value: 'ada@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
      await screen.findByText('If an account has this address, we sent it a link.');
      expect(client.requestPasswordReset).toHaveBeenCalledWith('ada@example.com');
    });

    it('sets a new password and shows the invalid text for a spent link', async () => {
      const client = fakeClient({ confirmPasswordReset: vi.fn().mockRejectedValueOnce(refusal(410, 'auth.reset.invalid')).mockResolvedValue(undefined) });
      lib.mount('PasswordResetConfirm', { client, token: 'tok' });
      const field = screen.getByLabelText('New password');
      fireEvent.input(field, { target: { value: 'new-password-1' } });
      fireEvent.change(field, { target: { value: 'new-password-1' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
      await screen.findByText('This link is not valid. Ask for a new one.');
      fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
      await screen.findByText('Your password is set. Sign in with it.');
      expect(client.confirmPasswordReset).toHaveBeenLastCalledWith('tok', 'new-password-1');
    });
  });

  describe(`${lib.name} InviteAccept`, () => {
    it('shows the masked email and accepts', async () => {
      const client = fakeClient();
      const onAccepted = vi.fn();
      lib.mount('InviteAccept', { client, token: 'tok', onAccepted });
      await screen.findByText('You are invited as b***@example.com.');
      fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
      await waitFor(() => expect(onAccepted).toHaveBeenCalledWith('r1'));
    });
  });
}
