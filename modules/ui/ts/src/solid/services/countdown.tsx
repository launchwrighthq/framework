/** @jsxImportSource solid-js */
import Clock from 'lucide-solid/icons/clock';
import { createEffect, Index, type JSX, on, onCleanup, Show } from 'solid-js';
import { countdownBoxes, countdownPill, countdownWords } from '../../services/countdown-text.mts';
import { timeOf } from '../../services/kit-rules.mts';
import { CountdownMachine } from '../../services/machines/countdown.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale, useNow } from './facts.tsx';
import { bindKitMachine } from './machine.mts';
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
  ended?: JSX.Element;
  /** Called once when the count reaches zero on the page. */
  onEnd?: (() => void) | undefined;
  /** The clock in milliseconds. Default: the request time of the page until mount, then `Date.now`. */
  now?: (() => number) | undefined;
  /** The locale of the digits and of the unit names. Default: the locale of the nearest `FactsProvider`. */
  locale?: string | undefined;
  class?: string | undefined;
}

interface FaceProps {
  seconds: number;
  locale: string | undefined;
}

function Boxes(props: FaceProps): JSX.Element {
  const k = useKitClass('countdown');
  return (
    <Index each={countdownBoxes(props.seconds, props.locale)}>
      {(box) => (
        <span class={k('box')} aria-hidden="true">
          <span class={k('figure')}>{box().figure}</span>
          <bdi class={k('unit')}>{box().name}</bdi>
        </span>
      )}
    </Index>
  );
}

function Pill(props: FaceProps): JSX.Element {
  const k = useKitClass('countdown');
  const face = () => countdownPill(props.seconds, props.locale);
  return (
    <>
      <Show when={face().lastDay} fallback={<Clock class={k('mark')} aria-hidden="true" />}>
        <span class={k('dot')} aria-hidden="true" />
      </Show>
      <span aria-hidden="true">
        <Show when={face().day}>{(day) => <bdi class={k('day')}>{day()}</bdi>}</Show>
        <Index each={face().figures}>
          {(figure, index) => (
            <>
              <Show when={index > 0}>
                <span class={k('colon')}>:</span>
              </Show>
              {figure()}
            </>
          )}
        </Index>
      </span>
    </>
  );
}

/** The time left to a moment, one step per second. */
export function Countdown(props: CountdownProps): JSX.Element {
  const k = useKitClass('countdown');
  const start = useNow({ tickMs: 0, ...(props.now === undefined ? {} : { clock: props.now }) });
  const pageLocale = useLocale();
  const locale = (): string | undefined => props.locale ?? pageLocale;
  const at = (): number | null => (props.until === null ? null : timeOf(props.until));
  const m = new CountdownMachine(() => ({ until: at(), clock: props.now ?? Date.now, onEnd: props.onEnd }), start());
  const state = bindKitMachine(m);
  createEffect(on(at, () => m.run()));
  onCleanup(m.stop);
  const seconds = (): number => state().seconds;
  const look = (): 'boxes' | 'pill' => props.look ?? 'boxes';
  return (
    <Show when={seconds() > 0} fallback={props.ended}>
      <span role="timer" aria-label={countdownWords(seconds(), props.label, locale())} class={cx(k('root', look(), props.size === 'lg' && 'lg'), props.class)}>
        <Show when={look() === 'pill'} fallback={<Boxes seconds={seconds()} locale={locale()} />}>
          <Pill seconds={seconds()} locale={locale()} />
        </Show>
      </span>
    </Show>
  );
}
