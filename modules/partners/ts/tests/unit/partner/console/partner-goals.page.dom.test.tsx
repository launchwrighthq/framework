/** @jsxImportSource react */
// The Goals page of the partner console in jsdom: the goals with their conditions, the goal sheet
// over the condition registry, and the rename of a locked goal.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Answers, cells, mountPartner } from '../../../support/console.tsx';
import { ALL_LEAVES, CONDITIONS, GOALS } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const ANSWERS: Answers = {
  'GET /goals': GOALS,
  'GET /goals/conditions': CONDITIONS,
  'POST /goals': { ...GOALS.rows[1], number: 3, name: 'Content played: count 5' },
  'PATCH /goals/1': { ...GOALS.rows[0], name: 'Three episodes' },
};

describe('Goals page', () => {
  it('lists the goals with the condition label, the lock and the users who met each', async () => {
    mountPartner('/goals', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Goals' });
    const row = (await within(grid).findByText(/3 episodes/)).closest('tr');
    expect(cells(row).slice(0, 4)).toEqual(['1', '3 episodes Locked ', 'Content played: count 3, percent 80', '912']);
    expect(screen.getByText('2 live')).toBeTruthy();
  });

  it('adds a goal with the condition and the values of the sheet', async () => {
    const calls = mountPartner('/goals', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'New goal' }));
    const sheet = await screen.findByRole('dialog', { name: 'New goal' });
    fireEvent.change(within(sheet).getByLabelText('count'), { target: { value: '5' } });
    expect((within(sheet).getByLabelText('Name') as HTMLInputElement).value).toBe('Content played: count 5');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path === '/goals')?.body).toEqual({ name: 'Content played: count 5', condition: { kind: 'content_consumed', params: { count: 5 } } }),
    );
  });

  it('renames a locked goal without its condition', async () => {
    const calls = mountPartner('/goals', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Goals' });
    fireEvent.click(within(grid).getAllByRole('button', { name: 'Row actions' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const sheet = await screen.findByRole('dialog', { name: 'Goal 1' });
    expect(within(sheet).queryByRole('radio')).toBeNull();
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Three episodes' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.path === '/goals/1')?.body).toEqual({ name: 'Three episodes' }));
  });
});
