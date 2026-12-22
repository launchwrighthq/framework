/** @jsxImportSource react */
// The content parts of the React kit: page header, empty state, timeline, stat card, status
// badge, alert, relative time, code panel and spinner.
import { type ReactNode, useId } from 'react';
import CircleExclamationPoint from 'lucide-react/icons/circle-exclamation-point';
import CircleCheck from 'lucide-react/icons/circle-check';
import Info from 'lucide-react/icons/info';
import TriangleExclamationPoint from 'lucide-react/icons/triangle-exclamation-point';
import { relativeTime, type StatusTone, timeOf } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow, useTimeZone } from './facts.tsx';
import { CopyButton } from './inputs.tsx';
import '../../services/kit-css/content.css';

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** A breadcrumb above the title. */
  breadcrumb?: ReactNode;
  /** Controls on the right, for example the main action of the page. */
  actions?: ReactNode;
  className?: string;
}

/** The top of a page: the `h1`, a line under it and the actions of the page. */
export function PageHeader({ title, description, breadcrumb, actions, className }: PageHeaderProps): ReactNode {
  const k = useKitClass('page-header');
  return (
    <header className={cx(k('root'), className)}>
      <div className={k('titles')}>
        {breadcrumb}
        <h1 className={k('title')}>{title}</h1>
        {description ? <p className={k('description')}>{description}</p> : null}
      </div>
      {actions ? <div className={k('actions')}>{actions}</div> : null}
    </header>
  );
}

export interface EmptyStateProps {
  /** A picture above the title, for example a lucide icon. The kit hides it from assistive technology. */
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** A next step, for example "Clear the filters". */
  actions?: ReactNode;
  className?: string;
}

