// `<input data-lw="date-range" list="ranges">`: the date range filter of the kits stands in place of
// the input. The input keeps its name and its value `from/to`, so the form sends it.
import type { CalendarDay } from '../../services/calendar-days.mts';
import { calendarNames } from '../../services/calendar-names.mts';
import type { DateRangeValue } from '../../services/date-presets.mts';
import { browserTimeZone } from '../../services/live-facts.mts';
import { CalendarMachine } from '../../services/machines/calendar.mts';
import { DateRangeMachine } from '../../services/machines/date-range.mts';
import { TWO_MONTHS_FROM, watchMinWidth } from '../../services/min-width.mts';
import { dayOf } from '../../services/zoned-days.mts';
import { narrowPanel, rangeFace, type RangeFace, type RangePanel, widePanel } from './date-range-view.mts';
import { type Binder, classesOf, type HtmlText, KitMarkupError, uniqueId } from './markup.mts';
import { openModal } from './modal.mts';
import { linkPopover, showPopover } from './popover.mts';
import { readBound, readLabel, readPresets, readRange, withPreset, writeRange } from './range-input.mts';
import { h, patch, render, setAttributes, type ViewNode } from './view.mts';

const k = classesOf('date-range-filter');

/** The open panel: where its content stands, and the call that closes it. */
interface Box {
  host: HTMLElement;
  hide: () => void;
}

class DateRange {
  private readonly root = render(h('div', { class: k('root') }));
  private readonly id = uniqueId();
  private readonly off = new AbortController();
  private readonly label: string;
  private readonly presets: ReturnType<typeof readPresets>;
  private readonly bounds: { min: CalendarDay | undefined; max: CalendarDay | undefined };
  private readonly zone: string;
  private readonly locale: string | undefined;
  private readonly range: DateRangeMachine;
  private readonly unwatch: () => void;
  private value: DateRangeValue | null = null;
  private now = 0;
  private wide = true;
  private trigger = this.root;
  private open: () => Box = () => this.openSheet();
  private box: Box | null = null;
  private calendar: CalendarMachine | null = null;
  /** The count of keyboard moves that the focus has followed. */
  private moves = 0;

  constructor(
    private readonly input: HTMLInputElement,
    private readonly text: HtmlText,
    private readonly clock: () => number,
  ) {
    this.label = readLabel(input);
    this.presets = readPresets(input);
    this.bounds = { min: readBound(input, 'min'), max: readBound(input, 'max') };
    this.zone = input.getAttribute('data-lw-time-zone') ?? browserTimeZone();
    this.locale = input.closest('[lang]')?.getAttribute('lang') || undefined;
    this.range = new DateRangeMachine(() => ({
      value: this.value,
      onChange: this.write,
      presets: this.presets,
      ...this.bounds,
      timeZone: this.zone,
      locale: this.locale,
      now: this.now,
    }));
    this.read();
    input.hidden = true;
    input.after(this.root);
    this.range.subscribe(() => {
      // Not in `draw`: the calendar draws in the middle of a pick, before the range holds its days.
      this.calendar?.follow(this.range.state().span);
      this.draw();
    });
    const { signal } = this.off;
    const follow = (): void => {
      this.read();
      this.draw();
    };
    input.addEventListener('change', follow, { signal });
    // The form resets its fields after the event.
    input.form?.addEventListener('reset', () => void setTimeout(follow), { signal });
    this.unwatch = watchMinWidth(window, TWO_MONTHS_FROM, this.build);
  }

  stop(): void {
    this.off.abort();
    this.unwatch();
    this.range.setOpen(false);
    this.root.remove();
    this.input.hidden = false;
  }

  /** Takes the value of the input and the clock. */
  private read(): void {
    this.now = this.clock();
    const range = readRange(this.input);
    this.value = range === null ? null : withPreset(range, this.presets, this.value?.preset, this.now, this.zone);
  }

