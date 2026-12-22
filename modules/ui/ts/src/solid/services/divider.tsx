/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { Separator } from './separator.tsx';
import '../../services/kit-css/divider.css';

export interface DividerProps {
  /** The text in the line, such as "or". Without it the divider is a plain line with `role="separator"`. */
  label?: JSX.Element;
  /** The place of the label. Default `center`. */
  align?: 'center' | 'start' | undefined;
  class?: string | undefined;
}

/** A horizontal line between two parts, with an optional label in it. */
export function Divider(props: DividerProps): JSX.Element {
  const k = useKitClass('divider');
  return (
    <Show when={props.label} fallback={<Separator decorative={false} class={props.class} />}>
      {(label) => (
        <div class={cx(k('root', props.align === 'start' && 'start'), props.class)}>
          <span class={k('label')}>{label()}</span>
        </div>
      )}
    </Show>
  );
}
