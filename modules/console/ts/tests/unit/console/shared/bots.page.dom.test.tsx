// The bots page: the bot list, and the details dialog with its first load and its checklist.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Bots from '../../../../src/console/shared/bots.page.tsx';
import { type ConsoleClient, createMemoryHistory, type Query } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const BOT = { id: 7, name: 'Support', username: 'support_bot', kind: 'support', transport: 'webhook', source: 'db', state: 'active' };
const DETAIL = {
  ...BOT,
  checklist: [{ key: 'menu', label: 'Menu button', path: '/setmenubutton', want: true, actual: true, status: 'done' }],
  unknownChecklistKeys: [],
  webhook: { url: 'https://example.com/hook', expectedUrl: 'https://example.com/hook', ok: true, pendingUpdateCount: 0, lastErrorMessage: null },
  remoteError: null,
};

/** Mounts the page. With `hold`, the read of the bot details never answers. */
function mount(hold = false) {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/bots' ? { body: { rows: [BOT], total: 1 } } : undefined),
    (c) => (c.method === 'GET' && c.path === `/bots/${BOT.id}` ? { body: DETAIL } : undefined),
    preferenceRoutes,
  ]);
  const client: ConsoleClient = {
    ...api.client,
    get: <T,>(path: string, query?: Query, signal?: AbortSignal): Promise<T> => (hold && path === `/bots/${BOT.id}` ? new Promise<T>(() => undefined) : api.client.get<T>(path, query, signal)),
  };
  render(
    <WithConsole me={meOf(['telegram.bots.read'])} client={client} history={createMemoryHistory('/bots')}>
      <Bots />
    </WithConsole>,
  );
}

/** Opens the details dialog of the bot from the menu of its row. */
async function openDetails(): Promise<HTMLElement> {
  const row = (await screen.findByText(BOT.name)).closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
  fireEvent.click(within(row).getByRole('menuitem', { name: 'Details' }));
  return screen.findByRole('dialog', { name: `Bot ${BOT.name}` });
}

describe('Bots page', () => {
  it('draws the kit block in the details dialog while the bot reads', async () => {
    mount(true);
    const dialog = await openDetails();
    expect(dialog.querySelector('.lw-block-skeleton[aria-busy="true"]')).not.toBeNull();
  });

  it('shows the webhook and the checklist of the bot in the details dialog', async () => {
    mount();
    const dialog = await openDetails();
    expect(await within(dialog).findByText(/Menu button: on/)).toBeTruthy();
    expect(within(dialog).getByText(/https:\/\/example\.com\/hook/)).toBeTruthy();
  });
});
