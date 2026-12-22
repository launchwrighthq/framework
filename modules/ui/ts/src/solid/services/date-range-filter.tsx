/** @jsxImportSource solid-js */
import CalendarDays from 'lucide-solid/icons/calendar-days';
import ChevronDown from 'lucide-solid/icons/chevron-down';
import Globe from 'lucide-solid/icons/globe';
import { createEffect, createUniqueId, For, Show, type JSX } from 'solid-js';
import { type CalendarDay, spanLength } from '../../services/calendar-days.mts';
import type { DateRangePreset, DateRangeValue } from '../../services/date-presets.mts';
import { faultText } from '../../services/date-text.mts';
import { CUSTOM_RANGE, DateRangeMachine, type RangeEnd } from '../../services/machines/date-range.mts';
import { TWO_MONTHS_FROM } from '../../services/min-width.mts';
import { zoneCity } from '../../services/zoned-days.mts';
import { Button } from './button.tsx';
import { Calendar } from './calendar.tsx';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { bindKitMachine } from './machine.mts';
import { useMinWidth } from './min-width.mts';
import { Popover } from './popover.tsx';
import { Select } from './select.tsx';
import { Sheet } from './sheet.tsx';
import '../../services/kit-css/date-range-filter.css';

export interface DateRangeFilterProps {
  /** The name of the filter, on the trigger for assistive technology and over the narrow panel. */
  label: string;
  /** Two UTC instants, with `to` outside the range, and the id of the preset. Null is no range. */
  value: DateRangeValue | null;
  /** Called by Apply only. */
  onChange: (value: DateRangeValue | null) => void;
  /** The ready ranges, in order. `PRESET_DAYS` holds the days of the common ones. */
  presets: readonly DateRangePreset[];
  /** The first and the last allowed day, as `YYYY-MM-DD`. */
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
  /** The zone that counts the days. The trigger and the panel name it when it is not the zone of the browser. */
  timeZone?: string | undefined;
  /** Default: the locale of the page. */
  locale?: string | undefined;
  /** The trigger text with no range. Default: `anyDate` of the kit text. */
  placeholder?: string | undefined;
  class?: string | undefined;
}

/** What each part of the filter reads. */
interface Part {
  m: DateRangeMachine;
  /** Reads the machine again on each change of its state. */
  read: <T>(from: (m: DateRangeMachine) => T) => T;
  props: DateRangeFilterProps;
  zone: () => string;
  /** True when the browser is in another zone. */
  foreign: () => boolean;
  locale: () => string | undefined;
}

function bindDateRange(props: DateRangeFilterProps): Part {
  const browserZone = useTimeZone();
  const pageLocale = useLocale();
  const now = useNow();
  const zone = (): string => props.timeZone ?? browserZone();
  const locale = (): string | undefined => props.locale ?? pageLocale;
  const m = new DateRangeMachine(() => ({
    value: props.value,
    onChange: (value) => props.onChange(value),
    presets: props.presets,
    min: props.min,
    max: props.max,
    timeZone: zone(),
    locale: locale(),
    now: now(),
  }));
  const state = bindKitMachine(m);
  const read = <T,>(from: (machine: DateRangeMachine) => T): T => {
    state();
    return from(m);
  };
  return { m, read, props, zone, foreign: () => zone() !== browserZone(), locale };
}

function Face(props: { part: Part }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const text = (): string | null => props.part.read((m) => m.label(words));
  return (
    <>
      <CalendarDays aria-hidden="true" />
      <span class={k('name')}>{`${props.part.props.label}: `}</span>
      <span class={k('value', text() === null && 'empty')}>{text() ?? props.part.props.placeholder ?? words.anyDate}</span>
      <Show when={props.part.foreign()}>
        <span class={k('zone')} title={props.part.zone()}>
          {zoneCity(props.part.zone())}
        </span>
      </Show>
      <ChevronDown aria-hidden="true" />
    </>
  );
}

function Presets(props: { part: Part }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const pressed = (id: string): 'true' | 'false' => (props.part.read((m) => m.state().preset) === id ? 'true' : 'false');
  return (
    <div class={k('presets')} role="group" aria-label={words.rangePresets}>
      <For each={props.part.props.presets}>
        {(preset) => (
          <button type="button" class={k('preset')} aria-pressed={pressed(preset.id)} onClick={() => props.part.m.choosePreset(preset.id)}>
            {preset.label}
          </button>
        )}
      </For>
      <button
        type="button"
        class={k('preset', 'custom')}
        aria-pressed={props.part.read((m) => m.custom()) ? 'true' : 'false'}
        onClick={() => props.part.m.choosePreset(CUSTOM_RANGE)}
      >
        {words.customRange}
      </button>
    </div>
  );
}

function End(props: { part: Part; end: RangeEnd; name: string; errorId: string }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const wrong = (): boolean => props.part.read((m) => m.state()[props.end].fault !== null);
  return (
    <input
      type="text"
      autocomplete="off"
      class={k('end')}
      aria-label={props.name}
      aria-invalid={wrong() ? 'true' : undefined}
      aria-describedby={wrong() ? props.errorId : undefined}
      value={props.part.read((m) => m.text(props.end))}
      onInput={(event) => props.part.m.type(props.end, event.currentTarget.value)}
      onBlur={() => props.part.m.commit(props.end)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        props.part.m.commit(props.end);
      }}
    />
  );
}

