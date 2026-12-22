/** @jsxImportSource solid-js */
import CalendarIcon from 'lucide-solid/icons/calendar';
import CircleExclamationPoint from 'lucide-solid/icons/circle-exclamation-point';
import Clock from 'lucide-solid/icons/clock';
import { createEffect, createUniqueId, on, Show, type JSX } from 'solid-js';
import type { CalendarDay } from '../../services/calendar-days.mts';
import { dateShape, faultText } from '../../services/date-text.mts';
import { DateInputMachine, HOUR_STEP, MINUTE_STEP, TimePartMachine, type TimePartProps } from '../../services/machines/date-input.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { zoneCity } from '../../services/zoned-days.mts';
import { Button } from './button.tsx';
import { Calendar } from './calendar.tsx';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useLocale, useTimeZone } from './facts.tsx';
import { bindKitMachine } from './machine.mts';
import { Popover } from './popover.tsx';
import '../../services/kit-css/date-input.css';

export interface DateInputProps {
  label: string;
  /** A day `YYYY-MM-DD`, or with `withTime` a UTC instant in ISO form. Null is no date. */
  value: string | null;
  /** Null for an empty field and for a text that is no allowed date. */
  onChange: (value: string | null) => void;
  /** Adds the hour and the minute, on the clock of `timeZone`. */
  withTime?: boolean | undefined;
  /** The first and the last allowed day, as `YYYY-MM-DD`. */
  min?: CalendarDay | undefined;
  max?: CalendarDay | undefined;
  hint?: string | undefined;
  /** An error message. A fault of the typed text shows in its place. */
  error?: string | undefined;
  /** Default: the shape of the locale, such as `DD.MM.YYYY`. */
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  /** The zone of the time and of today. Default: the zone of the page. */
  timeZone?: string | undefined;
  /** Default: the locale of the page. */
  locale?: string | undefined;
  id?: string | undefined;
  class?: string | undefined;
}

function TimePart(props: TimePartProps & { label: string }): JSX.Element {
  const k = useKitClass('date-input');
  const m = new TimePartMachine(() => props);
  const state = bindKitMachine(m);
  const text = (): string => {
    state();
    return m.text();
  };
  return (
    <input
      type="text"
      role="spinbutton"
      inputMode="numeric"
      autocomplete="off"
      class={k('part')}
      aria-label={props.label}
      aria-valuenow={props.value}
      aria-valuemin={0}
      aria-valuemax={props.count - 1}
      value={text()}
      onInput={(event) => {
        m.type(event.currentTarget.value);
        // A refused character changes no state, so the field takes the machine text by hand.
        event.currentTarget.value = m.text();
      }}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => m.commit()}
      onKeyDown={(event) => applyKey(event, m.press(event))}
    />
  );
}

/** The time row under the month, with the city of the zone. */
function TimeRow(props: { m: DateInputMachine; minutes: number; zone: string; onDone: () => void }): JSX.Element {
  const k = useKitClass('date-input');
  const words = useKitText();
  const hour = (): number => Math.floor(props.minutes / 60);
  const minute = (): number => props.minutes % 60;
  return (
    <div class={k('time')}>
      <Clock aria-hidden="true" />
      <TimePart label={words.hour} value={hour()} count={24} step={HOUR_STEP} onValue={(next) => props.m.setMinutes(next * 60 + minute())} />
      <span aria-hidden="true">:</span>
      <TimePart label={words.minute} value={minute()} count={60} step={MINUTE_STEP} onValue={(next) => props.m.setMinutes(hour() * 60 + next)} />
      <span class={k('zone')} title={props.zone}>
        {zoneCity(props.zone)}
      </span>
      <Button variant="ghost" size="sm" onClick={() => props.onDone()}>
        {words.done}
      </Button>
    </div>
  );
}

interface PickerProps {
  m: DateInputMachine;
  /** Reads the machine again on each change of its state. */
  read: <T>(from: (m: DateInputMachine) => T) => T;
  field: DateInputProps;
  zone: string;
  locale: string | undefined;
  /** Closes the panel and gives the focus to the field. */
  onDone: () => void;
}

