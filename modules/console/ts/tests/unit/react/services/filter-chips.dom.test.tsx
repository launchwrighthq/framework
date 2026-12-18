import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FilterChips } from '../../../../src/react/index.mts';

afterEach(cleanup);

const STATES = [
  { value: '', label: 'Active and off' },
  { value: 'active', label: 'Active', count: 1200 },
  { value: 'off', label: 'Off', count: 3 },
];

function Filter() {
  const [value, setValue] = useState('');
  return (
    <>
      <FilterChips label="State" options={STATES} value={value} onChange={setValue} />
      <p>{`state ${value || 'all'}`}</p>
    </>
  );
}

describe('FilterChips', () => {
  it('presses one chip and moves the press on a click', () => {
    render(<Filter />);
    const group = screen.getByRole('group', { name: 'State' });
    const pressed = (): string[] => within(group).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent ?? '');
    expect(pressed()).toEqual(['Active and off']);
    fireEvent.click(within(group).getByRole('button', { name: /^Off/ }));
    expect(pressed()).toEqual(['Off3']);
    expect(screen.getByText('state off')).toBeTruthy();
  });

  it('writes the count of a chip with a thousands separator', () => {
    render(<Filter />);
    expect(screen.getByRole('button', { name: /^Active1,200$/ }).querySelector('.lw-console-chip-count')?.textContent).toBe('1,200');
  });
});
