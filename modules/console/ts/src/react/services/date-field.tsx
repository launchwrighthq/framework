// The date control of console forms, in place of a native date input: a button with the date
// that opens a month calendar in a popover. The `datetime` mode adds the hour and the minute. The
// value is `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, read as UTC, and an empty text is no date.
import { Button, Popover, Select, useLocale, useNow } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useConsole } from './context.tsx';
import { type CalendarMonth, isoDay, monthGrid, monthOf, shiftMonth, splitDateValue } from './date-grid.mts';
import { Icon } from './icons.tsx';
import './css/date-field.css';

export interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** `datetime` adds the hour and the minute. Default `date`. */
  mode?: 'date' | 'datetime';
  /** The text of the button with no date. Default "Pick a date". */
  placeholder?: string;
}

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));
/** The weekday names, Monday first: the first of January 2024 is a Monday. */
const WEEK = Array.from({ length: 7 }, (_, i) => Date.UTC(2024, 0, 1 + i));

function utcMs(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

/** The text of the button: the medium date, then the time. */
function shownValue(value: string, locale: string | undefined): string | null {
  const parts = splitDateValue(value);
  if (parts === null) return null;
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(utcMs(parts.date));
  return parts.time === null ? day : `${day}, ${parts.time}`;
}

interface CalendarProps {
  month: CalendarMonth;
  onMonth: (month: CalendarMonth) => void;
  picked: string | null;
  onPick: (date: string) => void;
}

/** The month calendar: the month row with the previous and next buttons, then the weeks. */
function Calendar({ month, onMonth, picked, onPick }: CalendarProps): ReactNode {
  const { t } = useConsole();
  const locale = useLocale();
  const title = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(month.year, month.month - 1, 1));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
  const days = monthGrid(month);
  return (
    <div className="lw-console-calendar">
      <div className="lw-console-calendar-head">
        <button type="button" className="lw-console-icon-button" aria-label={t('console.date.previous')} onClick={() => onMonth(shiftMonth(month, -1))}>
          <Icon name="chevron-left" size={16} />
        </button>
        <span aria-live="polite">{title}</span>
        <button type="button" className="lw-console-icon-button" aria-label={t('console.date.next')} onClick={() => onMonth(shiftMonth(month, 1))}>
          <Icon name="chevron-right" size={16} />
        </button>
      </div>
      <div className="lw-console-calendar-grid" role="group" aria-label={title}>
        {WEEK.map((ms) => (
          <span key={ms} className="lw-console-calendar-weekday" aria-hidden="true">
            {weekday.format(ms)}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={d.date}
            type="button"
            className="lw-console-calendar-day"
            data-out={d.inMonth ? undefined : 'true'}
            aria-pressed={d.date === picked ? 'true' : 'false'}
            aria-label={new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format(utcMs(d.date))}
            onClick={() => onPick(d.date)}
          >
            {d.day}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The hour and the minute selects of the `datetime` mode. A minute off the 5-minute steps stays a choice. */
function TimeSelects({ time, onTime }: { time: string; onTime: (time: string) => void }): ReactNode {
  const { t } = useConsole();
  const [hour = '00', minute = '00'] = time.split(':');
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort();
  return (
    <div className="lw-console-date-time">
      <Select label={t('console.date.hour')} options={HOURS.map((h) => ({ value: h, label: h }))} value={hour} onChange={(e) => onTime(`${e.target.value}:${minute}`)} />
      <span aria-hidden="true">:</span>
      <Select label={t('console.date.minute')} options={minutes.map((m) => ({ value: m, label: m }))} value={minute} onChange={(e) => onTime(`${hour}:${e.target.value}`)} />
    </div>
  );
}

/** A date, or a date and a time, picked in a popover calendar. */
export function DateField({ label, value, onChange, mode = 'date', placeholder }: DateFieldProps): ReactNode {
  const { t } = useConsole();
  const locale = useLocale();
  const now = useNow({ tickMs: 0 });
  const parts = splitDateValue(value);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<CalendarMonth>(() => monthOf(parts?.date ?? isoDay(now)));
  const time = parts?.time ?? '09:00';
  const pick = (date: string): void => {
    onChange(mode === 'datetime' ? `${date}T${time}` : date);
    if (mode === 'date') setOpen(false);
  };
  const text = shownValue(value, locale);
  return (
    <div className="lw-console-date-field">
      <span className="lw-console-date-label" aria-hidden="true">
        {label}
      </span>
      <Popover
        open={open}
        onOpenChange={setOpen}
        title={label}
        triggerClassName="lw-console-date-trigger"
        label={
          <>
            <Icon name="calendar" size={16} />
            <span className="lw-console-sr-only">{`${label}: `}</span>
            <span data-empty={text === null ? 'true' : undefined}>{text ?? placeholder ?? t('console.date.pick')}</span>
          </>
        }
      >
        <Calendar month={month} onMonth={setMonth} picked={parts?.date ?? null} onPick={pick} />
        {mode === 'datetime' ? <TimeSelects time={time} onTime={(next) => onChange(`${parts?.date ?? isoDay(now)}T${next}`)} /> : null}
        <div className="lw-console-date-actions">
          <Button variant="ghost" size="sm" disabled={value === ''} onClick={() => onChange('')}>
            {t('console.date.clear')}
          </Button>
          {mode === 'datetime' ? (
            <Button size="sm" onClick={() => setOpen(false)}>
              {t('console.date.done')}
            </Button>
          ) : null}
        </div>
      </Popover>
    </div>
  );
}
