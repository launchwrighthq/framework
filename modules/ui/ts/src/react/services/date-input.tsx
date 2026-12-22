/** @jsxImportSource react */
import CalendarIcon from 'lucide-react/icons/calendar';
import CircleExclamationPoint from 'lucide-react/icons/circle-exclamation-point';
import Clock from 'lucide-react/icons/clock';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import type { CalendarDay } from '../../services/calendar-days.mts';
import { dateShape, faultText } from '../../services/date-text.mts';
import { DateInputMachine, HOUR_STEP, MINUTE_STEP, TimePartMachine } from '../../services/machines/date-input.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { zoneCity } from '../../services/zoned-days.mts';
import { Button } from './button.tsx';
import { Calendar } from './calendar.tsx';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useLocale, useTimeZone } from './facts.tsx';
import { useKitMachine } from './machine.mts';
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
  className?: string | undefined;
}

function TimePart({ label, ...part }: { label: string; value: number; count: number; step: number; onValue: (value: number) => void }): ReactNode {
  const k = useKitClass('date-input');
  const m = useKitMachine(part, (p) => new TimePartMachine(p));
  return (
    <input
      type="text"
      role="spinbutton"
      inputMode="numeric"
      autoComplete="off"
      className={k('part')}
      aria-label={label}
      aria-valuenow={part.value}
      aria-valuemin={0}
      aria-valuemax={part.count - 1}
      value={m.text()}
      onChange={(event) => m.type(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => m.commit()}
      onKeyDown={(event) => applyKey(event, m.press(event))}
    />
  );
}

/** The time row under the month, with the city of the zone. */
function TimeRow({ m, zone, onDone }: { m: DateInputMachine; zone: string; onDone: () => void }): ReactNode {
  const k = useKitClass('date-input');
  const words = useKitText();
  const minutes = m.minutes();
  const hour = Math.floor(minutes / 60);
  return (
    <div className={k('time')}>
      <Clock aria-hidden="true" />
      <TimePart label={words.hour} value={hour} count={24} step={HOUR_STEP} onValue={(next) => m.setMinutes(next * 60 + (minutes % 60))} />
      <span aria-hidden="true">:</span>
      <TimePart label={words.minute} value={minutes % 60} count={60} step={MINUTE_STEP} onValue={(next) => m.setMinutes(hour * 60 + next)} />
      <span className={k('zone')} title={zone}>
        {zoneCity(zone)}
      </span>
      <Button variant="ghost" size="sm" onClick={onDone}>
        {words.done}
      </Button>
    </div>
  );
}

interface PickerProps {
  m: DateInputMachine;
  props: DateInputProps;
  zone: string;
  locale: string | undefined;
  /** Closes the panel and gives the focus to the field. */
  onDone: () => void;
}

/** The calendar button of the field and its panel. */
function Picker({ m, props, zone, locale, onDone }: PickerProps): ReactNode {
  const k = useKitClass('date-input');
  const words = useKitText();
  const pick = (day: CalendarDay): void => {
    m.pick(day);
    if (!props.withTime) onDone();
  };
  const face = (
    <>
      <CalendarIcon aria-hidden="true" />
      <span className={k('name')}>{`${words.openCalendar}, ${props.label}`}</span>
    </>
  );
  return (
    <Popover align="end" className={k('picker')} triggerClassName={k('open')} title={props.label} label={face} open={m.state().open} onOpenChange={(open) => m.setOpen(open)}>
      <Calendar autoFocus label={props.label} value={m.day()} onChange={pick} min={props.min} max={props.max} timeZone={zone} locale={locale} />
      {props.withTime ? <TimeRow m={m} zone={zone} onDone={onDone} /> : null}
    </Popover>
  );
}

function Message({ id, error, hint }: { id: string; error: string | undefined; hint: string | undefined }): ReactNode {
  const k = useKitClass('date-input');
  if (error) {
    return (
      <p id={`${id}-error`} className={k('error')} role="alert">
        <CircleExclamationPoint aria-hidden="true" />
        <span>{error}</span>
      </p>
    );
  }
  return hint ? (
    <p id={`${id}-hint`} className={k('hint')}>
      {hint}
    </p>
  ) : null;
}

/**
 * A text field for a date. It reads a typed date in the shape of the locale on blur and on Enter,
 * and its button or Arrow Down opens a calendar. A text that is no allowed date names its fault.
 */
export function DateInput(props: DateInputProps): ReactNode {
  const { label, value, onChange, withTime, min, max, hint, disabled } = props;
  const k = useKitClass('date-input');
  const words = useKitText();
  const auto = useId();
  const id = props.id ?? auto;
  const pageZone = useTimeZone();
  const pageLocale = useLocale();
  const zone = props.timeZone ?? pageZone;
  const locale = props.locale ?? pageLocale;
  const field = useRef<HTMLInputElement>(null);
  const m = useKitMachine({ value, onChange, withTime, min, max, timeZone: zone, locale }, (p) => new DateInputMachine(p));
  useEffect(() => m.follow(value), [m, value]);
  const { fault } = m.state();
  const error = fault === null ? props.error : faultText(fault, words, locale);
  const done = (): void => {
    m.setOpen(false);
    field.current?.focus();
  };
  return (
    <div className={cx(k('root'), props.className)}>
      <label className={k('label')} htmlFor={id}>
        {label}
      </label>
      <div className={k('control', error ? 'invalid' : null, disabled && 'disabled')}>
        <input
          ref={field}
          id={id}
          type="text"
          autoComplete="off"
          className={k('field')}
          placeholder={props.placeholder ?? `${dateShape(locale)}${withTime ? ' HH:MM' : ''}`}
          disabled={disabled}
          required={props.required}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          value={m.text()}
          onChange={(event) => m.type(event.target.value)}
          onBlur={() => m.commit()}
          onKeyDown={(event) => applyKey(event, m.press(event))}
        />
        {disabled ? <CalendarIcon className={k('icon')} aria-hidden="true" /> : <Picker m={m} props={props} zone={zone} locale={locale} onDone={done} />}
      </div>
      <Message id={id} error={error} hint={hint} />
    </div>
  );
}
