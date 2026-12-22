/** @jsxImportSource solid-js */
import { createMemo, createUniqueId, For, Show, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { LiveDot } from './live-dot.tsx';
import { Skeleton } from './skeleton.tsx';
import { InfoTooltip } from './tooltip.tsx';
import '../../services/kit-css/stat-card.css';

export interface StatCardProps {
  label: string;
  value: JSX.Element;
  /** A line under the value. */
  hint?: JSX.Element;
  /** The text of an (i) tooltip after the label. */
  tip?: string | undefined;
  /** The figure updates live: a green dot before the label and a green edge. */
  live?: boolean | undefined;
  /** Level with the label on the right: a comparison or a small control. */
  corner?: JSX.Element;
  /** A small control after `corner`, such as a link to the detail. */
  action?: JSX.Element;
  /** A glyph in a tinted tile on the right of the card. */
  icon?: JSX.Element;
  /** `icon` is a progress ring: it has no tile and fills the 40 px. */
  ring?: boolean | undefined;
  /** One line or several lines under the value and the hint. */
  secondary?: JSX.Element | readonly JSX.Element[];
  /** A chart at the foot of the card, from edge to edge. */
  chart?: JSX.Element;
  /** The value is still out: a skeleton takes its place and the card is `aria-busy`. */
  loading?: boolean;
  class?: string;
}

/** One figure with its label: a dashboard tile. */
export function StatCard(props: StatCardProps): JSX.Element {
  const k = useKitClass('stat-card');
  const id = createUniqueId();
  const lines = createMemo<readonly JSX.Element[]>(() => {
    const secondary = props.secondary;
    return (Array.isArray(secondary) ? secondary : [secondary as JSX.Element]).filter(Boolean);
  });
  return (
    <section
      class={cx(k('root', props.live && 'live', props.chart ? 'chart' : undefined), props.class)}
      aria-labelledby={`${id}-label`}
      aria-busy={props.loading ? 'true' : undefined}
    >
      <span class={k('head')}>
        <Show when={props.live}>
          <LiveDot on />
        </Show>
        <span id={`${id}-label`} class={k('label')}>
          {props.label}
        </span>
        <Show when={props.tip}>{(tip) => <InfoTooltip text={tip()} />}</Show>
      </span>
      <Show when={props.corner || props.action}>
        <span class={k('corner')}>
          {props.corner}
          {props.action}
        </span>
      </Show>
      <Show when={props.icon}>
        <span class={k('icon', props.ring && 'ring')} aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <Show when={!props.loading} fallback={<Skeleton />}>
        <span class={k('value')}>{props.value}</span>
      </Show>
      <Show when={props.hint}>
        <span class={k('hint')}>{props.hint}</span>
      </Show>
      <For each={lines()}>{(line) => <span class={k('secondary')}>{line}</span>}</For>
      <Show when={props.chart}>
        <div class={k('chart')}>{props.chart}</div>
      </Show>
    </section>
  );
}