/** The calendar button of the field and its panel. */
function Picker(props: PickerProps): JSX.Element {
  const k = useKitClass('date-input');
  const words = useKitText();
  const pick = (day: CalendarDay): void => {
    props.m.pick(day);
    if (!props.field.withTime) props.onDone();
  };
  const face = (
    <>
      <CalendarIcon aria-hidden="true" />
      <span class={k('name')}>{`${words.openCalendar}, ${props.field.label}`}</span>
    </>
  );
  return (
    <Popover align="end" class={k('picker')} triggerClass={k('open')} title={props.field.label} label={face} open={props.read((m) => m.state().open)} onOpenChange={(open) => props.m.setOpen(open)}>
      {() => (
        <>
          <Calendar
            autoFocus
            label={props.field.label}
            value={props.read((m) => m.day())}
            onChange={pick}
            min={props.field.min}
            max={props.field.max}
            timeZone={props.zone}
            locale={props.locale}
          />
          <Show when={props.field.withTime}>
            <TimeRow m={props.m} minutes={props.read((m) => m.minutes())} zone={props.zone} onDone={() => props.onDone()} />
          </Show>
        </>
      )}
    </Popover>
  );
}

function Message(props: { id: string; error: string | undefined; hint: string | undefined }): JSX.Element {
  const k = useKitClass('date-input');
  return (
    <Show
      when={props.error}
      fallback={
        <Show when={props.hint}>
          <p id={`${props.id}-hint`} class={k('hint')}>
            {props.hint}
          </p>
        </Show>
      }
    >
      <p id={`${props.id}-error`} class={k('error')} role="alert">
        <CircleExclamationPoint aria-hidden="true" />
        <span>{props.error}</span>
      </p>
    </Show>
  );
}

/** The machine on the props, the zone and the locale, and the error to show. */
function bindDateInput(props: DateInputProps) {
  const words = useKitText();
  const pageZone = useTimeZone();
  const pageLocale = useLocale();
  const zone = (): string => props.timeZone ?? pageZone();
  const locale = (): string | undefined => props.locale ?? pageLocale;
  const m = new DateInputMachine(() => ({
    value: props.value,
    onChange: (value) => props.onChange(value),
    withTime: props.withTime,
    min: props.min,
    max: props.max,
    timeZone: zone(),
    locale: locale(),
  }));
  const state = bindKitMachine(m);
  createEffect(
    on(
      () => props.value,
      (value) => m.follow(value),
      { defer: true },
    ),
  );
  const read = <T,>(from: (machine: DateInputMachine) => T): T => {
    state();
    return from(m);
  };
  const error = (): string | undefined => {
    const { fault } = state();
    return fault === null ? props.error : faultText(fault, words, locale());
  };
  return { m, read, zone, locale, error };
}

/**
 * A text field for a date. It reads a typed date in the shape of the locale on blur and on Enter,
 * and its button or Arrow Down opens a calendar. A text that is no allowed date names its fault.
 */
export function DateInput(props: DateInputProps): JSX.Element {
  const k = useKitClass('date-input');
  const auto = createUniqueId();
  const id = (): string => props.id ?? auto;
  const { m, read, zone, locale, error } = bindDateInput(props);
  let field: HTMLInputElement | undefined;
  const done = (): void => {
    m.setOpen(false);
    field?.focus();
  };
  return (
    <div class={cx(k('root'), props.class)}>
      <label class={k('label')} for={id()}>
        {props.label}
      </label>
      <div class={k('control', error() ? 'invalid' : null, props.disabled && 'disabled')}>
        <input
          ref={field}
          id={id()}
          type="text"
          autocomplete="off"
          class={k('field')}
          placeholder={props.placeholder ?? `${dateShape(locale())}${props.withTime ? ' HH:MM' : ''}`}
          disabled={props.disabled}
          required={props.required}
          aria-invalid={error() ? 'true' : undefined}
          aria-describedby={error() ? `${id()}-error` : props.hint ? `${id()}-hint` : undefined}
          value={read(() => m.text())}
          onInput={(event) => m.type(event.currentTarget.value)}
          onBlur={() => m.commit()}
          onKeyDown={(event) => applyKey(event, m.press(event))}
        />
        <Show when={!props.disabled} fallback={<CalendarIcon class={k('icon')} aria-hidden="true" />}>
          <Picker m={m} read={read} field={props} zone={zone()} locale={locale()} onDone={done} />
        </Show>
      </div>
      <Message id={id()} error={error()} hint={props.hint} />
    </div>
  );
}
