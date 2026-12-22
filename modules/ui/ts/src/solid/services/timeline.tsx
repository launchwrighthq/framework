/** @jsxImportSource solid-js */
import { createMemo, createUniqueId, For, Show, type JSX } from 'solid-js';
import { type StatusTone, timeOf } from '../../services/kit-rules.mts';
import { clockTime, exactTime, groupByDay, type TimeStyle } from '../../services/timeline-days.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { Tooltip } from './tooltip.tsx';
import '../../services/kit-css/timeline.css';

export interface TimelineEvent {
  id: string;
  /** An ISO time, a `Date` or milliseconds. */
  at: string | number | Date;
  title: JSX.Element;
  body?: JSX.Element;
  tone?: StatusTone;
  /** A badge after the title. */
  badge?: JSX.Element;
  /** A short fact at the end of the row, for example a duration. */
  aside?: JSX.Element;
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
  class?: string;
}

/** One event. The exact time shows in a tooltip over its time. */
function Row(props: { event: TimelineEvent; write: (at: Date) => string; exact: (at: Date) => string }): JSX.Element {
  const k = useKitClass('timeline');
  const at = (): Date => new Date(timeOf(props.event.at));
  return (
    <li class={k('item', props.event.tone ?? 'neutral')}>
      <span class={k('marker')} aria-hidden="true" />
      <div class={k('row', props.event.focused && 'focused')} aria-current={props.event.focused ? 'true' : undefined}>
        <Tooltip content={props.exact(at())}>
          {(trigger) => (
            <time {...trigger} class={k('time')} dateTime={at().toISOString()}>
              {props.write(at())}
            </time>
          )}
        </Tooltip>
        <div class={k('title')}>
          <Show when={props.event.onOpen} fallback={props.event.title}>
            <button type="button" class={k('open')} onClick={() => props.event.onOpen?.()}>
              {props.event.title}
            </button>
          </Show>
          <Show when={props.event.badge}>
            <span class={k('badge')}>{props.event.badge}</span>
          </Show>
        </div>
        <Show when={props.event.aside}>
          <span class={k('aside')}>{props.event.aside}</span>
        </Show>
        <Show when={props.event.body}>
          <div class={k('body')}>{props.event.body}</div>
        </Show>
      </div>
    </li>
  );
}

/** A list of events in the order given, each with its time, a title, a body and a tone marker. */
export function Timeline(props: TimelineProps): JSX.Element {
  const k = useKitClass('timeline');
  const id = createUniqueId();
  const now = useNow({ tickMs: 60_000 });
  const zone = useTimeZone();
  const pageLocale = useLocale();
  const style = (): TimeStyle => ({ timeZone: zone(), locale: props.locale ?? pageLocale });
  const exact = (at: Date): string => exactTime(at, style());
  const full = (at: Date): string => (props.formatTime ? props.formatTime(at) : at.toLocaleString(style().locale, { timeZone: zone() }));
  const clock = (at: Date): string => (props.formatTime ? props.formatTime(at) : clockTime(at, style()));
  const days = createMemo(() => (props.groupBy === 'day' ? groupByDay(props.events, now(), style()) : []));
  return (
    <Show
      when={props.groupBy === 'day'}
      fallback={
        <ol class={cx(k('root'), props.class)} aria-label={props.label}>
          <For each={props.events}>{(event) => <Row event={event} write={full} exact={exact} />}</For>
        </ol>
      }
    >
      <section class={cx(k('root', 'days'), props.class)} aria-label={props.label}>
        <For each={days()}>
          {(day, i) => (
            <div class={k('day')}>
              <span id={`${id}-day-${i()}`} class={k('day-label')}>
                {day.label}
              </span>
              <ol class={k('list')} aria-labelledby={`${id}-day-${i()}`}>
                <For each={day.events}>{(event) => <Row event={event} write={clock} exact={exact} />}</For>
              </ol>
            </div>
          )}
        </For>
      </section>
    </Show>
  );
}
