// The state machines of the date field: the typed text and its fault, the calendar pick, and the
// hour and minute fields.
import { type CalendarDay, isCalendarDay } from '../calendar-days.mts';
import { type DateFault, formatDay, formatMinutes, parseDateText, twoDigits } from '../date-text.mts';
import { dayOf, instantOf, minutesOf } from '../zoned-days.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

export interface DateInputMachineProps {
  /** A day `YYYY-MM-DD`, or with `withTime` a UTC instant in ISO form. Null is no date. */
  value: string | null;
  onChange: (value: string | null) => void;
  withTime?: boolean | undefined;
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
  timeZone: string;
  locale: string | undefined;
}

export interface DateInputState {
  open: boolean;
  /** The typed text until it is read. Null shows the value. */
  text: string | null;
  fault: DateFault | null;
  /** A time that is set before a day. */
  minutes: number;
}

/** The step of an arrow key in the hour and in the minute field. */
export const HOUR_STEP = 1;
export const MINUTE_STEP = 5;

/**
 * Blur and Enter read the typed text. A text that is no allowed date stays in the field with its
 * fault, and the value turns to null, so a form never sends the date before it.
 */
export class DateInputMachine extends KitMachine<DateInputState> {
  private known: string | null;

  constructor(private readonly props: () => DateInputMachineProps) {
    super({ open: false, text: null, fault: null, minutes: 0 });
    this.known = props().value;
  }

  /** The day of the value in the zone. A text that is no date counts as no date, as in a native field. */
  day(): CalendarDay | null {
    const { value, withTime, timeZone } = this.props();
    if (value === null) return null;
    if (!withTime) return isCalendarDay(value) ? value : null;
    const at = Date.parse(value);
    return Number.isNaN(at) ? null : dayOf(at, timeZone);
  }

  /** The time of the value in minutes since midnight, else the time that waits for a day. */
  minutes(): number {
    const { value, timeZone } = this.props();
    return value === null || this.day() === null ? this.state().minutes : minutesOf(Date.parse(value), timeZone);
  }

  /** The text of the field. */
  text(): string {
    const typed = this.state().text;
    if (typed !== null) return typed;
    const day = this.day();
    if (day === null) return '';
    const { locale, withTime } = this.props();
    return withTime ? `${formatDay(day, locale)}, ${formatMinutes(this.minutes())}` : formatDay(day, locale);
  }

  setOpen(open: boolean): void {
    this.set({ open });
  }

  type(text: string): void {
    this.set({ text });
  }

  /** Reads the typed text. False when it is no allowed date. */
  commit(): boolean {
    const { text } = this.state();
    if (text === null) return true;
    if (text.trim() === '') {
      this.write(null);
      return true;
    }
    const { locale, withTime, min, max } = this.props();
    const read = parseDateText(text, { locale, withTime, min, max });
    if ('fault' in read) {
      // The time stays for the corrected day.
      this.set({ fault: read.fault, minutes: this.minutes() });
      this.emit(null);
      return false;
    }
    this.write(read.day, read.minutes ?? this.minutes());
    return true;
  }

  /** The pick in the calendar. It closes the calendar unless the time is still to choose. */
  pick(day: CalendarDay): void {
    this.write(day);
    if (!this.props().withTime) this.setOpen(false);
  }

  setMinutes(minutes: number): void {
    const day = this.day();
    this.set({ minutes });
    if (day !== null) this.write(day, minutes);
  }

  /** The keys of the text field: Enter reads the text, and Arrow Down opens the calendar. */
  press({ key }: { key: string }): KeyOutcome {
    if (key === 'Enter') return this.commit() ? 'ignored' : 'handled';
    if (key !== 'ArrowDown') return 'ignored';
    this.commit();
    this.setOpen(true);
    return 'handled';
  }

  /** Drops the typed text after the parent changed the value. A change of this field keeps it. */
  follow(value: string | null): void {
    if (value === this.known) return;
    this.known = value;
    this.set({ text: null, fault: null });
  }

  private write(day: CalendarDay | null, minutes = this.minutes()): void {
    const { withTime, timeZone } = this.props();
    this.set({ text: null, fault: null, minutes });
    this.emit(day === null || !withTime ? day : new Date(instantOf(day, minutes, timeZone)).toISOString());
  }

  private emit(value: string | null): void {
    this.known = value;
    if (value !== this.props().value) this.props().onChange(value);
  }
}

export interface TimePartProps {
  value: number;
  /** The count of values: 24 or 60. */
  count: number;
  step: number;
  onValue: (value: number) => void;
}

/** The hour or the minute field. The arrow keys go to the next step and wrap, and blur and Enter read the typed digits. */
export class TimePartMachine extends KitMachine<{ text: string | null }> {
  constructor(private readonly props: () => TimePartProps) {
    super({ text: null });
  }

  text(): string {
    return this.state().text ?? twoDigits(this.props().value);
  }

  type(text: string): void {
    this.set({ text: text.replace(/\D/g, '').slice(0, 2) });
  }

  /** A number out of the range or an empty text puts the value back. */
  commit(): void {
    const { text } = this.state();
    if (text === null) return;
    this.set({ text: null });
    const { count, value, onValue } = this.props();
    const next = Number(text);
    if (text !== '' && next < count && next !== value) onValue(next);
  }

  press({ key }: { key: string }): KeyOutcome {
    if (key === 'Enter') {
      this.commit();
      return 'handled';
    }
    if (key !== 'ArrowUp' && key !== 'ArrowDown') return 'ignored';
    this.commit();
    const { value, step, count, onValue } = this.props();
    const next = key === 'ArrowUp' ? (Math.floor(value / step) + 1) * step : (Math.ceil(value / step) - 1) * step;
    onValue(next < 0 ? count - step : next >= count ? 0 : next);
    return 'handled';
  }
}
