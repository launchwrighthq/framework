/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { Tooltip } from './tooltip.tsx';
import '../../services/kit-css/guarded.css';

export interface GuardedProps {
  /** Why the control is off. Null or empty: the control is on. */
  reason: string | null | undefined;
  /** The control. The parent disables it. */
  children: JSX.Element;
  class?: string | undefined;
}

/** A browser ends the hover right after a tap, and that would close the tooltip that the tap opened. */
const unlessTouch =
  (run: () => void) =>
  (event: { pointerType: string }): void => {
    if (event.pointerType !== 'touch') run();
  };

/**
 * A control that says in a tooltip why it is off. The wrapper takes the focus and the tap that a
 * disabled control does not, so keyboard and touch users can read the reason. Without a reason it
 * draws only the control.
 */
export function Guarded(props: GuardedProps): JSX.Element {
  const k = useKitClass('guarded');
  return (
    <Show when={props.reason} fallback={props.children}>
      {(reason) => (
        <Tooltip content={reason()}>
          {({ onMouseEnter, onMouseLeave, ...trigger }) => (
            <span {...trigger} onPointerEnter={unlessTouch(onMouseEnter)} onPointerLeave={unlessTouch(onMouseLeave)} role="group" tabIndex={0} class={cx(k('root'), props.class)}>
              {props.children}
            </span>
          )}
        </Tooltip>
      )}
    </Show>
  );
}
