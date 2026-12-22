/** @jsxImportSource react */
import Clock from 'lucide-react/icons/clock';
import { Fragment, type ReactNode, useEffect } from 'react';
import { countdownBoxes, countdownPill, countdownWords } from '../../services/countdown-text.mts';
import { timeOf } from '../../services/kit-rules.mts';
import { CountdownMachine } from '../../services/machines/countdown.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow } from './facts.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/countdown.css';

export interface CountdownProps {
  /** The end: an ISO time, a `Date` or milliseconds. Null draws nothing. */
  until: string | number | Date | null;
  /** `boxes` has one box per unit with its name (default). `pill` is one line, such as `47:59:07`. */
  look?: 'boxes' | 'pill' | undefined;
  size?: 'md' | 'lg' | undefined;
  /** Read before the time left, such as "Offer ends in". */
  label?: string | undefined;
  /** What shows when the time is over. Default: nothing. */
  ended?: ReactNode;
  /** Called once when the count reaches zero on the page. */
  onEnd?: (() => void) | undefined;
  /** The clock in milliseconds. Default: the request time of the page until mount, then `Date.now`. */
  now?: (() => number) | undefined;
  /** The locale of the digits and of the unit names. Default: the locale of the nearest `FactsProvider`. */
  locale?: string | undefined;
  className?: string | undefined;
}

interface FaceProps {
  seconds: number;
  locale: string | undefined;
}

function Boxes({ seconds, locale }: FaceProps): ReactNode {
  const k = useKitClass('countdown');
  return countdownBoxes(seconds, locale).map(({ unit, figure, name }) => (
    <span key={unit} className={k('box')} aria-hidden="true">
      <span className={k('figure')}>{figure}</span>
      <bdi className={k('unit')}>{name}</bdi>
    </span>
  ));
}

function Pill({ seconds, locale }: FaceProps): ReactNode {
  const k = useKitClass('countdown');
  const { day, figures, lastDay } = countdownPill(seconds, locale);
  return (
    <>
      {lastDay ? <span className={k('dot')} aria-hidden="true" /> : <Clock className={k('mark')} aria-hidden="true" />}
      <span aria-hidden="true">
        {day === null ? null : <bdi className={k('day')}>{day}</bdi>}
        {figures.map((figure, index) => (
          <Fragment key={index}>
            {index > 0 ? <span className={k('colon')}>:</span> : null}
            {figure}
          </Fragment>
        ))}
      </span>
    </>
  );
}

/** The time left to a moment, one step per second. */
export function Countdown({ until, look = 'boxes', size, label, ended, onEnd, now, locale, className }: CountdownProps): ReactNode {
  const k = useKitClass('countdown');
  const start = useNow({ tickMs: 0, ...(now === undefined ? {} : { clock: now }) });
  const pageLocale = useLocale();
  const at = until === null ? null : timeOf(until);
  const m = useKitMachine({ until: at, clock: now ?? Date.now, onEnd }, (p) => new CountdownMachine(p, start));
  useEffect(() => {
    m.run();
    return m.stop;
  }, [m, at]);
  const { seconds } = m.state();
  if (seconds === 0) return ended ?? null;
  const face = { seconds, locale: locale ?? pageLocale };
  return (
    <span role="timer" aria-label={countdownWords(seconds, label, face.locale)} className={cx(k('root', look, size === 'lg' && 'lg'), className)}>
      {look === 'pill' ? <Pill {...face} /> : <Boxes {...face} />}
    </span>
  );
}
