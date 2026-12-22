/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/empty-state.css';

export interface EmptyStateProps {
  /** A picture above the title, for example a lucide icon. The kit hides it from assistive technology. */
  icon?: JSX.Element;
  /** A large figure in place of the icon, for example `404`. */
  code?: string | number | undefined;
  title: JSX.Element;
  description?: JSX.Element;
  /** A next step, for example "Clear the filters". */
  actions?: JSX.Element;
  /** A second, quieter step after `actions`. */
  secondaryAction?: JSX.Element;
  class?: string;
}

/** What a list or a page shows when it has nothing: a title, a reason and a next step. */
export function EmptyState(props: EmptyStateProps): JSX.Element {
  const k = useKitClass('empty-state');
  return (
    <div class={cx(k('root'), props.class)} role="status">
      <Show when={props.code !== undefined}>
        <p class={k('code')}>{props.code}</p>
      </Show>
      <Show when={props.code === undefined && props.icon}>
        <span class={k('icon')} aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <p class={k('title')}>{props.title}</p>
      <Show when={props.description}>
        <p class={k('description')}>{props.description}</p>
      </Show>
      <Show when={props.actions || props.secondaryAction}>
        <div class={k('actions')}>
          {props.actions}
          {props.secondaryAction}
        </div>
      </Show>
    </div>
  );
}
