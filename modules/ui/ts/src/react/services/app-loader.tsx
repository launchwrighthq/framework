/** @jsxImportSource react */
import { type ReactNode, useEffect } from 'react';
import { AppLoaderMachine } from '../../services/machines/app-loader.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/app-loader.css';

export interface AppLoaderProps {
  /** True while the app waits. */
  waiting: boolean;
  /** The wait before the loader shows, in milliseconds. Default 400. 0 shows it at once, also in the server render. */
  delayMs?: number | undefined;
  /** The least time a loader that shows stays, in milliseconds. Default 450. */
  minSeenMs?: number | undefined;
  /** The longest time that one wait holds the loader, in milliseconds. A hidden page does not count. Default 60 000. */
  ceilingMs?: number | undefined;
  /** Called when a wait reaches the ceiling, for a report or an error screen. */
  onCeiling?: (() => void) | undefined;
  /** `page` is the centre of the window (default). `box` is the centre of the nearest positioned parent. */
  place?: 'page' | 'box' | undefined;
  /** Hides the page under the loader, for the first open of an app. */
  cover?: boolean | undefined;
  /** The text for assistive technology. Default `loading` of the kit text. */
  label?: string | undefined;
  /** The brand mark in place of the ring. */
  mark?: ReactNode;
  /** Under the mark, such as a status line. */
  children?: ReactNode;
  className?: string | undefined;
}

/** The one loader of an app. Mount it once and pass every wait to `waiting`. */
export function AppLoader({ waiting, delayMs, minSeenMs, ceilingMs, onCeiling, place, cover, label, mark, children, className }: AppLoaderProps): ReactNode {
  const k = useKitClass('app-loader');
  const words = useKitText();
  const m = useKitMachine({ waiting, delayMs, minSeenMs, ceilingMs, onCeiling }, (p) => new AppLoaderMachine(p));
  useEffect(() => m.update(waiting), [m, waiting]);
  useEffect(() => () => m.stop(), [m]);
  const { phase } = m.state();
  // The live region stays in the page, so a screen reader announces the text that comes into it.
  return (
    <div role="status" className={cx(k('root', place === 'box' && 'box', cover && 'cover'), className)} data-phase={phase}>
      {phase === 'hidden' ? null : (
        <div className={k('mark')}>
          {mark ?? <span className={k('ring')} aria-hidden="true" />}
          <span className={k('label')}>{label ?? words.loading}</span>
          {children}
        </div>
      )}
    </div>
  );
}
