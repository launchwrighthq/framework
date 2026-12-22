/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/list-group.css';

export interface ListGroupProps {
  /** The name of the list for assistive technology. */
  label?: string | undefined;
  children?: JSX.Element;
  class?: string | undefined;
}

/** A framed list of short rows with a line between two rows. Its children are `ListGroupItem`s. */
export function ListGroup(props: ListGroupProps): JSX.Element {
  const k = useKitClass('list-group');
  return (
    <ul class={cx(k('root'), props.class)} aria-label={props.label}>
      {props.children}
    </ul>
  );
}

export interface ListGroupItemProps {
  start: JSX.Element;
  end?: JSX.Element;
  /** Marks the picked row. */
  selected?: boolean | undefined;
  class?: string | undefined;
}

/** One row of a `ListGroup`: `start` on the left and `end` on the right. */
export function ListGroupItem(props: ListGroupItemProps): JSX.Element {
  const k = useKitClass('list-group');
  return (
    <li class={cx(k('item', props.selected && 'selected'), props.class)} aria-current={props.selected ? 'true' : undefined}>
      <span class={k('start')}>{props.start}</span>
      <Show when={props.end}>
        <span class={k('end')}>{props.end}</span>
      </Show>
    </li>
  );
}
