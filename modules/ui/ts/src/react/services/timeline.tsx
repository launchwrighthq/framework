/** @jsxImportSource react */
import { type ReactNode, useId } from 'react';
import { type StatusTone, timeOf } from '../../services/kit-rules.mts';
import { clockTime, exactTime, groupByDay } from '../../services/timeline-days.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { Tooltip } from './tooltip.tsx';
import '../../services/kit-css/timeline.css';

export interface TimelineEvent {
  id: string;
  /** An ISO time, a `Date` or milliseconds. */
  at: string | number | Date;
  title: ReactNode;
  body?: ReactNode;
  tone?: StatusTone;
  /** A badge after the title. */
  badge?: ReactNode;
  /** A short fact at the end of the row, for example a duration. */
  aside?: ReactNode;
  /** Marks the row that the page points at. */
  focused?: boolean | undefined;
  /** Makes the row a button, for example to open the event. */
  onOpen?: (() => void) | undefined;
}

export interface TimelineProps {
  events: readonly TimelineEvent[];
  /** The name of the list for assistive technology. */
  label: string;
  /** `day` puts the events of one calendar day under one head. Absent: one flat list. */
  groupBy?: 'day' | undefined;
  /** Writes the time of an event. Default: the date and time of the page, or the hour and minute under a day head. */
  formatTime?: (at: Date) => string;
  /** Default: the locale of the nearest `FactsProvider`. */
  locale?: string;
  className?: string;
}

/** One event. The exact time shows in a tooltip over its time. */
function Row({ event, write, exact }: { event: TimelineEvent; write: (at: Date) => string; exact: (at: Date) => string }): ReactNode {
  const k = useKitClass('timeline');
  const at = new Date(timeOf(event.at));
  const { onOpen } = event;
  return (
    <li className={k('item', event.tone ?? 'neutral')}>
      <span className={k('marker')} aria-hidden="true" />
      <div className={k('row', event.focused && 'focused')} aria-current={event.focused ? 'true' : undefined}>
        <Tooltip content={exact(at)}>
          {(trigger) => (
            <time {...trigger} className={k('time')} dateTime={at.toISOString()}>
              {write(at)}
            </time>
          )}
        </Tooltip>
        <div className={k('title')}>
          {onOpen ? (
            <button type="button" className={k('open')} onClick={() => onOpen()}>
              {event.title}
            </button>
          ) : (
            event.title
          )}
          {event.badge ? <span className={k('badge')}>{event.badge}</span> : null}
        </div>
        {event.aside ? <span className={k('aside')}>{event.aside}</span> : null}
        {event.body ? <div className={k('body')}>{event.body}</div> : null}
      </div>
    </li>
  );
}

/** A list of events in the order given, each with its time, a title, a body and a tone marker. */
export function Timeline({ events, label, groupBy, formatTime, locale, className }: TimelineProps): ReactNode {
  const k = useKitClass('timeline');
  const id = useId();
  const now = useNow({ tickMs: 60_000 });
  const timeZone = useTimeZone();
  const pageLocale = useLocale();
  const style = { timeZone, locale: locale ?? pageLocale };
  const exact = (at: Date): string => exactTime(at, style);
  if (groupBy !== 'day') {
    const write = formatTime ?? ((at: Date) => at.toLocaleString(style.locale, { timeZone }));
    return (
      <ol className={cx(k('root'), className)} aria-label={label}>
        {events.map((event) => (
          <Row key={event.id} event={event} write={write} exact={exact} />
        ))}
      </ol>
    );
  }
  const write = formatTime ?? ((at: Date) => clockTime(at, style));
  return (
    <section className={cx(k('root', 'days'), className)} aria-label={label}>
      {groupByDay(events, now, style).map((day, i) => (
        <div key={day.events[0]?.id} className={k('day')}>
          <span id={`${id}-day-${i}`} className={k('day-label')}>
            {day.label}
          </span>
          <ol className={k('list')} aria-labelledby={`${id}-day-${i}`}>
            {day.events.map((event) => (
              <Row key={event.id} event={event} write={write} exact={exact} />
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