/** The two typed ends, with the count of days or the fault at the right. */
function Ends(props: { part: Part }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const errorId = createUniqueId();
  const count = (): string => {
    const span = props.part.read((m) => m.state().span);
    return span === null ? '' : words.dayCount(spanLength(span));
  };
  const error = (): string | null => {
    const fault = props.part.read((m) => m.fault());
    return fault === null ? null : faultText(fault, words, props.part.locale());
  };
  return (
    <div class={k('ends')}>
      <End part={props.part} end="first" name={words.rangeFrom} errorId={errorId} />
      <span aria-hidden="true">{words.rangeJoin}</span>
      <End part={props.part} end="last" name={words.rangeTo} errorId={errorId} />
      <Show when={error()} fallback={<span class={k('count')}>{count()}</span>}>
        <span id={errorId} class={k('error')} role="alert">
          {error()}
        </span>
      </Show>
    </div>
  );
}

function Days(props: { part: Part; wide: boolean }): JSX.Element {
  const field = (): DateRangeFilterProps => props.part.props;
  return (
    <Calendar
      mode="range"
      autoFocus={props.wide}
      months={props.wide ? 2 : 1}
      label={field().label}
      value={props.part.read((m) => m.state().span)}
      onChange={(span) => props.part.m.pick(span)}
      min={field().min}
      max={field().max}
      timeZone={props.part.zone()}
      locale={props.part.locale()}
    />
  );
}

function ZoneNote(props: { part: Part }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  return (
    <Show when={props.part.foreign()}>
      <p class={k('note')}>
        <Globe aria-hidden="true" />
        {props.part.read((m) => m.zoneText(words))}
      </p>
    </Show>
  );
}

/** The panel from 640 px: the presets on the left, the typed ends over two months on the right. */
function WidePanel(props: { part: Part; onCancel: () => void; onApply: () => void }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  return (
    <div class={k('panel')}>
      <Presets part={props.part} />
      <div class={k('days')}>
        <Ends part={props.part} />
        <Days part={props.part} wide />
      </div>
      <div class={k('foot')}>
        <ZoneNote part={props.part} />
        <div class={k('actions')}>
          <Button variant="ghost" onClick={() => props.onCancel()}>
            {words.cancel}
          </Button>
          <Button disabled={!props.part.read((m) => m.ready())} onClick={() => props.onApply()}>
            {words.apply}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The panel under 640 px: a bottom sheet with the presets in a select over one month. */
function NarrowPanel(props: { part: Part }): JSX.Element {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const options = () => [...props.part.props.presets.map(({ id, label }) => ({ value: id, label })), { value: CUSTOM_RANGE, label: words.customRange }];
  const chosen = (): string => props.part.read((m) => m.state().preset) ?? CUSTOM_RANGE;
  let field: HTMLSelectElement | undefined;
  // The browser drops a value that has no option yet, so it is set again after the options.
  createEffect(() => {
    const value = chosen();
    if (field && props.part.read((m) => m.state().open)) field.value = value;
  });
  return (
    <Sheet open={props.part.read((m) => m.state().open)} onClose={() => props.part.m.setOpen(false)} side="bottom" title={props.part.props.label}>
      <div class={k('sheet')}>
        <Select
          ref={(el) => (field = el)}
          labelHidden
          label={words.rangePresets}
          options={options()}
          value={chosen()}
          onChange={(event) => props.part.m.choosePreset(event.currentTarget.value)}
        />
        <Days part={props.part} wide={false} />
        <ZoneNote part={props.part} />
        <Button disabled={!props.part.read((m) => m.ready())} onClick={() => props.part.m.apply()}>
          {words.apply}
        </Button>
      </div>
    </Sheet>
  );
}

/**
 * A filter for a range of days. The trigger shows the preset or the range, and the panel holds the
 * presets, the two typed ends and a calendar. Only Apply writes: Cancel, Escape and a press outside
 * keep the old range. Under 640 px the panel is a bottom sheet with one month.
 */
export function DateRangeFilter(props: DateRangeFilterProps): JSX.Element {
  const k = useKitClass('date-range-filter');
  const wide = useMinWidth(TWO_MONTHS_FROM);
  const part = bindDateRange(props);
  const { m, read } = part;
  let root: HTMLDivElement | undefined;
  const leave = (act: () => void): void => {
    act();
    root?.querySelector<HTMLElement>('[aria-haspopup="dialog"]')?.focus();
  };
  return (
    <div ref={root} class={cx(k('root'), props.class)}>
      <Show
        when={wide()}
        fallback={
          <>
            <button type="button" class={k('trigger')} aria-haspopup="dialog" aria-expanded={read(() => m.state().open) ? 'true' : 'false'} onClick={() => m.setOpen(true)}>
              <Face part={part} />
            </button>
            <NarrowPanel part={part} />
          </>
        }
      >
        <Popover title={props.label} triggerClass={k('trigger')} label={<Face part={part} />} open={read(() => m.state().open)} onOpenChange={(next) => m.setOpen(next)}>
          {() => <WidePanel part={part} onCancel={() => leave(() => m.setOpen(false))} onApply={() => leave(() => m.apply())} />}
        </Popover>
      </Show>
    </div>
  );
}
