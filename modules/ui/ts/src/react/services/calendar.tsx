/** @jsxImportSource react */
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from 'react';
import { type CalendarDay, type DaySpan, monthWeeks } from '../../services/calendar-days.mts';
import { type CalendarNames, calendarNames } from '../../services/calendar-names.mts';
import { CalendarMachine } from '../../services/machines/calendar.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { TWO_MONTHS_FROM } from '../../services/min-width.mts';
import { dayOf } from '../../services/zoned-days.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { useKitMachine } from './machine.mts';
import { useMinWidth } from './min-width.mts';
import '../../services/kit-css/calendar.css';

interface CalendarBaseProps {
  /** The name of the calendar for assistive technology. */
  label?: string | undefined;
  /** The first and the last day that a pick allows, as `YYYY-MM-DD`. */
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
  /** 2 shows two months side by side in a viewport of 640 px or more. Default 1. */
  months?: 1 | 2 | undefined;
  /** The zone that gives today. Default: the zone of the page. */
  timeZone?: string | undefined;
  /** The locale of the names and of the first weekday. Default: the locale of the page. */
  locale?: string | undefined;
  /** Moves the focus to the picked day, or to today, on mount. */
  autoFocus?: boolean | undefined;
  className?: string | undefined;
}

/** `value` is a day `YYYY-MM-DD`, or in `range` mode a first and a last day. Null is no pick. */
export type CalendarProps = CalendarBaseProps &
  (
    | { mode?: 'single' | undefined; value: CalendarDay | null; onChange: (day: CalendarDay) => void }
    | { mode: 'range'; value: DaySpan | null; onChange: (span: DaySpan) => void }
  );

/** The picked days of either mode as a span. */
function pickedSpan(props: CalendarProps): DaySpan | null {
  if (props.mode === 'range') return props.value;
  return props.value === null ? null : { first: props.value, last: props.value };
}

/** The machine on the latest props, the moves of the DOM focus, and the picks of the parent. */
function useCalendar(props: CalendarProps, names: CalendarNames) {
  const pageZone = useTimeZone();
  const today = dayOf(useNow(), props.timeZone ?? pageZone);
  const wide = useMinWidth(TWO_MONTHS_FROM);
  const span = pickedSpan(props);
  const { min, max, mode = 'single' } = props;
  const onSpan = (next: DaySpan): void => (props.mode === 'range' ? props.onChange(next) : props.onChange(next.first));
  const months = props.months === 2 && wide ? 2 : 1;
  const m = useKitMachine({ mode, span, onSpan, today, min, max, weekStart: names.weekStart, months }, (p) => new CalendarMachine(p));
  const root = useRef<HTMLDivElement>(null);
  const { moves } = m.state();
  const focused = useRef(props.autoFocus ? -1 : moves);
  useEffect(() => {
    if (focused.current === moves) return;
    focused.current = moves;
    root.current?.querySelector<HTMLElement>(`[data-day="${m.state().focus}"]`)?.focus({ preventScroll: moves === 0 });
  }, [m, moves]);
  const first = span?.first;
  const last = span?.last;
  useEffect(() => m.follow(first === undefined || last === undefined ? null : { first, last }), [m, first, last]);
  return { m, root };
}

function Day({ m, day, name }: { m: CalendarMachine; day: CalendarDay; name: string }): ReactNode {
  const k = useKitClass('calendar');
  const view = m.day(day);
  return (
    <td
      role="gridcell"
      data-day={day}
      className={k('cell', view.selected && 'selected', view.first && 'first', view.last && 'last', view.today && 'today')}
      tabIndex={view.tabbable ? 0 : -1}
      aria-label={name}
      aria-selected={view.selected}
      aria-current={view.today ? 'date' : undefined}
      aria-disabled={view.disabled || undefined}
      onClick={() => m.choose(day)}
      onPointerEnter={() => m.hover(day)}
    >
      <span className={k('day')}>{Number(day.slice(8))}</span>
    </td>
  );
}

interface MonthProps {
  m: CalendarMachine;
  month: CalendarDay;
  names: CalendarNames;
  range: boolean;
  /** The button that this month head holds: the first month turns back, the last one turns on. */
  back: boolean;
  on: boolean;
}

function MonthHead({ m, month, names, back, on, id }: MonthProps & { id: string }): ReactNode {
  const k = useKitClass('calendar');
  const words = useKitText();
  return (
    <div className={k('head')}>
      {back ? (
        <button type="button" className={k('turn', 'back')} aria-label={words.previousMonth} aria-disabled={!m.canTurn(-1) || undefined} onClick={() => m.turn(-1)}>
          <ChevronLeft aria-hidden="true" />
        </button>
      ) : null}
      <span id={id} className={k('title')} aria-live="polite">
        {names.monthTitle(month)}
      </span>
      {on ? (
        <button type="button" className={k('turn', 'on')} aria-label={words.nextMonth} aria-disabled={!m.canTurn(1) || undefined} onClick={() => m.turn(1)}>
          <ChevronRight aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function Month(props: MonthProps): ReactNode {
  const { m, month, names, range } = props;
  const k = useKitClass('calendar');
  const id = useId();
  return (
    <div className={k('month')}>
      <MonthHead {...props} id={id} />
      <table role="grid" className={k('grid')} aria-labelledby={id} aria-multiselectable={range || undefined} onPointerLeave={() => m.hover(null)}>
        <thead>
          <tr>
            {names.weekdays.map((weekday) => (
              <th key={weekday.long} scope="col" abbr={weekday.long} aria-label={weekday.long} className={k('weekday')}>
                {weekday.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(month, names.weekStart).map((week) => (
            <tr key={week.find((day) => day !== null)}>
              {week.map((day, i) => (day === null ? <td key={i} role="gridcell" /> : <Day key={day} m={m} day={day} name={names.dayLabel(day)} />))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A month grid that picks one day or a range of days (WAI-ARIA date grid). One day takes the focus
 * on Tab. The arrow keys, Home, End, Page Up and Page Down move it, and Enter or Space picks it.
 */
export function Calendar(props: CalendarProps): ReactNode {
  const k = useKitClass('calendar');
  const pageLocale = useLocale();
  const names = calendarNames(props.locale ?? pageLocale);
  const { m, root } = useCalendar(props, names);
  const months = m.months();
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const onDay = event.target instanceof Element && event.target.closest('[data-day]') !== null;
    if (onDay && !event.ctrlKey && !event.metaKey && !event.altKey) applyKey(event, m.press(event));
  };
  return (
    <div ref={root} role="group" aria-label={props.label} className={cx(k('root'), props.className)} onKeyDown={onKeyDown}>
      {months.map((month, i) => (
        <Month key={month} m={m} month={month} names={names} range={props.mode === 'range'} back={i === 0} on={i === months.length - 1} />
      ))}
    </div>
  );
}
