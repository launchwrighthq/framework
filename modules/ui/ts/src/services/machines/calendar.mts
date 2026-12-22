// The state machine of the calendar (WAI-ARIA date grid pattern): the months on screen, the focused
// day, the pick of one day or of a range, and the keyboard. It knows days only; the time zone gives
// `today` and turns a span into instants (`zoned-days.mts`).
import { addDays, addMonths, type CalendarDay, clampDay, type DaySpan, monthOf, sameSpan, spanOf, weekOffset } from '../calendar-days.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

export interface CalendarMachineProps {
  mode: 'single' | 'range';
  /** The picked days. One day is a span of one day. */
  span: DaySpan | null;
  onSpan: (span: DaySpan) => void;
  today: CalendarDay;
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
  /** From 1 (Monday) to 7 (Sunday). */
  weekStart: number;
  /** The count of months side by side. */
  months: number;
}

export interface CalendarState {
  /** The first month on screen, before `months()` moves it to the focused day. */
  month: CalendarDay;
  /** The day that has the focus or takes it on Tab. */
  focus: CalendarDay;
  /** The first end of a range whose second end is still open. */
  anchor: CalendarDay | null;
  /** The day under the pointer or the keyboard while the second end is open. */
  preview: CalendarDay | null;
  /** The count of keyboard moves. The view moves the DOM focus on each change. */
  moves: number;
}

/** How one day shows. */
export interface DayView {
  /** One of the picked days. */
  selected: boolean;
  first: boolean;
  last: boolean;
  today: boolean;
  disabled: boolean;
  /** The one day that Tab reaches. */
  tabbable: boolean;
}

/** The days that a key moves the focus, for the arrow keys. */
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * The arrow keys move by a day and by a week, Home and End to the ends of the week, Page Up and
 * Page Down by a month, and with Shift by a year. Enter and Space pick. In `range` mode the first
 * pick gives a range of one day, and the second pick gives the other end in either direction.
 */
export class CalendarMachine extends KitMachine<CalendarState> {
  private known: DaySpan | null;

  constructor(private readonly props: () => CalendarMachineProps) {
    super({ ...CalendarMachine.start(props()), moves: 0 });
    this.known = props().span;
  }

  /** The view on the picked days: their last day has the focus, and no month past `max` shows. */
  private static start({ span, today, min, max, months }: CalendarMachineProps): Omit<CalendarState, 'moves'> {
    const focus = clampDay(span?.last ?? today, min, max);
    const lastStart = max === undefined ? undefined : addMonths(monthOf(max), 1 - months);
    const month = clampDay(monthOf(span?.first ?? focus), min === undefined ? undefined : monthOf(min), lastStart);
    return { month, focus, anchor: null, preview: null };
  }

  /** The months on screen, by their first day. The focused day is always in one of them. */
  months(): CalendarDay[] {
    const count = this.props().months;
    const { month, focus } = this.state();
    const latest = monthOf(focus);
    const first = clampDay(month, addMonths(latest, 1 - count), latest);
    return Array.from({ length: count }, (_, i) => addMonths(first, i));
  }

  /** The picked days, or the days up to the pointer while the second end is open. */
  span(): DaySpan | null {
    const { anchor, preview } = this.state();
    return anchor !== null && preview !== null ? spanOf(anchor, preview) : this.props().span;
  }

  day(day: CalendarDay): DayView {
    const span = this.span();
    return {
      selected: span !== null && day >= span.first && day <= span.last,
      first: day === span?.first,
      last: day === span?.last,
      today: day === this.props().today,
      disabled: this.disabled(day),
      tabbable: day === this.state().focus,
    };
  }

  private disabled(day: CalendarDay): boolean {
    const { min, max } = this.props();
    return clampDay(day, min, max) !== day;
  }

  /** Shows the picked days again after the parent changed them. A pick of this calendar changes nothing. */
  follow(span: DaySpan | null): void {
    if (sameSpan(span, this.known)) return;
    this.known = span;
    this.set(CalendarMachine.start(this.props()));
  }

  choose(day: CalendarDay): void {
    if (this.disabled(day)) return;
    const { anchor } = this.state();
    const open = this.props().mode === 'range' && anchor === null;
    const span = open || anchor === null ? spanOf(day, day) : spanOf(anchor, day);
    this.known = span;
    this.set({ focus: day, month: this.months()[0] ?? monthOf(day), anchor: open ? day : null, preview: null });
    this.props().onSpan(span);
  }

  /** The pointer over a day, or null when it leaves the grid. It counts only while the second end is open. */
  hover(day: CalendarDay | null): void {
    if (this.state().anchor === null || (day !== null && this.disabled(day))) return;
    if (day !== this.state().preview) this.set({ preview: day });
  }

  /** True when a month before (-1) or after (1) the ones on screen has an allowed day. */
  canTurn(step: -1 | 1): boolean {
    const { min, max } = this.props();
    const months = this.months();
    if (step === -1) return min === undefined || monthOf(min) < (months[0] ?? '');
    return max === undefined || monthOf(max) > (months.at(-1) ?? '');
  }

  /** The buttons in the month heads. They move the months, and the focused day moves with them only when it leaves the screen. */
  turn(step: -1 | 1): void {
    if (!this.canTurn(step)) return;
    const { min, max } = this.props();
    const shown = this.months().map((month) => addMonths(month, step));
    const { focus } = this.state();
    const next = shown.includes(monthOf(focus)) ? focus : clampDay(addMonths(focus, step), min, max);
    this.set({ month: shown[0] ?? monthOf(next), focus: next });
  }

  press({ key, shiftKey }: { key: string; shiftKey: boolean }): KeyOutcome {
    const { focus, anchor, moves } = this.state();
    if (key === 'Enter' || key === ' ') {
      this.choose(focus);
      return 'handled';
    }
    const target = this.target(key, shiftKey, focus);
    if (target === null) return 'ignored';
    const { min, max } = this.props();
    const next = clampDay(target, min, max);
    this.set({ month: this.months()[0] ?? monthOf(next), focus: next, moves: moves + 1, preview: anchor === null ? null : next });
    return 'handled';
  }

  private target(key: string, shift: boolean, from: CalendarDay): CalendarDay | null {
    const step = STEPS[key];
    if (step !== undefined) return addDays(from, step);
    if (key === 'PageUp') return addMonths(from, shift ? -12 : -1);
    if (key === 'PageDown') return addMonths(from, shift ? 12 : 1);
    const offset = weekOffset(from, this.props().weekStart);
    if (key === 'Home') return addDays(from, -offset);
    return key === 'End' ? addDays(from, 6 - offset) : null;
  }
}
