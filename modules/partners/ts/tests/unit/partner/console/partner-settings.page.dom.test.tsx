/** @jsxImportSource react */
// The General tab of the partner console in jsdom: the language, the time format and the time zone
// are one saved preference of the signed-in person.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GENERAL_KEY } from '../../../../src/partner/console/pages.mts';
import { mountPartner } from '../../../support/console.tsx';

afterEach(() => cleanup());

describe('General tab', () => {
  it('saves the time format and the time zone as one preference', async () => {
    const calls = mountPartner('/settings', ['members.read'], { [`PUT /preferences/${GENERAL_KEY}`]: { key: GENERAL_KEY, value: null } });
    fireEvent.click(within(await screen.findByRole('group', { name: 'Time format' })).getByRole('button', { name: '12 hours, 2:05 PM' }));
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'Europe/Lisbon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([{ value: { language: 'en', timeFormat: '12h', timeZone: 'Europe/Lisbon' } }]),
    );
  });

  it('keeps save off for a time zone that is not an IANA name', async () => {
    mountPartner('/settings', ['members.read'], {});
    fireEvent.change(await screen.findByLabelText('Time zone'), { target: { value: 'Lisbon time' } });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
