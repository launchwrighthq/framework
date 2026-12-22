/** @jsxImportSource react */
import CalendarDays from 'lucide-react/icons/calendar-days';
import ChevronDown from 'lucide-react/icons/chevron-down';
import Globe from 'lucide-react/icons/globe';
import { type ReactNode, useId, useRef } from 'react';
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
import { useKitMachine } from './machine.mts';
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
  className?: string | undefined;
}

/** What each part of the filter reads. */
interface PartProps {
  m: DateRangeMachine;
  props: DateRangeFilterProps;
  zone: string;
  /** True when the browser is in another zone. */
  foreign: boolean;
  locale: string | undefined;
}

function Face({ m, props, zone, foreign }: PartProps): ReactNode {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const text = m.label(words);
  return (
    <>
      <CalendarDays aria-hidden="true" />
      <span className={k('name')}>{`${props.label}: `}</span>
      <span className={k('value', text === null && 'empty')}>{text ?? props.placeholder ?? words.anyDate}</span>
      {foreign ? (
        <span className={k('zone')} title={zone}>
          {zoneCity(zone)}
        </span>
      ) : null}
      <ChevronDown aria-hidden="true" />
    </>
  );
}

function Presets({ m, props }: PartProps): ReactNode {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const { preset } = m.state();
  return (
    <div className={k('presets')} role="group" aria-label={words.rangePresets}>
      {props.presets.map(({ id, label }) => (
        <button key={id} type="button" className={k('preset')} aria-pressed={preset === id} onClick={() => m.choosePreset(id)}>
          {label}
        </button>
      ))}
      <button type="button" className={k('preset', 'custom')} aria-pressed={m.custom()} onClick={() => m.choosePreset(CUSTOM_RANGE)}>
        {words.customRange}
      </button>
    </div>
  );
}

function End({ m, end, name, errorId }: { m: DateRangeMachine; end: RangeEnd; name: string; errorId: string }): ReactNode {
  const k = useKitClass('date-range-filter');
  const wrong = m.state()[end].fault !== null;
  return (
    <input
      type="text"
      autoComplete="off"
      className={k('end')}
      aria-label={name}
      aria-invalid={wrong || undefined}
      aria-describedby={wrong ? errorId : undefined}
      value={m.text(end)}
      onChange={(event) => m.type(end, event.target.value)}
      onBlur={() => m.commit(end)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        m.commit(end);
      }}
    />
  );
}

/** The two typed ends, with the count of days or the fault at the right. */
function Ends({ m, locale }: PartProps): ReactNode {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const errorId = useId();
  const fault = m.fault();
  const { span } = m.state();
  return (
    <div className={k('ends')}>
      <End m={m} end="first" name={words.rangeFrom} errorId={errorId} />
      <span aria-hidden="true">{words.rangeJoin}</span>
      <End m={m} end="last" name={words.rangeTo} errorId={errorId} />
      {fault === null ? (
        <span className={k('count')}>{span === null ? '' : words.dayCount(spanLength(span))}</span>
      ) : (
        <span id={errorId} className={k('error')} role="alert">
          {faultText(fault, words, locale)}
        </span>
      )}
    </div>
  );
}

function Days({ m, props, zone, locale, wide }: PartProps & { wide: boolean }): ReactNode {
  return (
    <Calendar
      mode="range"
      autoFocus={wide}
      months={wide ? 2 : 1}
      label={props.label}
      value={m.state().span}
      onChange={(span) => m.pick(span)}
      min={props.min}
      max={props.max}
      timeZone={zone}
      locale={locale}
    />
  );
}

function ZoneNote({ m, foreign }: PartProps): ReactNode {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  if (!foreign) return null;
  return (
    <p className={k('note')}>
      <Globe aria-hidden="true" />
      {m.zoneText(words)}
    </p>
  );
}

/** The panel from 640 px: the presets on the left, the typed ends over two months on the right. */
function WidePanel({ part, onCancel, onApply }: { part: PartProps; onCancel: () => void; onApply: () => void }): ReactNode {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  return (
    <div className={k('panel')}>
      <Presets {...part} />
      <div className={k('days')}>
        <Ends {...part} />
        <Days {...part} wide />
      </div>
      <div className={k('foot')}>
        <ZoneNote {...part} />
        <div className={k('actions')}>
          <Button variant="ghost" onClick={onCancel}>
            {words.cancel}
          </Button>
          <Button disabled={!part.m.ready()} onClick={onApply}>
            {words.apply}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The panel under 640 px: a bottom sheet with the presets in a select over one month. */
function NarrowPanel({ part }: { part: PartProps }): ReactNode {
  const k = useKitClass('date-range-filter');
  const words = useKitText();
  const { m, props } = part;
  const options = [...props.presets.map(({ id, label }) => ({ value: id, label })), { value: CUSTOM_RANGE, label: words.customRange }];
  return (
    <Sheet open={m.state().open} onClose={() => m.setOpen(false)} side="bottom" title={props.label}>
      <div className={k('sheet')}>
        <Select labelHidden label={words.rangePresets} options={options} value={m.state().preset ?? CUSTOM_RANGE} onChange={(event) => m.choosePreset(event.target.value)} />
        <Days {...part} wide={false} />
        <ZoneNote {...part} />
        <Button disabled={!m.ready()} onClick={() => m.apply()}>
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
export function DateRangeFilter(props: DateRangeFilterProps): ReactNode {
  const { value, onChange, presets, min, max } = props;
  const k = useKitClass('date-range-filter');
  const browserZone = useTimeZone();
  const pageLocale = useLocale();
  const now = useNow();
  const zone = props.timeZone ?? browserZone;
  const locale = props.locale ?? pageLocale;
  const wide = useMinWidth(TWO_MONTHS_FROM);
  const root = useRef<HTMLDivElement>(null);
  const m = useKitMachine({ value, onChange, presets, min, max, timeZone: zone, locale, now }, (p) => new DateRangeMachine(p));
  const part: PartProps = { m, props, zone, foreign: zone !== browserZone, locale };
  const { open } = m.state();
  const leave = (act: () => void): void => {
    act();
    root.current?.querySelector<HTMLElement>('[aria-haspopup="dialog"]')?.focus();
  };
  return (
    <div ref={root} className={cx(k('root'), props.className)}>
      {wide ? (
        <Popover title={props.label} triggerClassName={k('trigger')} label={<Face {...part} />} open={open} onOpenChange={(next) => m.setOpen(next)}>
          <WidePanel part={part} onCancel={() => leave(() => m.setOpen(false))} onApply={() => leave(() => m.apply())} />
        </Popover>
      ) : (
        <>
          <button type="button" className={k('trigger')} aria-haspopup="dialog" aria-expanded={open} onClick={() => m.setOpen(true)}>
            <Face {...part} />
          </button>
          <NarrowPanel part={part} />
        </>
      )}
    </div>
  );
}
