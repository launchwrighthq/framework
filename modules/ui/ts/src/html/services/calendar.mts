// The drawing of the calendar, with the markup of `Calendar`.
import { type CalendarDay, monthWeeks } from '../../services/calendar-days.mts';
import type { CalendarNames } from '../../services/calendar-names.mts';
import type { CalendarMachine } from '../../services/machines/calendar.mts';
import { applyKey } from '../../services/machines/machine.mts';
import type { KitText } from '../../services/text.mts';
import { icon } from './icons.mts';
import { classesOf } from './markup.mts';
import { h, type ViewNode } from './view.mts';

const k = classesOf('calendar');

export interface CalendarView {
  m: CalendarMachine;
  names: CalendarNames;
  text: KitText;
  label: string;
  /** Prefixes the id of each month title. */
  id: string;
}

function dayCell({ m, names }: CalendarView, day: CalendarDay): ViewNode {
  const view = m.day(day);
  return h(
    'td',
    {
      role: 'gridcell',
      'data-day': day,
      class: k('cell', view.selected && 'selected', view.first && 'first', view.last && 'last', view.today && 'today'),
      tabindex: view.tabbable ? 0 : -1,
      'aria-label': names.dayLabel(day),
      'aria-selected': view.selected,
      'aria-current': view.today ? 'date' : undefined,
      'aria-disabled': view.disabled || undefined,
    },
    [h('span', { class: k('day') }, [String(Number(day.slice(8)))])],
    { click: () => m.choose(day), pointerenter: () => m.hover(day) },
  );
}

function turnButton({ m, text }: CalendarView, step: -1 | 1): ViewNode {
  const back = step === -1;
  return h(
    'button',
    { type: 'button', class: k('turn', back ? 'back' : 'on'), 'aria-label': back ? text.previousMonth : text.nextMonth, 'aria-disabled': !m.canTurn(step) || undefined },
    [icon(back ? 'chevron-left' : 'chevron-right')],
    { click: () => m.turn(step) },
  );
}

function monthGrid(view: CalendarView, month: CalendarDay, titleId: string): ViewNode {
  const { m, names } = view;
  const heads = names.weekdays.map((weekday) => h('th', { scope: 'col', abbr: weekday.long, 'aria-label': weekday.long, class: k('weekday') }, [weekday.short]));
  const weeks = monthWeeks(month, names.weekStart).map((week) => h('tr', {}, week.map((day) => (day === null ? h('td', { role: 'gridcell' }) : dayCell(view, day)))));
  return h('table', { role: 'grid', class: k('grid'), 'aria-labelledby': titleId, 'aria-multiselectable': true }, [h('thead', {}, [h('tr', {}, heads)]), h('tbody', {}, weeks)], {
    pointerleave: () => m.hover(null),
  });
}

/** The months of a range calendar. */
export function calendarView(view: CalendarView): ViewNode {
  const { m, names, label, id } = view;
  const months = m.months();
  const boxes = months.map((month, index) => {
    const titleId = `${id}-month-${index}`;
    const head = h('div', { class: k('head') }, [
      index === 0 ? turnButton(view, -1) : null,
      h('span', { id: titleId, class: k('title'), 'aria-live': 'polite' }, [names.monthTitle(month)]),
      index === months.length - 1 ? turnButton(view, 1) : null,
    ]);
    return h('div', { class: k('month') }, [head, monthGrid(view, month, titleId)]);
  });
  return h('div', { role: 'group', 'aria-label': label, class: k('root') }, boxes, {
    keydown: (event) => {
      const onDay = event.target instanceof Element && event.target.closest('[data-day]') !== null;
      if (onDay && !event.ctrlKey && !event.metaKey && !event.altKey) applyKey(event, m.press(event));
    },
  });
}