/** What a list or a page shows when it has nothing: a title, a reason and a next step. */
export function EmptyState({ icon, title, description, actions, className }: EmptyStateProps): ReactNode {
  const k = useKitClass('empty-state');
  return (
    <div className={cx(k('root'), className)} role="status">
      {icon ? (
        <span className={k('icon')} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className={k('title')}>{title}</p>
      {description ? <p className={k('description')}>{description}</p> : null}
      {actions ? <div className={k('actions')}>{actions}</div> : null}
    </div>
  );
}

export interface TimelineEvent {
  id: string;
  /** An ISO time, a `Date` or milliseconds. */
  at: string | number | Date;
  title: ReactNode;
  body?: ReactNode;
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
  className?: string;
}

/** A list of events in the order given, each with its time, a title, a body and a tone marker. */
export function Timeline({ events, label, formatTime, locale, className }: TimelineProps): ReactNode {
  const k = useKitClass('timeline');
  const zone = useTimeZone();
  const pageLocale = useLocale();
  const write = formatTime ?? ((at: Date) => at.toLocaleString(locale ?? pageLocale, { timeZone: zone }));
  return (
    <ol className={cx(k('root'), className)} aria-label={label}>
      {events.map((event) => {
        const at = new Date(timeOf(event.at));
        return (
          <li key={event.id} className={k('item', event.tone ?? 'neutral')}>
            <span className={k('marker')} aria-hidden="true" />
            <time className={k('time')} dateTime={at.toISOString()}>
              {write(at)}
            </time>
            <p className={k('title')}>{event.title}</p>
            {event.body ? <div className={k('body')}>{event.body}</div> : null}
          </li>
        );
      })}
    </ol>
  );
}

export interface StatCardProps {
  label: string;
  value: ReactNode;
  /** A line under the value. */
  hint?: ReactNode;
  /** Level with the label on the right: a comparison or a small control. */
  corner?: ReactNode;
  /** A glyph in a tinted tile on the right of the card. */
  icon?: ReactNode;
  /** The value is still out: a skeleton takes its place and the card is `aria-busy`. */
  loading?: boolean;
  className?: string;
}

/** One figure with its label: a dashboard tile. */
export function StatCard({ label, value, hint, corner, icon, loading, className }: StatCardProps): ReactNode {
  const k = useKitClass('stat-card');
  const id = useId();
  return (
    <section className={cx(k('root'), className)} aria-labelledby={`${id}-label`} aria-busy={loading ? 'true' : undefined}>
      <span id={`${id}-label`} className={k('label')}>
        {label}
      </span>
      {corner ? <span className={k('corner')}>{corner}</span> : null}
      {icon ? (
        <span className={k('icon')} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {loading ? <span className="lw-skeleton lw-skeleton--text" aria-hidden="true" /> : <span className={k('value')}>{value}</span>}
      {hint ? <span className={k('hint')}>{hint}</span> : null}
    </section>
  );
}

export interface StatusBadgeProps {
  tone: StatusTone;
  children: ReactNode;
  className?: string;
}

/** A state word with a coloured dot, for example "Active" or "Failed". The word carries the meaning, not the colour. */
export function StatusBadge({ tone, children, className }: StatusBadgeProps): ReactNode {
  const k = useKitClass('status-badge');
  return (
    <span className={cx(k('root', tone), className)} data-tone={tone}>
      <span className={k('dot')} aria-hidden="true" />
      {children}
    </span>
  );
}

export interface AlertProps {
  tone?: StatusTone;
  title?: ReactNode;
  children?: ReactNode;
  /** A control on the right, for example "Retry". */
  action?: ReactNode;
  className?: string;
}

const ALERT_ICONS = { neutral: Info, info: Info, success: CircleCheck, warning: TriangleExclamationPoint, error: CircleExclamationPoint } as const;

/** A banner in the page flow. An `error` or `warning` banner is an `alert`, another one a polite `status`. */
export function Alert({ tone, title, children, action, className }: AlertProps): ReactNode {
  const k = useKitClass('alert');
  const t = tone ?? 'info';
  const Icon = ALERT_ICONS[t];
  return (
    <div className={cx(k('root', t), className)} role={t === 'error' || t === 'warning' ? 'alert' : 'status'}>
      <Icon className={k('icon')} aria-hidden="true" />
      {title ? <p className={k('title')}>{title}</p> : null}
      {children ? <div className={k('body')}>{children}</div> : null}
      {action ? <div className={k('action')}>{action}</div> : null}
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
  className?: string;
}

/** "5 minutes ago" in a `time` element. The exact time is its `title` and `dateTime`. */
export function RelativeTime({ at, now, tickMs, locale, className }: RelativeTimeProps): ReactNode {
  const k = useKitClass('relative-time');
  const current = useNow({ ...(tickMs === undefined ? {} : { tickMs }), ...(now === undefined ? {} : { clock: now }) });
  const zone = useTimeZone();
  const pageLocale = useLocale();
  const lang = locale ?? pageLocale;
  const ms = timeOf(at);
  if (Number.isNaN(ms)) return null;
  const date = new Date(ms);
  return (
    <time className={cx(k('root'), className)} dateTime={date.toISOString()} title={date.toLocaleString(lang, { timeZone: zone })}>
      {relativeTime(ms, current, lang)}
    </time>
  );
}

export interface CodePanelProps {
  code: string;
  /** The name of the block, for example `curl` or `JSON`. */
  label: string;
  copyLabel?: string;
  copiedLabel?: string;
  className?: string;
}

/** A block of code with its name and a copy button. */
export function CodePanel({ code, label, copyLabel, copiedLabel, className }: CodePanelProps): ReactNode {
  const k = useKitClass('code-panel');
  const id = useId();
  return (
    <figure className={cx(k('root'), className)} aria-labelledby={`${id}-label`}>
      <figcaption className={k('header')}>
        <span id={`${id}-label`} className={k('label')}>
          {label}
        </span>
        <CopyButton text={code} {...(copyLabel ? { label: copyLabel } : {})} {...(copiedLabel ? { copiedLabel } : {})} />
      </figcaption>
      <pre className={k('code')}>
        <code>{code}</code>
      </pre>
    </figure>
  );
}

/** A busy indicator with an accessible name. */
export function Spinner({ label, className }: { label?: string; className?: string }): ReactNode {
  const k = useKitClass('spinner');
  return <span className={cx(k('root'), className)} role="status" aria-label={label ?? 'Loading'} />;
}
