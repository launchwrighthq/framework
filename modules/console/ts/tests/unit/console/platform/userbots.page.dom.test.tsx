// The Userbots page on a fake console API: the figures, the table with its states, the row menu, the
// limits, the removal, and the sign-in dialog with its refusals.
import { Toaster } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Userbots from '../../../../src/console/platform/userbots.page.tsx';
import { type ConsoleClient, createMemoryHistory, type Query, useConsole } from '../../../../src/react/index.mts';
import { type FakeCall, fakeApi, meOf, preferenceRoutes, type Route, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const quota = (used: number, limit: number) => ({ used, limit, left: limit - used });

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a-1',
    label: 'reader-01',
    username: 'acme_reader_one',
    phoneHint: '+44 ··· 17',
    state: 'active',
    restUntil: null,
    appConfigured: true,
    lookups: quota(41, 150),
    calls: quota(96, 400),
    limits: { lookupsPerDay: null, callsPerDay: null, gapSeconds: 30 },
    lastOkAt: new Date().toISOString(),
    lastError: null,
    ...overrides,
  };
}

const RESTING = account({ id: 'a-2', label: 'reader-02', username: null, state: 'resting', restUntil: new Date(Date.now() + 60_000).toISOString(), lastError: 'FLOOD_WAIT' });
const SIGNED_OUT = account({ id: 'a-3', label: 'reader-03', state: 'signed_out', lastError: 'SESSION_REVOKED' });
const DISABLED = account({ id: 'a-4', label: 'reader-04', state: 'disabled', lastError: 'no_answer' });

function listOf(rows: ReturnType<typeof account>[], missingEnv: string[] = []) {
  return {
    rows,
    total: rows.length,
    figures: { total: rows.length, ready: 1, lookups: { left: 109, limit: 150 }, calls: { left: 1304, limit: 1400 }, attention: rows.filter((r) => r.state === 'signed_out').length },
    missingEnv,
    defaults: { lookupsPerDay: 150, callsPerDay: 400, gapSeconds: 20 },
  };
}

const refusal = (status: number, code: string, facts: Record<string, unknown> = {}) => ({ status, body: { error: { code, message: `message of ${code}`, ...facts } } });
const on =
  (method: string, path: string, answer: (call: FakeCall) => ReturnType<Route>): Route =>
  (call) =>
    call.method === method && call.path === path ? answer(call) : undefined;

/** The toasts that the shell shows. */
function Toasts() {
  return <Toaster store={useConsole().toasts} />;
}

const BOTH = ['userbots.read', 'userbots.write'];

function mount({ rows = [account()], missingEnv = [] as string[], routes = [] as Route[], leaves = BOTH, hold = false } = {}) {
  const api = fakeApi([...routes, on('GET', '/userbots', () => ({ body: listOf(rows, missingEnv) })), preferenceRoutes]);
  const client: ConsoleClient = {
    ...api.client,
    get: <T,>(path: string, query?: Query, signal?: AbortSignal): Promise<T> => (hold && path === '/userbots' ? new Promise<T>(() => undefined) : api.client.get<T>(path, query, signal)),
  };
  render(
    <WithConsole me={meOf(leaves)} client={client} history={createMemoryHistory('/userbots')}>
      <Userbots />
      <Toasts />
    </WithConsole>,
  );
  return api.calls;
}

const rowOf = async (label: string): Promise<HTMLElement> => (await screen.findByText(label)).closest('tr') as HTMLElement;

async function openMenu(label: string): Promise<HTMLElement> {
  const row = await rowOf(label);
  fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
  return row;
}

async function choose(label: string, action: string): Promise<void> {
  const row = await openMenu(label);
  fireEvent.click(within(row).getByRole('menuitem', { name: action }));
}

const writes = (calls: FakeCall[]) => calls.filter((c) => c.method !== 'GET').map(({ method, path, body }) => ({ method, path, body }));

