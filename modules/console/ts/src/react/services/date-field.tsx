// The date control of console forms, over the kit `DateInput`: a text field that reads a typed
// date and opens a calendar. The value is `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, read as UTC, and an
// empty text is no date.
import { DateInput } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { splitDateValue } from './date-grid.mts';

export interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** `datetime` adds the hour and the minute. Default `date`. */
  mode?: 'date' | 'datetime';
  /** The text of the field with no date. Default: the date shape of the locale, such as `DD.MM.YYYY`. */
  placeholder?: string;
  /** An error message under the field. A fault of the typed text shows in its place. */
  error?: string | undefined;
}

/** The value of the kit field: a day, or a UTC instant with a time. Null for a text that is no date. */
function toInput(value: string, timed: boolean): string | null {
  const parts = splitDateValue(value);
  if (parts === null) return null;
  return timed ? `${parts.date}T${parts.time ?? '00:00'}:00.000Z` : parts.date;
}

/** A date, or a date and a time, typed or picked. A typed text that is no date names its fault and gives the empty text. */
export function DateField({ label, value, onChange, mode = 'date', placeholder, error }: DateFieldProps): ReactNode {
  const timed = mode === 'datetime';
  return (
    <DateInput
      label={label}
      value={toInput(value, timed)}
      onChange={(next) => onChange(next === null ? '' : next.slice(0, timed ? 16 : 10))}
      withTime={timed}
      timeZone="UTC"
      placeholder={placeholder}
      error={error}
    />
  );
}
