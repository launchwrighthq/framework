/** @jsxImportSource solid-js */
// The content parts of the Solid kit: page header, empty state, timeline, stat card, status
// badge, alert, relative time, code panel and spinner.
import CircleExclamationPoint from 'lucide-solid/icons/circle-exclamation-point';
import CircleCheck from 'lucide-solid/icons/circle-check';
import Info from 'lucide-solid/icons/info';
import TriangleExclamationPoint from 'lucide-solid/icons/triangle-exclamation-point';
import { createUniqueId, For, Show, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { relativeTime, type StatusTone, timeOf } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { CopyButton } from './inputs.tsx';
import '../../services/kit-css/content.css';

export interface PageHeaderProps {
  title: JSX.Element;
  description?: JSX.Element;
  /** A breadcrumb above the title. */
  breadcrumb?: JSX.Element;
  /** Controls on the right, for example the main action of the page. */
  actions?: JSX.Element;
  class?: string;
}

/** The top of a page: the `h1`, a line under it and the actions of the page. */
export function PageHeader(props: PageHeaderProps): JSX.Element {
  const k = useKitClass('page-header');
  return (
    <header class={cx(k('root'), props.class)}>
      <div class={k('titles')}>
        {props.breadcrumb}
        <h1 class={k('title')}>{props.title}</h1>
        <Show when={props.description}>
          <p class={k('description')}>{props.description}</p>
        </Show>
      </div>
      <Show when={props.actions}>
        <div class={k('actions')}>{props.actions}</div>
      </Show>
    </header>
  );
}

export interface EmptyStateProps {
  /** A picture above the title, for example a lucide icon. The kit hides it from assistive technology. */
  icon?: JSX.Element;
  title: JSX.Element;
  description?: JSX.Element;
  /** A next step, for example "Clear the filters". */
  actions?: JSX.Element;
  class?: string;
}

/** What a list or a page shows when it has nothing: a title, a reason and a next step. */
export function EmptyState(props: EmptyStateProps): JSX.Element {
  const k = useKitClass('empty-state');
  return (
    <div class={cx(k('root'), props.class)} role="status">
      <Show when={props.icon}>
        <span class={k('icon')} aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <p class={k('title')}>{props.title}</p>
      <Show when={props.description}>
        <p class={k('description')}>{props.description}</p>
      </Show>
      <Show when={props.actions}>
        <div class={k('actions')}>{props.actions}</div>
      </Show>
    </div>
  );
}

export interface TimelineEvent {
  id: string;
  /** An ISO time, a `Date` or milliseconds. */
  at: string | number | Date;
  title: JSX.Element;
  body?: JSX.Element;
  tone?: StatusTone;
}

export interface TimelineProps {
  events: readonly TimelineEvent[];
  /** The name of the list for assistive technology. */
  label: string;
  /** Writes the time of an event. Default: the date and time in the locale and the time zone of the page. */
  formatTime?: (at: Date) => string;
  /** Default: the locale of the nearest `FactsProvider`. */
  locale?: string;
  class?: string;
}

/** A list of events in the order given, each with its time, a title, a body and a tone marker. */
export function Timeline(props: TimelineProps): JSX.Element {
  const k = useKitClass('timeline');
  const zone = useTimeZone();
  const pageLocale = useLocale();
  const write = (at: Date): string => (props.formatTime ?? ((d: Date) => d.toLocaleString(props.locale ?? pageLocale, { timeZone: zone() })))(at);
  return (
    <ol class={cx(k('root'), props.class)} aria-label={props.label}>
      <For each={props.events}>
        {(event) => {
          const at = new Date(timeOf(event.at));
          return (
            <li class={k('item', event.tone ?? 'neutral')}>
              <span class={k('marker')} aria-hidden="true" />
              <time class={k('time')} dateTime={at.toISOString()}>
                {write(at)}
              </time>
              <p class={k('title')}>{event.title}</p>
              <Show when={event.body}>
                <div class={k('body')}>{event.body}</div>
              </Show>
            </li>
          );
        }}
      </For>
    </ol>
  );
}

export interface StatCardProps {
  label: string;
  value: JSX.Element;
  /** A line under the value. */
  hint?: JSX.Element;
  /** Level with the label on the right: a comparison or a small control. */
  corner?: JSX.Element;
  /** A glyph in a tinted tile on the right of the card. */
  icon?: JSX.Element;
  /** The value is still out: a skeleton takes its place and the card is `aria-busy`. */
  loading?: boolean;
  class?: string;
}

/** One figure with its label: a dashboard tile. */
export function StatCard(props: StatCardProps): JSX.Element {
  const k = useKitClass('stat-card');
  const id = createUniqueId();
  return (
    <section class={cx(k('root'), props.class)} aria-labelledby={`${id}-label`} aria-busy={props.loading ? 'true' : undefined}>
      <span id={`${id}-label`} class={k('label')}>
        {props.label}
      </span>
      <Show when={props.corner}>
        <span class={k('corner')}>{props.corner}</span>
      </Show>
      <Show when={props.icon}>
        <span class={k('icon')} aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <Show when={!props.loading} fallback={<span class="lw-skeleton lw-skeleton--text" aria-hidden="true" />}>
        <span class={k('value')}>{props.value}</span>
      </Show>
      <Show when={props.hint}>
        <span class={k('hint')}>{props.hint}</span>
      </Show>
    </section>
  );
}

export interface StatusBadgeProps {
  tone: StatusTone;
  children: JSX.Element;
  class?: string;
}

/** A state word with a coloured dot, for example "Active" or "Failed". The word carries the meaning, not the colour. */
export function StatusBadge(props: StatusBadgeProps): JSX.Element {
  const k = useKitClass('status-badge');
  return (
    <span class={cx(k('root', props.tone), props.class)} data-tone={props.tone}>
      <span class={k('dot')} aria-hidden="true" />
      {props.children}
    </span>
  );
}

export interface AlertProps {
  tone?: StatusTone;
  title?: JSX.Element;
  children?: JSX.Element;
  /** A control on the right, for example "Retry". */
  action?: JSX.Element;
  class?: string;
}

const ALERT_ICONS = { neutral: Info, info: Info, success: CircleCheck, warning: TriangleExclamationPoint, error: CircleExclamationPoint } as const;

/** A banner in the page flow. An `error` or `warning` banner is an `alert`, another one a polite `status`. */
export function Alert(props: AlertProps): JSX.Element {
  const k = useKitClass('alert');
  const tone = () => props.tone ?? 'info';
  return (
    <div class={cx(k('root', tone()), props.class)} role={tone() === 'error' || tone() === 'warning' ? 'alert' : 'status'}>
      <Dynamic component={ALERT_ICONS[tone()]} class={k('icon')} aria-hidden="true" />
      <Show when={props.title}>
        <p class={k('title')}>{props.title}</p>
      </Show>
      <Show when={props.children}>
        <div class={k('body')}>{props.children}</div>
      </Show>
      <Show when={props.action}>
        <div class={k('action')}>{props.action}</div>
      </Show>
    </div>
  );
}

export interface RelativeTimeProps {
  /** An ISO time, a `Date` or milliseconds. */
  at: string | number | Date;
  /** The clock in milliseconds. Default: the request time of the page until mount, then `Date.now`. */
  now?: () => number;
  /** Writes the text again on this interval. Default 30 s. 0 turns it off. */
  tickMs?: number;
  /** Default: the locale of the nearest `FactsProvider`. */
  locale?: string;
  class?: string;
}

/** "5 minutes ago" in a `time` element. The exact time is its `title` and `dateTime`. */
export function RelativeTime(props: RelativeTimeProps): JSX.Element {
  const k = useKitClass('relative-time');
  const current = useNow({ ...(props.tickMs === undefined ? {} : { tickMs: props.tickMs }), ...(props.now === undefined ? {} : { clock: props.now }) });
  const zone = useTimeZone();
  const pageLocale = useLocale();
  const locale = (): string | undefined => props.locale ?? pageLocale;
  const ms = () => timeOf(props.at);
  return (
    <Show when={!Number.isNaN(ms())}>
      <time class={cx(k('root'), props.class)} dateTime={new Date(ms()).toISOString()} title={new Date(ms()).toLocaleString(locale(), { timeZone: zone() })}>
        {relativeTime(ms(), current(), locale())}
      </time>
    </Show>
  );
}

export interface CodePanelProps {
  code: string;
  /** The name of the block, for example `curl` or `JSON`. */
  label: string;
  copyLabel?: string;
  copiedLabel?: string;
  class?: string;
}

/** A block of code with its name and a copy button. */
export function CodePanel(props: CodePanelProps): JSX.Element {
  const k = useKitClass('code-panel');
  const id = createUniqueId();
  return (
    <figure class={cx(k('root'), props.class)} aria-labelledby={`${id}-label`}>
      <figcaption class={k('header')}>
        <span id={`${id}-label`} class={k('label')}>
          {props.label}
        </span>
        <CopyButton text={props.code} label={props.copyLabel} copiedLabel={props.copiedLabel} />
      </figcaption>
      <pre class={k('code')}>
        <code>{props.code}</code>
      </pre>
    </figure>
  );
}

/** A busy indicator with an accessible name. */
export function Spinner(props: { label?: string; class?: string }): JSX.Element {
  const k = useKitClass('spinner');
  return <span class={cx(k('root'), props.class)} role="status" aria-label={props.label ?? 'Loading'} />;
}
