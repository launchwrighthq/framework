/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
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
  class?: string;
}

/** "5 minutes ago" in a `time` element. The exact time is its tooltip and its `dateTime`. */
export function RelativeTime(props: RelativeTimeProps): JSX.Element {
  const k = useKitClass('relative-time');
  const current = useNow({ tickMs: props.tickMs ?? 60_000, ...(props.now === undefined ? {} : { clock: props.now }) });
  const zone = useTimeZone();
  const pageLocale = useLocale();
  const locale = (): string | undefined => props.locale ?? pageLocale;
  const ms = () => timeOf(props.at);
  return (
    <Show when={!Number.isNaN(ms())}>
      <Tooltip content={exactTime(new Date(ms()), { timeZone: zone(), locale: locale() })}>
        {(trigger) => (
          <time {...trigger} class={cx(k('root'), props.class)} dateTime={new Date(ms()).toISOString()}>
            {relativeTime(ms(), current(), locale())}
          </time>
        )}
      </Tooltip>
    </Show>
  );
}
