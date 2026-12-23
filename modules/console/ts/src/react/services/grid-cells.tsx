// The cells of a DataGrid. A text cell stays on one line: a cut value ends with an ellipsis, and a
// hover of `CUT_TOOLTIP_MS` shows the full value in the kit tooltip. The time, person and state
// cells give a grid the relative time, the initials with the name and handle, and a coloured pill.
import { Avatar, Badge, type BadgeTone, cx, relativeTime, type StatusTone, Tooltip, useLocale, useNow, useTimeZone } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import './css/cell.css';

/** The hover time before the tooltip of a cut cell shows, in milliseconds. */
export const CUT_TOOLTIP_MS = 500;

export interface CutTextProps {
  /** The full value, for the tooltip. */
  text: string;
  /** What the line shows. Default: `text`. */
  children?: ReactNode;
  className?: string;
}

/** One line that cuts with an ellipsis and shows the full value after a hover when it is cut. */
export function CutText({ text, children, className }: CutTextProps): ReactNode {
  const line = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shown, setShown] = useState(false);
  const cut = (): boolean => {
    const el = line.current;
    return el !== null && el.scrollWidth > el.clientWidth;
  };
  const stop = (): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return (
    <Tooltip content={shown ? text : ''} when={cut} className={cx('lw-console-cut', className)}>
      {(trigger) => (
        <span
          ref={line}
          className="lw-console-cut-text"
          {...(shown ? { 'aria-describedby': trigger['aria-describedby'] } : {})}
          onMouseEnter={() => {
            stop();
            timer.current = setTimeout(() => {
              timer.current = null;
              if (!cut()) return;
              setShown(true);
              trigger.onMouseEnter();
            }, CUT_TOOLTIP_MS);
          }}
          onMouseLeave={() => {
            stop();
            setShown(false);
            trigger.onMouseLeave();
          }}
        >
          {children ?? text}
        </span>
      )}
    </Tooltip>
  );
}

/** A cell of two or more lines, for example a name over an email. Each line cuts on its own. */
export function CellLines({ lines }: { lines: ReadonlyArray<string | null | undefined> }): ReactNode {
  const shown = lines.filter((l): l is string => l !== null && l !== undefined && l !== '');
  return (
    <span className="lw-console-lines">
      {shown.map((text, i) => (
        <CutText key={`${i}:${text}`} text={text} />
      ))}
    </span>
  );
}

export interface TimeCellProps {
  /** An ISO time, a `Date` or milliseconds. Null or an empty text shows a dash. */
  at: string | number | Date | null | undefined;
  /** The clock in milliseconds. Default: the clock of the kit. */
  now?: () => number;
  /** Default: the locale and the time zone of the page. */
  locale?: string;
  timeZone?: string;
}

/** A time with the exact time, to the second and with its zone, in a tooltip on hover and focus. */
function ExactTime({ ms, locale, timeZone, children }: { ms: number; locale: string | undefined; timeZone: string; children: ReactNode }): ReactNode {
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone }).format(ms);
  const clock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short', timeZone }).format(ms);
  return (
    <Tooltip content={`${day}, ${clock}`} className="lw-console-time-cell">
      {(trigger) => (
        <span {...trigger} tabIndex={0}>
          {children}
        </span>
      )}
    </Tooltip>
  );
}

/** "5 minutes ago", with the exact time in a tooltip. */
export function TimeCell({ at, now, locale, timeZone }: TimeCellProps): ReactNode {
  const pageLocale = useLocale();
  const pageZone = useTimeZone();
  const current = useNow({ tickMs: 60_000, ...(now === undefined ? {} : { clock: now }) });
  const ms = at === null || at === undefined || at === '' ? Number.NaN : new Date(at).getTime();
  if (Number.isNaN(ms)) return <span className="lw-console-cell-blank">-</span>;
  return (
    <ExactTime ms={ms} locale={locale ?? pageLocale} timeZone={timeZone ?? pageZone}>
      <time dateTime={new Date(ms).toISOString()}>{relativeTime(ms, current, locale ?? pageLocale)}</time>
    </ExactTime>
  );
}

/** The text of a date, with the exact time in a tooltip. A value that is no date shows its text alone. */
export function DateCell({ at, text, locale, timeZone }: { at: string | number | Date; text: string; locale?: string; timeZone: string }): ReactNode {
  const ms = new Date(at).getTime();
  if (Number.isNaN(ms)) return text;
  return (
    <ExactTime ms={ms} locale={locale} timeZone={timeZone}>
      <time dateTime={new Date(ms).toISOString()}>{text}</time>
    </ExactTime>
  );
}

export interface PersonCellProps {
  name: string;
  /** The second line, for example `@ada_m` or an email. */
  handle?: string | null | undefined;
  /** An image of the person. Absent: the initials. */
  avatar?: string | null | undefined;
}

/** A person: the initials (or the image), the name, and the handle under it. */
export function PersonCell({ name, handle, avatar }: PersonCellProps): ReactNode {
  return (
    <span className="lw-console-person">
      <Avatar name={name} size="sm" className="lw-console-person-avatar" {...(avatar ? { src: avatar } : {})} />
      <CellLines lines={[name, handle]} />
    </span>
  );
}

/** The colour of a state pill. `primary` is the brand accent, for the state that matters most. */
export type PillTone = StatusTone | 'primary';

const PILL_BADGE: Readonly<Record<PillTone, BadgeTone>> = { neutral: 'neutral', info: 'info', success: 'success', warning: 'warning', error: 'error', primary: 'primary' };

/** A state as a coloured pill, for example a role or "Pending". The word carries the meaning, not the colour. */
export function StatePill({ tone, children }: { tone: PillTone; children: ReactNode }): ReactNode {
  return (
    <Badge tone={PILL_BADGE[tone]} className="lw-console-pill" data-tone={tone}>
      {children}
    </Badge>
  );
}