  /** Apply writes the input as a choice of the reader does. */
  private readonly write = (value: DateRangeValue | null): void => {
    this.value = value;
    this.input.value = writeRange(value);
    this.input.dispatchEvent(new Event('input', { bubbles: true }));
    this.input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  /** The trigger for the width of the viewport: a popover, or under 640 px a button for a bottom sheet. */
  private readonly build = (wide: boolean): void => {
    this.closeBox();
    this.wide = wide;
    const press = { click: () => this.toggle() };
    if (wide) {
      const popover = classesOf('popover');
      const trigger = render(h('button', { type: 'button', class: `${popover('trigger')} ${k('trigger')}` }, [], press));
      const panel = render(h('div', { class: popover('panel'), 'aria-label': this.label, hidden: true }));
      const root = render(h('span', { class: popover('root') }));
      root.append(trigger, panel);
      linkPopover({ root, trigger, panel });
      this.open = () => this.openPopover(root, panel);
      this.trigger = trigger;
      this.root.replaceChildren(root);
    } else {
      this.open = () => this.openSheet();
      this.trigger = render(h('button', { type: 'button', class: k('trigger'), 'aria-haspopup': 'dialog' }, [], press));
      this.root.replaceChildren(this.trigger);
    }
    this.draw();
  };

  private toggle(): void {
    const { open } = this.range.state();
    if (!open) this.read();
    this.range.setOpen(!open);
  }

  private readonly close = (): void => this.range.setOpen(false);

  private readonly draw = (): void => {
    const { open } = this.range.state();
    setAttributes(this.trigger, { 'aria-expanded': open, disabled: this.input.disabled });
    patch(this.trigger, rangeFace(this.face()));
    if (!open) this.closeBox();
    else if (this.box === null) this.openBox();
    else this.drawPanel(this.box.host);
  };

  private openBox(): void {
    const today = dayOf(this.now, this.zone);
    const { weekStart } = calendarNames(this.locale);
    this.calendar = new CalendarMachine(() => ({
      mode: 'range',
      span: this.range.state().span,
      onSpan: (span) => this.range.pick(span),
      today,
      ...this.bounds,
      weekStart,
      months: this.wide ? 2 : 1,
    }));
    this.calendar.subscribe(this.draw);
    // The popover starts on the picked day. The sheet starts on its first field.
    this.moves = this.wide ? -1 : 0;
    this.box = this.open();
    this.drawPanel(this.box.host);
  }

  private openPopover(root: HTMLElement, panel: HTMLElement): Box {
    patch(panel, [this.panel()]);
    const hide = showPopover({ root, trigger: this.trigger, panel }, this.close);
    return {
      host: panel,
      hide: () => {
        hide();
        patch(panel, []);
      },
    };
  }

  private openSheet(): Box {
    const modal = openModal({
      component: 'sheet',
      side: 'bottom',
      modifiers: ['bottom'],
      title: this.label,
      closeLabel: this.text.close,
      content: [render(this.panel())],
      mount: (backdrop) => this.root.append(backdrop),
      onClose: this.close,
    });
    return { host: modal.body, hide: () => void modal.close() };
  }

  private closeBox(): void {
    const { box } = this;
    this.box = null;
    this.calendar = null;
    box?.hide();
  }

  private drawPanel(host: HTMLElement): void {
    patch(host, [this.panel()]);
    const state = this.calendar?.state();
    if (state === undefined || state.moves === this.moves) return;
    this.moves = state.moves;
    host.querySelector<HTMLElement>(`[data-day="${state.focus}"]`)?.focus({ preventScroll: state.moves === 0 });
  }

  /** Runs `act`, which closes the popover, and gives the focus back to the trigger. */
  private leave(act: () => void): void {
    act();
    this.trigger.focus();
  }

  private face(): RangeFace {
    const { range, text, label, zone, input } = this;
    return { range, text, label, zone, placeholder: input.placeholder || text.anyDate, foreign: zone !== browserTimeZone() };
  }

  private panel(): ViewNode {
    const calendar = { m: this.calendar as CalendarMachine, names: calendarNames(this.locale), text: this.text, label: this.label, id: this.id };
    const panel: RangePanel = {
      ...this.face(),
      calendar,
      presets: this.presets,
      locale: this.locale,
      onCancel: () => this.leave(this.close),
      onApply: () => this.leave(() => this.range.apply()),
    };
    return this.wide ? widePanel(panel) : narrowPanel(panel);
  }
}

export const bindDateRange: Binder = (input, { text, now }) => {
  if (!(input instanceof HTMLInputElement)) throw new KitMarkupError(input, 'data-lw="date-range" belongs on an <input>');
  const filter = new DateRange(input, text, now);
  return () => filter.stop();
};
