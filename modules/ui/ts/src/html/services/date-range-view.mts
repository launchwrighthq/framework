// The drawing of the date range filter: its trigger and its two panels, with the markup of
// `DateRangeFilter`.
import { spanLength } from '../../services/calendar-days.mts';
import type { DateRangePreset } from '../../services/date-presets.mts';
import { faultText } from '../../services/date-text.mts';
import { CUSTOM_RANGE, type DateRangeMachine, type RangeEnd } from '../../services/machines/date-range.mts';
import { zoneCity } from '../../services/zoned-days.mts';
import { type CalendarView, calendarView } from './calendar.mts';
import { icon } from './icons.mts';
import { classesOf } from './markup.mts';
import { h, type ViewChild, type ViewNode } from './view.mts';

const k = classesOf('date-range-filter');

export interface RangeFace {
  range: DateRangeMachine;
  text: CalendarView['text'];
  label: string;
  /** The trigger text with no range. */
  placeholder: string;
  zone: string;
  /** True when the browser is in another zone. */
  foreign: boolean;
}

export interface RangePanel extends RangeFace {
  calendar: CalendarView;
  presets: readonly DateRangePreset[];
  locale: string | undefined;
  onCancel: () => void;
  onApply: () => void;
}

/** What stands in the trigger. */
export function rangeFace({ range, text, label, placeholder, zone, foreign }: RangeFace): ViewChild[] {
  const value = range.label(text);
  return [
    icon('calendar-days'),
    h('span', { class: k('name') }, [`${label}: `]),
    h('span', { class: k('value', value === null && 'empty') }, [value ?? placeholder]),
    foreign ? h('span', { class: k('zone'), title: zone }, [zoneCity(zone)]) : null,
    icon('chevron-down'),
  ];
}

function button(look: string, label: string, disabled: boolean, click: () => void): ViewNode {
  return h('button', { type: 'button', class: classesOf('button')('root', look, 'md'), disabled }, [label], { click });
}

function presetList({ range, presets, text }: RangePanel): ViewNode {
  const { preset } = range.state();
  const rows = presets.map(({ id, label }) => h('button', { type: 'button', class: k('preset'), 'aria-pressed': preset === id }, [label], { click: () => range.choosePreset(id) }));
  const custom = h('button', { type: 'button', class: k('preset', 'custom'), 'aria-pressed': range.custom() }, [text.customRange], { click: () => range.choosePreset(CUSTOM_RANGE) });
  return h('div', { class: k('presets'), role: 'group', 'aria-label': text.rangePresets }, [...rows, custom]);
}

function typedEnd(range: DateRangeMachine, end: RangeEnd, name: string, errorId: string): ViewNode {
  const wrong = range.state()[end].fault !== null;
  return h(
    'input',
    { type: 'text', autocomplete: 'off', class: k('end'), 'aria-label': name, 'aria-invalid': wrong || undefined, 'aria-describedby': wrong ? errorId : undefined, value: range.text(end) },
    [],
    {
      input: (event) => range.type(end, (event.target as HTMLInputElement).value),
      blur: () => range.commit(end),
      keydown: (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        range.commit(end);
      },
    },
  );
}

/** The two typed ends, with the count of days or the fault at the right. */
function typedEnds({ range, text, locale, calendar }: RangePanel): ViewNode {
  const errorId = `${calendar.id}-error`;
  const fault = range.fault();
  const { span } = range.state();
  return h('div', { class: k('ends') }, [
    typedEnd(range, 'first', text.rangeFrom, errorId),
    h('span', { 'aria-hidden': 'true' }, [text.rangeJoin]),
    typedEnd(range, 'last', text.rangeTo, errorId),
    fault === null
      ? h('span', { class: k('count') }, [span === null ? '' : text.dayCount(spanLength(span))])
      : h('span', { id: errorId, class: k('error'), role: 'alert' }, [faultText(fault, text, locale)]),
  ]);
}

function zoneNote({ range, text, foreign }: RangePanel): ViewNode | null {
  return foreign ? h('p', { class: k('note') }, [icon('globe'), range.zoneText(text)]) : null;
}

/** The panel from 640 px: the presets on the left, the typed ends over two months on the right. */
export function widePanel(panel: RangePanel): ViewNode {
  const { range, text, onCancel, onApply } = panel;
  return h('div', { class: k('panel') }, [
    presetList(panel),
    h('div', { class: k('days') }, [typedEnds(panel), calendarView(panel.calendar)]),
    h('div', { class: k('foot') }, [
      zoneNote(panel),
      h('div', { class: k('actions') }, [button('ghost', text.cancel, false, onCancel), button('primary', text.apply, !range.ready(), onApply)]),
    ]),
  ]);
}

/** The presets as a select. A phone shows them in the list of the system. */
function presetSelect({ range, presets, text, calendar }: RangePanel): ViewNode {
  const s = classesOf('select');
  const id = `${calendar.id}-presets`;
  const options = [...presets.map((preset) => h('option', { value: preset.id }, [preset.label])), h('option', { value: CUSTOM_RANGE }, [text.customRange])];
  const select = h('select', { id, class: s('field'), value: range.state().preset ?? CUSTOM_RANGE }, options, {
    change: (event) => range.choosePreset((event.target as HTMLSelectElement).value),
  });
  return h('div', { class: s('root') }, [
    h('label', { id: `${id}-label`, class: s('label', 'hidden'), for: id }, [text.rangePresets]),
    h('span', { class: s('control') }, [select, icon('chevrons-up-down', s('chevron'))]),
  ]);
}

/** The panel under 640 px, in a bottom sheet: the presets in a select over one month. */
export function narrowPanel(panel: RangePanel): ViewNode {
  const { range, text, onApply } = panel;
  return h('div', { class: k('sheet') }, [presetSelect(panel), calendarView(panel.calendar), zoneNote(panel), button('primary', text.apply, !range.ready(), onApply)]);
}
