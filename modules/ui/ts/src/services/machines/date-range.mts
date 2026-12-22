// The state machine of the date range filter: a draft of the range that Apply writes, and that
// Cancel, Escape and a press outside drop.
import { type CalendarDay, type DaySpan } from '../calendar-days.mts';
import type { DateRangePreset, DateRangeValue } from '../date-presets.mts';
import { type DateFault, formatDay, parseDateText, spanTexts } from '../date-text.mts';
import type { DateWords } from '../date-words.mts';
import { dayOf, daysOfRange, rangeOfDays, startOfDay, zoneOffset } from '../zoned-days.mts';
import { KitMachine } from './machine.mts';

export interface DateRangeMachineProps {
  /** Null is no range, such as "All time". */
  value: DateRangeValue | null;
  onChange: (value: DateRangeValue | null) => void;
  presets: readonly DateRangePreset[];
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
  timeZone: string;
  locale: string | undefined;
  now: number;
}

export type RangeEnd = 'first' | 'last';

/** One typed end: its text until it is read, and its fault. */
interface TypedEnd {
  text: string | null;
  fault: DateFault | null;
}

export interface DateRangeState {
  open: boolean;
  span: DaySpan | null;
  /** The id of the chosen preset. Null is a custom range. */
  preset: string | null;
  first: TypedEnd;
  last: TypedEnd;
}

/** The id of the "Custom range" entry in a select of the presets. */
export const CUSTOM_RANGE = 'lw-custom';

const READ: TypedEnd = { text: null, fault: null };

export class DateRangeMachine extends KitMachine<DateRangeState> {
  constructor(private readonly props: () => DateRangeMachineProps) {
    super({ open: false, span: null, preset: null, first: READ, last: READ });
  }

  /** The preset of the written value. No value names the preset without a bound, such as "All time". */
  written(): DateRangePreset | null {
    const { value, presets } = this.props();
    const found = value === null ? presets.find((preset) => preset.days(this.today()) === null) : presets.find((preset) => preset.id === value.preset);
    return found ?? null;
  }

  today(): CalendarDay {
    const { now, timeZone } = this.props();
    return dayOf(now, timeZone);
  }

  /** The text of the trigger: the name of the preset, the range in words, or null for no range. */
  label(words: DateWords): string | null {
    const { value, timeZone, locale } = this.props();
    const preset = this.written();
    if (preset !== null) return preset.label;
    if (value === null) return null;
    const [first, last] = spanTexts(daysOfRange(value, timeZone), locale);
    return last === undefined ? first : words.rangeText(first, last);
  }

  /** Opens the panel on the written range, or closes it and drops the draft. */
  setOpen(open: boolean): void {
    if (!open) {
      this.set({ open });
      return;
    }
    const { value, timeZone } = this.props();
    const preset = this.written();
    const span = preset === null ? value && daysOfRange(value, timeZone) : preset.days(this.today());
    this.set({ open, span, preset: preset?.id ?? null, first: READ, last: READ });
  }

  /** The days of the preset go into the draft. An unknown id is the custom range, which keeps the days. */
  choosePreset(id: string): void {
    const preset = this.props().presets.find((entry) => entry.id === id);
    if (preset === undefined) this.set({ preset: null });
    else this.draft(preset.days(this.today()), preset.id);
  }

  /** The pick in the calendar. */
  pick(span: DaySpan): void {
    this.draft(span, null);
  }

  /** The text of one end. */
  text(end: RangeEnd): string {
    const { span } = this.state();
    return this.state()[end].text ?? (span === null ? '' : formatDay(span[end], this.props().locale));
  }

  type(end: RangeEnd, text: string): void {
    this.set({ [end]: { ...this.state()[end], text } });
  }

  /** Reads one typed end. The other end moves along when the typed one crosses it. An empty text puts the old end back. */
  commit(end: RangeEnd): void {
    const { text } = this.state()[end];
    if (text === null) return;
    if (text.trim() === '') {
      this.set({ [end]: READ });
      return;
    }
    const { locale, min, max } = this.props();
    const read = parseDateText(text, { locale, min, max });
    if ('fault' in read) {
      this.set({ [end]: { text, fault: read.fault } });
      return;
    }
    const other = this.state().span?.[end === 'first' ? 'last' : 'first'] ?? read.day;
    const crossed = end === 'first' ? other < read.day : other > read.day;
    const moved = crossed ? read.day : other;
    this.set({ span: end === 'first' ? { first: read.day, last: moved } : { first: moved, last: read.day }, preset: null, [end]: READ });
  }

  /** True for days that no preset gave. */
  custom(): boolean {
    return this.state().preset === null && this.state().span !== null;
  }

  /** The first fault of the two typed ends. */
  fault(): DateFault | null {
    return this.state().first.fault ?? this.state().last.fault;
  }

  /** True when Apply has a range or an unbounded preset to write. */
  ready(): boolean {
    const { span, preset } = this.state();
    return this.fault() === null && (span !== null || preset !== null);
  }

  /** Writes the draft and closes the panel. */
  apply(): void {
    if (!this.ready()) return;
    const { span, preset } = this.state();
    const { onChange, timeZone } = this.props();
    this.set({ open: false });
    if (span === null) onChange(null);
    else onChange({ ...rangeOfDays(span, timeZone), ...(preset === null ? {} : { preset }) });
  }

  private draft(span: DaySpan | null, preset: string | null): void {
    this.set({ span, preset, first: READ, last: READ });
  }

  /** The line that names the zone of the days, with its offset on the last day of the range. */
  zoneText(words: DateWords): string {
    const { span } = this.state();
    const { now, timeZone } = this.props();
    return words.daysInZone(timeZone, zoneOffset(span === null ? now : startOfDay(span.last, timeZone), timeZone));
  }
}
