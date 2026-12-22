/** @jsxImportSource solid-js */
import { createEffect, onCleanup, onMount, type JSX } from 'solid-js';
import { CountUpMachine } from '../../services/machines/count-up.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/count-up.css';

export interface CountUpProps {
  value: number;
  /** The first draw counts up from 0. */
  fromZero?: boolean | undefined;
  /** Writes the number. Default: grouped in the locale of the nearest `FactsProvider`. */
  format?: ((value: number) => string) | undefined;
  class?: string | undefined;
}

/** A number that travels to its next value. Under reduced motion each new value shows at once. */
export function CountUp(props: CountUpProps): JSX.Element {
  const k = useKitClass('count-up');
  const locale = useLocale();
  const m = new CountUpMachine(props.value, { fromZero: props.fromZero === true });
  const state = bindKitMachine(m);
  onMount(() => m.open());
  createEffect(() => m.to(props.value));
  onCleanup(() => m.stop());
  const text = (shown: number): string => (props.format ? props.format(shown) : shown.toLocaleString(locale));
  return <span class={cx(k('root'), props.class)}>{text(state().shown)}</span>;
}
