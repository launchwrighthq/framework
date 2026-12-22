/** @jsxImportSource react */
import { type ReactNode, useEffect, useLayoutEffect } from 'react';
import { CountUpMachine } from '../../services/machines/count-up.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/count-up.css';

export interface CountUpProps {
  value: number;
  /** The first draw counts up from 0. */
  fromZero?: boolean | undefined;
  /** Writes the number. Default: grouped in the locale of the nearest `FactsProvider`. */
  format?: ((value: number) => string) | undefined;
  className?: string | undefined;
}

/** A number that travels to its next value. Under reduced motion each new value shows at once. */
export function CountUp({ value, fromZero, format, className }: CountUpProps): ReactNode {
  const k = useKitClass('count-up');
  const locale = useLocale();
  const m = useKitMachine({ value, fromZero }, (p) => new CountUpMachine(p().value, { fromZero: p().fromZero === true }));
  useLayoutEffect(() => m.open(), [m]);
  useEffect(() => {
    m.to(value);
    return m.stop;
  }, [m, value]);
  const { shown } = m.state();
  return <span className={cx(k('root'), className)}>{format ? format(shown) : shown.toLocaleString(locale)}</span>;
}
