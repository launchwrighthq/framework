/** @jsxImportSource solid-js */
import { createEffect, createUniqueId, onCleanup, Show, type JSX } from 'solid-js';
import { DisclosureMachine } from '../../services/machines/overlay.mts';
import { type PlacementAlign, type PlacementSide, placePanel } from '../../services/placement.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import { createLayer } from './overlay-layer.tsx';
import '../../services/kit-css/popover.css';

export interface PopoverProps {
  /** The text of the trigger button. */
  label: JSX.Element;
  /** The panel content. A function gets the close call. */
  children: JSX.Element | ((close: () => void) => JSX.Element);
  /** The name of the panel for assistive technology. Default: the trigger. */
  title?: string;
  /** The side of the trigger to try first. The panel flips when the side has no room. Default `bottom`. */
  side?: PlacementSide | undefined;
  /** The edge of the trigger that the panel lines up with. Default `start`. */
  align?: PlacementAlign | undefined;
  /** The state when the parent owns it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  class?: string;
  triggerClass?: string;
}

/**
 * A non-modal panel under a trigger button. A click outside or Escape closes it, and Escape gives
 * the focus back to the trigger. While open it is in the overlay stack, and the panel shows in the
 * top layer at the trigger.
 */
export function Popover(props: PopoverProps): JSX.Element {
  const k = useKitClass('popover');
  const id = createUniqueId();
  const m = new DisclosureMachine(() => props);
  const state = bindKitMachine(m);
  const shown = () => {
    state();
    return m.shown();
  };
  const { close } = m;
  let root: HTMLSpanElement | undefined;
  let panel: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;
  // Made before createLayer, so the panel is in the top layer before the layer effect runs.
  createEffect(() => {
    if (shown() && trigger && panel) onCleanup(placePanel(trigger, panel, { side: props.side, align: props.align }));
  });
  const onKeyDown = createLayer(
    shown,
    () => {
      close();
      trigger?.focus();
    },
    () => panel,
    { modal: false },
  );

  createEffect(() => {
    if (!shown()) return;
    const outside = (event: Event): void => {
      if (root && event.target instanceof Node && !root.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', outside);
    onCleanup(() => document.removeEventListener('pointerdown', outside));
  });

  const content = (): JSX.Element => {
    const children = props.children;
    return typeof children === 'function' ? (children as (close: () => void) => JSX.Element)(close) : children;
  };

  return (
    <span ref={root} class={cx(k('root'), props.class)} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        id={`${id}-trigger`}
        class={cx(k('trigger'), props.triggerClass)}
        aria-expanded={shown() ? 'true' : 'false'}
        aria-controls={`${id}-panel`}
        aria-haspopup="dialog"
        onClick={() => m.toggle()}
      >
        {props.label}
      </button>
      <div
        ref={panel}
        id={`${id}-panel`}
        role="dialog"
        aria-label={props.title}
        aria-labelledby={props.title === undefined ? `${id}-trigger` : undefined}
        tabIndex={-1}
        class={k('panel')}
        hidden={!shown()}
      >
        <Show when={shown()}>{content()}</Show>
      </div>
    </span>
  );
}
