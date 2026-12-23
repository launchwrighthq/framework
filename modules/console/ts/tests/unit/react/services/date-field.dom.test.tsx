// The date field over the kit date input: a typed and a picked day, a time in UTC whatever the zone
// of the reader, and an empty value for a cleared or a wrong text.
import { FactsProvider } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { DateField } from '../../../../src/react/index.mts';

afterEach(cleanup);

function Starts({ first, mode, error }: { first: string; mode: 'date' | 'datetime'; error?: string }) {
  const [value, setValue] = useState(first);
  return (
    <FactsProvider live={false} locale="en-GB" facts={{ now: Date.parse('2026-12-22T10:00:00Z'), timeZone: 'America/New_York', viewport: 'desktop' }}>
      <DateField label="Starts" value={value} onChange={setValue} mode={mode} error={error} />
      <p data-testid="value">{value === '' ? 'empty' : value}</p>
    </FactsProvider>
  );
}

const value = (): string => screen.getByTestId('value').textContent ?? '';
const field = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Starts' }) as HTMLInputElement;
const typeText = (text: string): void => {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.blur(field());
};

describe('DateField', () => {
  it('holds no native date input and shows the date in the field', () => {
    render(<Starts first="2026-12-17" mode="date" />);
    expect(document.querySelector('input[type="date"], input[type="datetime-local"]')).toBeNull();
    expect(field().value).toBe('17 Dec 2026');
  });

  it('picks a day in the calendar and closes it', () => {
    render(<Starts first="2026-12-17" mode="date" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the calendar, Starts' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Starts' })).getByRole('gridcell', { name: /24 December 2026/ }));
    expect(value()).toBe('2026-12-24');
    expect(screen.queryByRole('dialog', { name: 'Starts' })).toBeNull();
  });

  it('keeps a time in UTC for a reader in another zone', () => {
    render(<Starts first="2026-12-17T01:30" mode="datetime" />);
    expect(field().value).toBe('17 Dec 2026, 01:30');
    typeText('05/01/2027 18:45');
    expect(value()).toBe('2027-01-05T18:45');
  });

  it('gives the empty text for a cleared field and for a day that no month has', () => {
    render(<Starts first="2026-12-17" mode="date" />);
    typeText('');
    expect(value()).toBe('empty');
    typeText('05/01/2027');
    expect(value()).toBe('2027-01-05');
    typeText('31/02/2027');
    expect(value()).toBe('empty');
    expect(screen.getByRole('alert').textContent).toBe('February 2027 has 28 days.');
  });

  it('shows the error of the form under the field', () => {
    render(<Starts first="2026-12-17" mode="date" error="The start is in the past." />);
    expect(screen.getByRole('alert').textContent).toBe('The start is in the past.');
    expect(field().getAttribute('aria-invalid')).toBe('true');
  });
});
