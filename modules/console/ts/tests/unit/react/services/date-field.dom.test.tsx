// The date field picks in a calendar popover. The values are UTC days, so the test needs no clock
// beyond the month the calendar opens on, which the value gives.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, DateField } from '../../../../src/react/index.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

function Starts({ first, mode }: { first: string; mode: 'date' | 'datetime' }) {
  const [value, setValue] = useState(first);
  return (
    <WithConsole me={meOf([])} client={fakeApi([]).client} history={createMemoryHistory('/')}>
      <DateField label="Starts" value={value} onChange={setValue} mode={mode} />
      <p data-testid="value">{value === '' ? 'empty' : value}</p>
    </WithConsole>
  );
}

const value = (): string => screen.getByTestId('value').textContent ?? '';

describe('DateField', () => {
  it('holds no native date input and names its button with the label and the date', () => {
    render(<Starts first="2026-12-17" mode="date" />);
    expect(document.querySelector('input[type="date"], input[type="datetime-local"]')).toBeNull();
    expect(screen.getByRole('button', { name: /^Starts:.*2026$/ })).toBeTruthy();
  });

  it('picks a day of the month and closes the calendar', () => {
    render(<Starts first="2026-12-17" mode="date" />);
    fireEvent.click(screen.getByRole('button', { name: /^Starts:/ }));
    const month = screen.getByRole('group', { name: 'December 2026' });
    expect(within(month).getByRole('button', { name: /December 17, 2026/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(month).getByRole('button', { name: /December 24, 2026/ }));
    expect(value()).toBe('2026-12-24');
    expect(screen.queryByRole('group', { name: 'December 2026' })).toBeNull();
  });

  it('moves to the next month and keeps the time of a datetime value', () => {
    render(<Starts first="2026-12-17T09:30" mode="datetime" />);
    fireEvent.click(screen.getByRole('button', { name: /^Starts:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'January 2027' })).getByRole('button', { name: /January 5, 2027/ }));
    expect(value()).toBe('2027-01-05T09:30');
    fireEvent.change(screen.getByLabelText('Hour'), { target: { value: '18' } });
    expect(value()).toBe('2027-01-05T18:30');
  });

  it('clears the value with the Clear button', () => {
    render(<Starts first="2026-12-17" mode="date" />);
    fireEvent.click(screen.getByRole('button', { name: /^Starts:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(value()).toBe('empty');
  });
});
