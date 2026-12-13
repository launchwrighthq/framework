/** @jsxImportSource react */
// The Notifications card in jsdom: the channel rows with "See who" links to the filtered users
// page, the Telegram bot states, the push prompt line, and the rows of the modules that are on.
import { clearPollCache } from '@launchwrighthq/console/react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { REACH } from '../../../support/answers.mts';
import { mountAudience } from '../../../support/console-app.tsx';

beforeAll(async () => {
  await import('../../../../src/console/services/world-map.tsx');
});

afterEach(() => {
  cleanup();
  clearPollCache();
});

/** The card: the toaster of the console is a region named Notifications too. */
async function reachCard(): Promise<HTMLElement> {
  return waitFor(() => {
    const card = screen.getAllByRole('region', { name: 'Notifications' }).find((r) => r.classList.contains('lw-card'));
    if (card === undefined) throw new Error('The Notifications card is not drawn yet.');
    return card;
  });
}

describe('ReachCard', () => {
  it('links each row to the users page with its filter', async () => {
    mountAudience({ modules: ['notify', 'telegram'], permissions: ['users.read'] });
    const card = await reachCard();
    await within(card).findByRole('list', { name: 'Users each channel reaches' });
    const links = within(card).getAllByRole('link', { name: /^See who/ });
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/users?reach=telegram',
      '/users?reach=webpush',
      '/users?reach=email',
      '/users?reach=all-off',
      '/users?telegram=started',
      '/users?telegram=allowed',
      '/users?telegram=none',
    ]);
  });

  it('shows each share of the users that the Telegram states split', async () => {
    mountAudience({ modules: ['notify', 'telegram'] });
    const card = await reachCard();
    const list = await within(card).findByRole('list', { name: 'Users each channel reaches' });
    // The three states of the fixture sum to 80 users.
    expect(list.children[0]?.textContent).toBe('Telegram48 · 60.0%');
    expect(within(card).getByText('Push prompt: 4,173 asked, 2,350 granted, 1,823 denied')).toBeTruthy();
  });

  it('draws no See who link for an operator without users.read', async () => {
    mountAudience({ modules: ['notify', 'telegram'] });
    const card = await reachCard();
    await within(card).findByRole('list', { name: 'Users each channel reaches' });
    expect(within(card).queryAllByRole('link')).toEqual([]);
  });

  it('leaves out the rows that the answer leaves out', async () => {
    mountAudience({ modules: ['notify'], answers: { '/audience/reach': { ...REACH, channels: { webpush: 2, email: 24, 'all-off': 1 }, telegram: null } } });
    const card = await reachCard();
    const list = await within(card).findByRole('list', { name: 'Users each channel reaches' });
    expect([...list.children].map((li) => li.getAttribute('data-key'))).toEqual(['webpush', 'email', 'all-off']);
    expect(within(card).queryByRole('region', { name: 'Telegram bot' })).toBeNull();
  });
});