describe('Userbots page', () => {
  it('shows the day of the pool and one row per account with its state in words', async () => {
    mount({ rows: [account(), RESTING, SIGNED_OUT, DISABLED] });
    expect((await rowOf('reader-01')).textContent).toContain('@acme_reader_one+44 ··· 17Active41 / 15096 / 400');
    expect((await rowOf('reader-02')).textContent).toMatch(/No username.*Resting.*Wait until/);
    expect((await rowOf('reader-03')).textContent).toMatch(/Signed out.*SESSION_REVOKED/);
    expect((await rowOf('reader-04')).textContent).toMatch(/Disabled.*No answer of Telegram/);
    const figures = within(screen.getByRole('group', { name: 'Accounts today' }));
    expect(figures.getByRole('region', { name: 'Ready now' }).textContent).toBe('Ready now1 of 4Active, with lookups left');
    expect(figures.getByRole('region', { name: 'Lookups left today' }).textContent).toBe('Lookups left today109Of 150 on the ready accounts');
    expect(figures.getByRole('region', { name: 'Other calls left today' }).textContent).toBe('Other calls left today1,304Of 1,400 on the ready accounts');
    expect(figures.getByRole('region', { name: 'Need attention' }).textContent).toBe('Need attention1Signed out');
  });

  it('keeps the labels over skeletons while the accounts load', () => {
    mount({ hold: true });
    expect(screen.getByRole('table', { name: 'Userbots' }).getAttribute('data-state')).toBe('loading');
    expect(screen.getByRole('region', { name: 'Ready now' }).getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: 'Add account' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers the first sign-in on an empty list', async () => {
    mount({ rows: [] });
    fireEvent.click(await screen.findByRole('button', { name: 'Add your first account' }));
    expect(screen.getByRole('dialog', { name: 'Add account' })).toBeTruthy();
  });

  it('shows the error of a failed read with a retry that reads again', async () => {
    let failed = false;
    const once: Route = on('GET', '/userbots', () => {
      if (failed) return undefined;
      failed = true;
      return refusal(500, 'http.internal');
    });
    mount({ routes: [once] });
    expect((await screen.findByRole('alert')).textContent).toContain('message of http.internal');
    expect(screen.queryByRole('group', { name: 'Accounts today' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await rowOf('reader-01')).toBeTruthy();
  });

  it('names the env keys and stops the sign-in when no Telegram app is set up', async () => {
    mount({ missingEnv: ['TELEGRAM_APP0_ID', 'TELEGRAM_APP0_HASH'] });
    expect((await screen.findByRole('alert')).textContent).toContain('TELEGRAM_APP0_ID, TELEGRAM_APP0_HASH');
    expect((screen.getByRole('button', { name: 'Add account' }) as HTMLButtonElement).disabled).toBe(true);
    const row = await openMenu('reader-01');
    expect(within(row).getByRole('menuitem', { name: 'Sign in again' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('shows no write control to an operator who can only read', async () => {
    mount({ leaves: ['userbots.read'] });
    const row = await rowOf('reader-01');
    expect(within(row).queryByRole('button', { name: 'Row actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add account' })).toBeNull();
  });

  it('gives each state its own menu', async () => {
    mount({ rows: [account(), SIGNED_OUT, DISABLED] });
    const items = async (label: string): Promise<(string | null)[]> => within(await openMenu(label)).getAllByRole('menuitem').map((i) => i.textContent);
    expect(await items('reader-01')).toEqual(['Test now', 'Limits', 'Sign in again', 'Disable', 'Sign out and remove']);
    expect(await items('reader-03')).toEqual(['Limits', 'Sign in again', 'Sign out and remove']);
    expect(await items('reader-04')).toEqual(['Test now', 'Limits', 'Sign in again', 'Enable', 'Sign out and remove']);
  });

  it('pages and searches a list of 25 accounts or more', async () => {
    mount({ rows: Array.from({ length: 26 }, (_, i) => account({ id: `a-${i}`, label: `reader-${i + 10}` })) });
    fireEvent.change(await screen.findByPlaceholderText('Search accounts'), { target: { value: 'reader-35' } });
    await waitFor(() => expect(screen.queryByText('reader-10')).toBeNull());
    expect(await rowOf('reader-35')).toBeTruthy();
  });
});

describe('Userbots row actions', () => {
  it('tests an account and says who answered', async () => {
    const calls = mount({ routes: [on('POST', '/userbots/a-1/test', () => ({ body: { me: { id: '1', username: 'acme_reader_one', firstName: null }, account: account() } }))] });
    await choose('reader-01', 'Test now');
    expect(await screen.findByText('reader-01 answers as @acme_reader_one.')).toBeTruthy();
    expect(writes(calls)).toHaveLength(1);
  });

  it('gives the wait of Telegram in words when a test meets a flood wait', async () => {
    mount({ routes: [on('POST', '/userbots/a-1/test', () => refusal(409, 'userbots.telegram.flood_wait', { seconds: 7200 }))] });
    await choose('reader-01', 'Test now');
    expect(await screen.findByText(/Telegram asks for a wait of 2 hours\./)).toBeTruthy();
  });

  it('disables an active account and enables a disabled one', async () => {
    const answer = () => ({ body: account() });
    const calls = mount({ rows: [account(), DISABLED], routes: [on('POST', '/userbots/a-1/disable', answer), on('POST', '/userbots/a-4/enable', answer)] });
    await choose('reader-01', 'Disable');
    await waitFor(() => expect(writes(calls).map((c) => c.path)).toEqual(['/userbots/a-1/disable']));
    await screen.findByText('Saved.');
    await choose('reader-04', 'Enable');
    await waitFor(() => expect(writes(calls).map((c) => c.path)).toEqual(['/userbots/a-1/disable', '/userbots/a-4/enable']));
  });

  it('saves the limits and sends null for an empty field', async () => {
    const calls = mount({ routes: [on('PATCH', '/userbots/a-1', () => ({ body: account() }))] });
    await choose('reader-01', 'Limits');
    const dialog = within(screen.getByRole('dialog', { name: 'Limits of reader-01' }));
    expect(dialog.getByText('Default: 150')).toBeTruthy();
    fireEvent.change(dialog.getByLabelText('Lookups per day'), { target: { value: '80' } });
    fireEvent.change(dialog.getByLabelText('Seconds between two calls'), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(calls)).toEqual([{ method: 'PATCH', path: '/userbots/a-1', body: { lookupsPerDay: 80, callsPerDay: null, gapSeconds: null } }]);
  });

  it('refuses a gap over the limit before it sends', async () => {
    const calls = mount();
    await choose('reader-01', 'Limits');
    const dialog = within(screen.getByRole('dialog', { name: 'Limits of reader-01' }));
    fireEvent.change(dialog.getByLabelText('Seconds between two calls'), { target: { value: '601' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Give a whole number from 0 to 600, or leave it empty.')).toBeTruthy();
    expect(writes(calls)).toEqual([]);
  });

  it('removes an account after one confirmation when Telegram confirms the sign-out', async () => {
    const calls = mount({ routes: [on('DELETE', '/userbots/a-1', () => ({ body: { removed: true, signedOut: true } }))] });
    await choose('reader-01', 'Sign out and remove');
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out and remove' }));
    expect(await screen.findByText('reader-01 is signed out and removed.')).toBeTruthy();
    expect(writes(calls)).toHaveLength(1);
  });

  it('asks again, and says that the session stays alive, when Telegram does not confirm the sign-out', async () => {
    const forced: (string | null)[] = [];
    const drop: Route = on('DELETE', '/userbots/a-1', (c) => {
      forced.push(c.search.get('force'));
      return c.search.get('force') === 'true' ? { body: { removed: true, signedOut: false } } : refusal(502, 'userbots.sign_out.unconfirmed');
    });
    mount({ routes: [drop] });
    await choose('reader-01', 'Sign out and remove');
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out and remove' }));
    const second = within(await screen.findByRole('alertdialog', { name: 'Telegram did not confirm the sign-out' }));
    expect(second.getByText(/session then stays alive in Telegram/)).toBeTruthy();
    expect(forced).toEqual([null]);
    fireEvent.click(second.getByRole('button', { name: 'Delete from the list' }));
    expect(await screen.findByText('reader-01 is removed. Its session is still alive in Telegram.')).toBeTruthy();
    expect(forced).toEqual([null, 'true']);
  });
});

const CODE_STEP = { next: 'code', loginId: 'l-1', phoneHint: '+44 ··· 90', expiresAt: '2030-01-01T00:00:00.000Z' };
const PASSWORD_STEP = { next: 'password', loginId: 'l-1', passwordHint: 'city', expiresAt: '2030-01-01T00:00:00.000Z' };
const DONE = { next: 'done', loginId: 'l-1', account: account({ id: 'a-6', label: 'reader-06' }) };
const starts = on('POST', '/userbots/sign-in', () => ({ body: CODE_STEP }));

const dialogOf = (name = 'Add account') => within(screen.getByRole('dialog', { name }));
const type = (label: string, value: string): void => void fireEvent.change(dialogOf().getByLabelText(label), { target: { value } });
const press = (name: string): void => void fireEvent.click(dialogOf().getByRole('button', { name }));

async function openAdd(): Promise<void> {
  await rowOf('reader-01');
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
}

/** Fills the first step and sends it. */
async function sendPhone(): Promise<void> {
  await openAdd();
  type('Label', 'reader-06');
  type('Phone number', '+44 7700 900 190');
  press('Send code');
}

describe('Userbots sign-in dialog', () => {
  it('signs an account in with phone, code and password, and gives each step the focus', async () => {
    const calls = mount({ routes: [starts, on('POST', '/userbots/sign-in/l-1/code', () => ({ body: PASSWORD_STEP })), on('POST', '/userbots/sign-in/l-1/password', () => ({ body: DONE }))] });
    await sendPhone();
    expect(await dialogOf().findByText('Step 2 of 3')).toBeTruthy();
    expect(dialogOf().getByText(/Telegram sent a code to \+44 ··· 90\./)).toBeTruthy();
    expect(document.activeElement).toBe(dialogOf().getByLabelText('Code'));
    type('Code', '48213');
    press('Sign in');
    expect(await dialogOf().findByText('Step 3 of 3')).toBeTruthy();
    expect(dialogOf().getByText('Hint from Telegram: city')).toBeTruthy();
    const password = dialogOf().getByLabelText('Password') as HTMLInputElement;
    expect(password.type).toBe('password');
    expect(document.activeElement).toBe(password);
    type('Password', ' two words ');
    press('Sign in');
    expect(await screen.findByText('reader-06 is signed in.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(calls)).toEqual([
      { method: 'POST', path: '/userbots/sign-in', body: { label: 'reader-06', phone: '+44 7700 900 190' } },
      { method: 'POST', path: '/userbots/sign-in/l-1/code', body: { code: '48213' } },
      { method: 'POST', path: '/userbots/sign-in/l-1/password', body: { password: ' two words ' } },
    ]);
  });

  it('asks for the label and the phone before it sends', async () => {
    const calls = mount();
    await openAdd();
    press('Send code');
    expect(await dialogOf().findByText('Give the account a label.')).toBeTruthy();
    expect(dialogOf().getByText('Give the phone number of the account.')).toBeTruthy();
    expect(writes(calls)).toEqual([]);
  });

  it('keeps the code step open with the reason under the field after a wrong code', async () => {
    mount({ routes: [starts, on('POST', '/userbots/sign-in/l-1/code', () => refusal(400, 'userbots.sign_in.code_invalid'))] });
    await sendPhone();
    await dialogOf().findByLabelText('Code');
    type('Code', '48210');
    press('Sign in');
    expect(await dialogOf().findByText('This code is wrong. Check the newest message.')).toBeTruthy();
    expect(dialogOf().getByLabelText('Code').getAttribute('aria-invalid')).toBe('true');
    expect(dialogOf().queryByText('This sign-in stays open for 10 minutes.')).toBeNull();
    expect(dialogOf().getByText('Step 2 of 3')).toBeTruthy();
  });

  it('gives the wait of a flood wait under the phone number', async () => {
    mount({ routes: [on('POST', '/userbots/sign-in', () => refusal(409, 'userbots.sign_in.flood_wait', { seconds: 700 }))] });
    await sendPhone();
    expect(await dialogOf().findByText('Telegram asks for a wait of 12 minutes.')).toBeTruthy();
    expect(dialogOf().getByLabelText('Phone number').getAttribute('aria-invalid')).toBe('true');
  });

  it('shows a taken label under the label', async () => {
    mount({ routes: [on('POST', '/userbots/sign-in', () => refusal(409, 'userbots.label.taken'))] });
    await sendPhone();
    expect(await dialogOf().findByText('Another account has this label.')).toBeTruthy();
    expect(dialogOf().getByLabelText('Label').getAttribute('aria-invalid')).toBe('true');
  });

  it('offers a new start with the same phone number after the sign-in expired', async () => {
    mount({ routes: [starts, on('POST', '/userbots/sign-in/l-1/code', () => refusal(410, 'userbots.sign_in.expired'))] });
    await sendPhone();
    await dialogOf().findByLabelText('Code');
    type('Code', '48213');
    press('Sign in');
    expect(await dialogOf().findByText('Sign-in expired')).toBeTruthy();
    expect(dialogOf().getByText('This sign-in expired after 10 minutes. Start again to get a new code.')).toBeTruthy();
    press('Start again');
    expect(((await dialogOf().findByLabelText('Phone number')) as HTMLInputElement).value).toBe('+44 7700 900 190');
    press('Send code');
    expect(((await dialogOf().findByLabelText('Code')) as HTMLInputElement).value).toBe('');
  });

  it('signs a known account in again with its stored phone number', async () => {
    const calls = mount({ rows: [SIGNED_OUT], routes: [starts] });
    await choose('reader-03', 'Sign in again');
    const dialog = dialogOf('Sign in reader-03 again');
    expect(dialog.getByText('Telegram sends a code to +44 ··· 17.')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Send code' }));
    expect(await dialog.findByLabelText('Code')).toBeTruthy();
    expect(writes(calls)).toEqual([{ method: 'POST', path: '/userbots/sign-in', body: { accountId: 'a-3' } }]);
  });

  it('shows a refusal of a step with no field under the text', async () => {
    mount({ rows: [SIGNED_OUT], routes: [on('POST', '/userbots/sign-in', () => refusal(429, 'api.rate.limited'))] });
    await choose('reader-03', 'Sign in again');
    fireEvent.click(dialogOf('Sign in reader-03 again').getByRole('button', { name: 'Send code' }));
    expect((await dialogOf('Sign in reader-03 again').findByRole('alert')).textContent).toBe('You can start 5 sign-ins in 10 minutes. Wait, then try again.');
  });
});
