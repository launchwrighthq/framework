/** @jsxImportSource solid-js */
import { createUniqueId, Show, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { SectionHead } from './section-head.tsx';
import '../../services/kit-css/card.css';

export interface CardProps {
  /** A heading, text or a node. With it the card is a `section` that the heading labels, under a level 2 section head. */
  title?: JSX.Element;
  /** A line under the heading. */
  description?: JSX.Element;
  /** The text of an (i) tooltip after the heading. */
  hint?: string;
  /** A badge after the heading. */
  status?: JSX.Element;
  /** Controls on the right of the heading, for example a range select. */
  actions?: JSX.Element;
  /** A read runs again while the body shows the last answer: the body dims to 60 % under a 2 px bar at the top. */
  refreshing?: boolean;
  class?: string;
  children?: JSX.Element;
}

export function Card(props: CardProps): JSX.Element {
  const k = useKitClass('card');
  const id = createUniqueId();
  return (
    <Show
      when={props.title}
      fallback={
        <div class={cx(k('root', props.refreshing && 'refreshing'), props.class)} aria-busy={props.refreshing ? 'true' : undefined}>
          <Show when={props.refreshing}>
            <div class={k('progress')} aria-hidden="true" />
          </Show>
          <Show when={props.actions}>
            <div class={k('actions')}>{props.actions}</div>
          </Show>
          <div class={k('body')}>{props.children}</div>
        </div>
      }
    >
      <section class={cx(k('root', props.refreshing && 'refreshing'), props.class)} aria-labelledby={`${id}-title`} aria-busy={props.refreshing ? 'true' : undefined}>
        <Show when={props.refreshing}>
          <div class={k('progress')} aria-hidden="true" />
        </Show>
        <SectionHead
          level={2}
          title={props.title}
          description={props.description}
          hint={props.hint}
          status={props.status}
          actions={props.actions}
          titleId={`${id}-title`}
          class={k('header')}
          classes={{ title: k('title'), description: k('description'), actions: k('actions') }}
        />
        <div class={k('body')}>{props.children}</div>
      </section>
    </Show>
  );
}
