/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { relativeTime, timeOf } from '../../services/kit-rules.mts';
import { exactTime } from '../../services/timeline-days.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { Tooltip } from './tooltip.tsx';
import '../../services/kit-css/relative-time.css';

export interface RelativeTimeProps {
  /** An ISO time, a `Date` or milliseconds. */
  at: string | number | Date;
  /** The clock in milliseconds. Default: the request time of the page until mount, then `Date.now`. */
  now?: () => number;
  /** Writes the text again on this interval. All texts of one interval share one timer. Default 60 s. 0 turns it off. */
  tickMs?: number;
  /** Default: the locale of the nearest `FactsProvider`. */
  locale?: string;
  className?: string;
}

/** "5 minutes ago" in a `time` element. The exact time is its tooltip and its `dateTime`. */
export function RelativeTime({ at, now, tickMs, locale, className }: RelativeTimeProps): ReactNode {
  const k = useKitClass('relative-time');
  const current = useNow({ tickMs: tickMs ?? 60_000, ...(now === undefined ? {} : { clock: now }) });
  const timeZone = useTimeZone();
  const pageLocale = useLocale();
  const lang = locale ?? pageLocale;
  const ms = timeOf(at);
  if (Number.isNaN(ms)) return null;
  const date = new Date(ms);
  return (
    <Tooltip content={exactTime(date, { timeZone, locale: lang })}>
      {(trigger) => (
        <time {...trigger} className={cx(k('root'), className)} dateTime={date.toISOString()}>
          {relativeTime(ms, current, lang)}
        </time>
      )}
    </Tooltip>
  );
}
