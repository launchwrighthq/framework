/** @jsxImportSource solid-js */
import ChevronLeft from 'lucide-solid/icons/chevron-left';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { type Accessor, createEffect, createMemo, createUniqueId, For, on, onMount, Show, type JSX } from 'solid-js';
import { type CalendarDay, type DaySpan, monthWeeks } from '../../services/calendar-days.mts';
import { type CalendarNames, calendarNames } from '../../services/calendar-names.mts';
import { CalendarMachine } from '../../services/machines/calendar.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { TWO_MONTHS_FROM } from '../../services/min-width.mts';
import { dayOf } from '../../services/zoned-days.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { bindKitMachine } from './machine.mts';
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
  class?: string | undefined;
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

/** The machine on the props, and a reader that runs again on each change of its state. */
interface Bound {
  m: CalendarMachine;
  read: <T>(from: (m: CalendarMachine) => T) => T;
}

function bindCalendar(props: CalendarProps, names: Accessor<CalendarNames>): Bound {
  const pageZone = useTimeZone();
  const now = useNow();
  const wide = useMinWidth(TWO_MONTHS_FROM);
  const m = new CalendarMachine(() => ({
    mode: props.mode ?? 'single',
    span: pickedSpan(props),
    onSpan: (next) => (props.mode === 'range' ? props.onChange(next) : props.onChange(next.first)),
    today: dayOf(now(), props.timeZone ?? pageZone()),
    min: props.min,
    max: props.max,
    weekStart: names().weekStart,
    months: props.months === 2 && wide() ? 2 : 1,
  }));
  const state = bindKitMachine(m);
  createEffect(
    on(
      () => pickedSpan(props),
      (span) => m.follow(span),
      { defer: true },
    ),
  );
  const read = <T,>(from: (machine: CalendarMachine) => T): T => {
    state();
    return from(m);
  };
  return { m, read };
}

function Day(props: { bound: Bound; day: CalendarDay; name: string }): JSX.Element {
  const k = useKitClass('calendar');
  const view = createMemo(() => props.bound.read((m) => m.day(props.day)));
  return (
    <td
      role="gridcell"
      data-day={props.day}
      class={k('cell', view().selected && 'selected', view().first && 'first', view().last && 'last', view().today && 'today')}
      tabIndex={view().tabbable ? 0 : -1}
      aria-label={props.name}
      aria-selected={view().selected ? 'true' : 'false'}
      aria-current={view().today ? 'date' : undefined}
      aria-disabled={view().disabled ? 'true' : undefined}
      onClick={() => props.bound.m.choose(props.day)}
      onPointerEnter={() => props.bound.m.hover(props.day)}
    >
      <span class={k('day')}>{Number(props.day.slice(8))}</span>
    </td>
  );
}

interface MonthProps {
  bound: Bound;
  month: CalendarDay;
  names: CalendarNames;
  range: boolean;
  /** The button that this month head holds: the first month turns back, the last one turns on. */
  back: boolean;
  on: boolean;
}

function MonthHead(props: MonthProps & { id: string }): JSX.Element {
  const k = useKitClass('calendar');
  const words = useKitText();
  const stuck = (step: -1 | 1): 'true' | undefined => (props.bound.read((m) => m.canTurn(step)) ? undefined : 'true');
  return (
    <div class={k('head')}>
      <Show when={props.back}>
        <button type="button" class={k('turn', 'back')} aria-label={words.previousMonth} aria-disabled={stuck(-1)} onClick={() => props.bound.m.turn(-1)}>
          <ChevronLeft aria-hidden="true" />
        </button>
      </Show>
      <span id={props.id} class={k('title')} aria-live="polite">
        {props.names.monthTitle(props.month)}
      </span>
      <Show when={props.on}>
        <button type="button" class={k('turn', 'on')} aria-label={words.nextMonth} aria-disabled={stuck(1)} onClick={() => props.bound.m.turn(1)}>
          <ChevronRight aria-hidden="true" />
        </button>
      </Show>
    </div>
  );
}

function Month(props: MonthProps): JSX.Element {
  const k = useKitClass('calendar');
  const id = createUniqueId();
  return (
    <div class={k('month')}>
      <MonthHead {...props} id={id} />
      <table role="grid" class={k('grid')} aria-labelledby={id} aria-multiselectable={props.range ? 'true' : undefined} onPointerLeave={() => props.bound.m.hover(null)}>
        <thead>
          <tr>
            <For each={props.names.weekdays}>
              {(weekday) => (
                <th scope="col" abbr={weekday.long} aria-label={weekday.long} class={k('weekday')}>
                  {weekday.short}
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={monthWeeks(props.month, props.names.weekStart)}>
            {(week) => (
              <tr>
                <For each={week}>{(day) => (day === null ? <td role="gridcell" /> : <Day bound={props.bound} day={day} name={props.names.dayLabel(day)} />)}</For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

/**
 * A month grid that picks one day or a range of days (WAI-ARIA date grid). One day takes the focus
 * on Tab. The arrow keys, Home, End, Page Up and Page Down move it, and Enter or Space picks it.
 */
export function Calendar(props: CalendarProps): JSX.Element {
  const k = useKitClass('calendar');
  const pageLocale = useLocale();
  const names = createMemo(() => calendarNames(props.locale ?? pageLocale));
  const bound = bindCalendar(props, names);
  const { m, read } = bound;
  const months = createMemo(() => read(() => m.months()));
  let root: HTMLDivElement | undefined;
  const focusDay = (preventScroll: boolean): void => root?.querySelector<HTMLElement>(`[data-day="${m.state().focus}"]`)?.focus({ preventScroll });
  const moves = createMemo(() => read(() => m.state().moves));
  createEffect(on(moves, () => focusDay(false), { defer: true }));
  onMount(() => {
    if (props.autoFocus) focusDay(true);
  });
  const onKeyDown = (event: KeyboardEvent): void => {
    const onDay = event.target instanceof Element && event.target.closest('[data-day]') !== null;
    if (onDay && !event.ctrlKey && !event.metaKey && !event.altKey) applyKey(event, m.press(event));
  };
  return (
    <div ref={root} role="group" aria-label={props.label} class={cx(k('root'), props.class)} onKeyDown={onKeyDown}>
      <For each={months()}>
        {(month, i) => <Month bound={bound} month={month} names={names()} range={props.mode === 'range'} back={i() === 0} on={i() === months().length - 1} />}
      </For>
    </div>
  );
}
