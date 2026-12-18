// The modals tab of a user: the last modals that the user saw.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { UserModals } from '../../../../src/console/services/user-modals.page.tsx';
import { fakeConsole, WithConsole } from '../../../support/console.tsx';

afterEach(() => cleanup());

const USER = '0190f0f0-0000-7000-8000-0000000000aa';
const SHOW = { showId: 's1', at: '2026-03-01T10:00:00.000Z', modal: 'offer', abtest: 'copy', variant: 'b', outcome: 'secondary', surface: 'telegram', closedAt: '2026-03-01T10:00:05.000Z' };

describe('UserModals', () => {
  it('lists each modal with its group, answer and surface', async () => {
    const api = fakeConsole({ [`/users/${USER}/modals`]: { rows: [SHOW] } });
    render(
      <WithConsole client={api.client}>
        <UserModals userId={USER} />
      </WithConsole>,
    );
    const table = await screen.findByRole('table', { name: 'Modals of the user' });
    const row = (await within(table).findByText('offer')).closest('tr') as HTMLElement;
    expect([...row.querySelectorAll('td')].slice(1).map((c) => c.textContent)).toEqual(['offer', 'b', 'secondary', 'telegram']);
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe(SHOW.at);
    expect(row.querySelector('.lw-console-pill')?.getAttribute('data-tone')).toBe('info');
  });

  it('says so when the user saw no modal', async () => {
    const api = fakeConsole({ [`/users/${USER}/modals`]: { rows: [] } });
    render(
      <WithConsole client={api.client}>
        <UserModals userId={USER} />
      </WithConsole>,
    );
    expect(await screen.findByText('This user saw no modal.')).toBeTruthy();
  });
});
